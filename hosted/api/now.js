// Song DNA, hosted: tiny read-only endpoint for the iPhone widget.
// Returns what is playing on Spotify right now + producers and the sampled song (from Genius).
// Secrets live only in Vercel environment variables:
//   SPOTIFY_CLIENT_ID, SPOTIFY_REFRESH_TOKEN, GENIUS_TOKEN (optional), SONGDNA_API_TOKEN (required).
// Every request must carry SONGDNA_API_TOKEN, either as `Authorization: Bearer <token>` or as `?key=<token>`
// (for widget runtimes that cannot set headers). Without it, nobody can see what you are listening to.

const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || '';
let refreshToken = process.env.SPOTIFY_REFRESH_TOKEN || '';
const GENIUS_TOKEN = process.env.GENIUS_TOKEN || '';

let access = null, accessExp = 0;
const artistImgs = new Map();   // artist id -> image url
const credits = new Map();      // track id -> { producers, sample }   (best-effort, per warm instance)
let last = null;                // last track seen, shown when nothing is playing

const norm = (s) => (s || '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const timeout = () => AbortSignal.timeout(6000);

const crypto = require('crypto');
const API_TOKEN = process.env.SONGDNA_API_TOKEN || '';
function authorized(req) {
  if (!API_TOKEN) return false; // fail closed: an unset token never means "open to everyone"
  const header = String((req.headers && req.headers.authorization) || '');
  let given = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!given) { try { given = new URL(req.url || '/', 'http://x').searchParams.get('key') || ''; } catch {} }
  const a = Buffer.from(given), b = Buffer.from(API_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function spotifyToken() {
  if (process.env.TEST_ACCESS_TOKEN) return process.env.TEST_ACCESS_TOKEN; // local testing only, never set on Vercel
  if (access && Date.now() < accessExp - 30000) return access;
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: CLIENT_ID }),
    signal: timeout(),
  });
  const j = await r.json();
  if (!r.ok) throw new Error('spotify_auth_' + r.status);
  access = j.access_token;
  accessExp = Date.now() + j.expires_in * 1000;
  if (j.refresh_token) refreshToken = j.refresh_token; // Spotify may rotate it; keep the newest for this instance
  return access;
}

async function artistImage(id, token) {
  if (!id) return null;
  if (artistImgs.has(id)) return artistImgs.get(id);
  try {
    const r = await fetch('https://api.spotify.com/v1/artists/' + id, { headers: { Authorization: 'Bearer ' + token }, signal: timeout() });
    const j = r.ok ? await r.json() : null;
    const url = (j?.images?.[0] || j?.images?.[1])?.url || null;
    if (url) artistImgs.set(id, url);
    return url;
  } catch { return null; }
}

async function genius(path) {
  const r = await fetch('https://api.genius.com' + path, { headers: { Authorization: 'Bearer ' + GENIUS_TOKEN }, signal: timeout() });
  return r.ok ? (await r.json()).response : null;
}

async function lookupCredits(title, artist) {
  if (!GENIUS_TOKEN) return { producers: [], sample: null };
  try {
    const clean = title.replace(/\s*[\(\[].*?[\)\]]/g, '').trim() || title;
    const s = await genius('/search?q=' + encodeURIComponent(`${clean} ${artist}`));
    const first = norm(artist).split(' ')[0];
    const hit = (s?.hits || []).map((h) => h.result)
      .find((x) => norm(x.title).startsWith(norm(title)) && norm(x.primary_artist?.name).includes(first));
    if (!hit) return { producers: [], sample: null };
    const d = await genius('/songs/' + hit.id);
    const song = d?.song || {};
    const names = [];
    for (const p of song.producer_artists || []) names.push(p.name);
    for (const cp of song.custom_performances || []) if (/produc/i.test(cp.label || '')) for (const a of cp.artists || []) names.push(a.name);
    const producers = [...new Set(names.filter(Boolean))].slice(0, 4);
    const rel = (song.song_relationships || []).find((r) => r.relationship_type === 'samples');
    const sampled = rel?.songs?.[0];
    return { producers, sample: sampled ? { title: sampled.title, artist: sampled.primary_artist?.name || '' } : null };
  } catch {
    return { producers: [], sample: null };
  }
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store'); // always fresh: the widget's reload must never get a cached song
  if (!API_TOKEN) { res.statusCode = 500; return res.end(JSON.stringify({ error: 'SONGDNA_API_TOKEN not set' })); }
  if (!authorized(req)) { res.statusCode = 401; return res.end(JSON.stringify({ error: 'unauthorized' })); }
  try {
    if (!CLIENT_ID || !refreshToken) { res.statusCode = 500; return res.end(JSON.stringify({ error: 'not_configured' })); }
    const t = await spotifyToken();
    const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing?additional_types=track', {
      headers: { Authorization: 'Bearer ' + t }, signal: timeout(),
    });
    let item = null, playing = false;
    if (r.status === 200) { const j = await r.json(); if (j.item?.type === 'track') { item = j.item; playing = !!j.is_playing; } }
    else if (r.status !== 204) { res.statusCode = 502; return res.end(JSON.stringify({ error: 'spotify_' + r.status })); }

    let track;
    if (item) {
      track = {
        id: item.id, title: item.name, artists: item.artists.map((a) => a.name), artistId: item.artists[0]?.id || null,
        cover: (item.album?.images?.[1] || item.album?.images?.[0])?.url || null,
      };
      last = track;
    } else track = last;

    if (!track) return res.end(JSON.stringify({ playing: false, track: null, at: Date.now() }));

    track.artistImage = await artistImage(track.artistId, t);
    if (!credits.has(track.id)) credits.set(track.id, await lookupCredits(track.title, track.artists[0] || ''));
    const c = credits.get(track.id);
    res.end(JSON.stringify({ playing, ...track, artistId: undefined, producers: c.producers, sample: c.sample, at: Date.now() }));
  } catch (e) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: String(e.message || e).slice(0, 80) }));
  }
};
