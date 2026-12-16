// Song DNA: a local web app that shows credits + samples for the song playing on Spotify.
// No dependencies. Needs Node 18+.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------- config ----------
function loadEnv() {
  try {
    for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {}
}
loadEnv();
const PORT = Number(process.env.PORT || 8888);
const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || '';
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;
const TOKEN_FILE = path.join(__dirname, '.tokens.json');
const UA = 'SongDNA/0.1 (personal local app)';

// ---------- spotify auth (PKCE, no client secret) ----------
let tokens = null;
try { tokens = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); } catch {}
let pending = null; // { state, verifier }

const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function saveTokens(t) {
  tokens = { ...tokens, ...t };
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens), { mode: 0o600 });
}

async function tokenRequest(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...params }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description || j.error || 'token error');
  return j;
}

async function accessToken() {
  if (!tokens) return null;
  if (Date.now() > (tokens.expires_at || 0) - 30000) {
    try {
      const j = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
      saveTokens({ access_token: j.access_token, refresh_token: j.refresh_token || tokens.refresh_token, expires_at: Date.now() + j.expires_in * 1000 });
    } catch (e) {
      tokens = null;
      try { fs.unlinkSync(TOKEN_FILE); } catch {}
      return null;
    }
  }
  return tokens.access_token;
}

// ---------- MusicBrainz (1 request/second max) ----------
let mbChain = Promise.resolve();
function mb(pathAndQuery) {
  const run = async () => {
    const started = Date.now();
    let res;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        res = await fetch('https://musicbrainz.org/ws/2/' + pathAndQuery + (pathAndQuery.includes('?') ? '&' : '?') + 'fmt=json', {
          headers: { 'User-Agent': UA, Accept: 'application/json' },
          signal: AbortSignal.timeout(12000),
        });
      } catch (e) { if (attempt === 3) throw e; await new Promise((r) => setTimeout(r, 1000)); continue; }
      if (res.status !== 503 && res.status !== 429) break;
      await new Promise((r) => setTimeout(r, 2500 * (attempt + 1)));
    }
    const wait = 1100 - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('MusicBrainz ' + res.status);
    return res.json();
  };
  const p = mbChain.then(run, run);
  mbChain = p.catch(() => {});
  return p;
}

const credit = (ac) => (ac || []).map((c) => (c.name || c.artist?.name || '') + (c.joinphrase || '')).join('');

const ROLE_GROUPS = [
  ['Writers', ['composer', 'writer', 'lyricist', 'librettist', 'lyrics', 'music']],
  ['Producers', ['producer', 'executive producer']],
  ['Mixing', ['mix', 'remixer', 'mix-DJ']],
  ['Mastering', ['mastering']],
  ['Engineering', ['engineer', 'recording', 'sound', 'audio', 'programming', 'editor']],
  ['Arrangement', ['arranger', 'orchestrator', 'conductor']],
  ['Performers', ['vocal', 'instrument', 'performer', 'performing orchestra', 'chorus master', 'concertmaster']],
];

function roleLabel(type, attrs) {
  const a = (attrs || []).filter((x) => x !== 'additional' || true);
  if (type === 'vocal') return a.length ? a.join(', ') + ' vocals' : 'Vocals';
  if (type === 'instrument') return a.length ? a.join(', ') : 'Instruments';
  const base = type.charAt(0).toUpperCase() + type.slice(1);
  return a.length ? `${base} (${a.join(', ')})` : base;
}

function parseRecording(rec) {
  const peopleByGroup = new Map(); // group -> Map(artistId -> {name,id,roles:Set})
  const add = (artist, type, attrs) => {
    if (!artist) return;
    const g = ROLE_GROUPS.find(([, types]) => types.includes(type));
    const group = g ? g[0] : 'Other';
    if (!peopleByGroup.has(group)) peopleByGroup.set(group, new Map());
    const m = peopleByGroup.get(group);
    if (!m.has(artist.id)) m.set(artist.id, { id: artist.id, name: artist.name, roles: new Set() });
    m.get(artist.id).roles.add(roleLabel(type, attrs));
  };
  const uses = []; // this song samples these
  const usedBy = []; // these songs sample this one
  const versions = [];
  for (const rel of rec.relations || []) {
    if (rel['target-type'] === 'artist') add(rel.artist, rel.type, rel.attributes);
    else if (rel['target-type'] === 'work') {
      for (const wr of rel.work?.relations || []) {
        if (wr['target-type'] === 'artist') add(wr.artist, wr.type, wr.attributes);
      }
    } else if (rel['target-type'] === 'recording' && rel.recording) {
      const item = { id: rel.recording.id, title: rel.recording.title, artist: credit(rel.recording['artist-credit']) };
      if (rel.type === 'samples material') {
        (rel.direction === 'backward' ? uses : usedBy).push(item);
      } else if (['remix', 'edit', 'cover', 'medley'].includes(rel.type)) {
        versions.push({ ...item, kind: rel.type, direction: rel.direction });
      }
    }
  }
  const order = [...ROLE_GROUPS.map(([g]) => g), 'Other'];
  const groups = order
    .filter((g) => peopleByGroup.has(g))
    .map((g) => ({
      role: g,
      people: [...peopleByGroup.get(g).values()].map((p) => ({ id: p.id, name: p.name, roles: [...p.roles] })),
    }));
  return { groups, uses, usedBy, versions };
}

// ---------- iTunes 30s previews (free, no key) ----------
const norm = (s) => (s || '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const previewCache = new Map();
async function findPreview(title, artist) {
  const key = norm(title) + '|' + norm(artist);
  if (previewCache.has(key)) return previewCache.get(key);
  let out = null;
  try {
    const r = await fetch('https://itunes.apple.com/search?' + new URLSearchParams({ term: `${title} ${artist}`, entity: 'song', limit: '25' }));
    const j = await r.json();
    const t = norm(title), a = norm(artist).split(' ')[0];
    const res = (j.results || []).filter((x) => x.previewUrl);
    const strict = res.filter((x) => norm(x.trackName).startsWith(t) && norm(x.artistName).includes(a));
    const pool = strict.length ? strict : res.filter((x) => norm(x.trackName).includes(t));
    // prefer the earliest release: later copies are usually reissues or covers
    const hit = pool.sort((x, y) => (x.releaseDate || '').localeCompare(y.releaseDate || ''))[0];
    if (hit) out = { url: hit.previewUrl, art: (hit.artworkUrl100 || '').replace('100x100', '300x300'), year: (hit.releaseDate || '').slice(0, 4), album: hit.collectionName };
  } catch {}
  previewCache.set(key, out);
  return out;
}

// ---------- Genius (optional, needs GENIUS_TOKEN): better sample coverage ----------
const GENIUS_TOKEN = process.env.GENIUS_TOKEN || '';
async function geniusSamples(title, artist) {
  if (!GENIUS_TOKEN) return null;
  const g = async (p) => {
    const r = await fetch('https://api.genius.com' + p, { headers: { Authorization: 'Bearer ' + GENIUS_TOKEN } });
    if (!r.ok) return null;
    return (await r.json()).response;
  };
  try {
    const s = await g('/search?q=' + encodeURIComponent(`${title} ${artist}`));
    const first = norm(artist.split(/,|&| feat/i)[0]);
    const hit = (s?.hits || []).map((h) => h.result).find((x) => norm(x.title).startsWith(norm(title)) && norm(x.primary_artist?.name).includes(first.split(' ')[0]));
    if (!hit) return null;
    const d = await g('/songs/' + hit.id);
    const rels = d?.song?.song_relationships || [];
    const pick = (t) => (rels.find((r) => r.relationship_type === t)?.songs || []).map((x) => ({ id: 'g' + x.id, title: x.title, artist: x.primary_artist?.name || '' }));
    const song = d?.song || {};
    const gm = new Map(); // role -> Map(name -> {id,name,roles:Set})
    const addG = (role, a, label) => {
      if (!a?.name) return;
      if (!gm.has(role)) gm.set(role, new Map());
      const m = gm.get(role);
      if (!m.has(a.name)) m.set(a.name, { id: null, name: a.name, url: a.url, roles: new Set() });
      m.get(a.name).roles.add(label);
    };
    (song.writer_artists || []).forEach((a) => addG('Writers', a, 'Writer'));
    (song.producer_artists || []).forEach((a) => addG('Producers', a, 'Producer'));
    (song.featured_artists || []).forEach((a) => addG('Performers', a, 'Featured artist'));
    for (const cp of song.custom_performances || []) {
      const l = cp.label || '';
      const role = /master/i.test(l) ? 'Mastering' : /mix/i.test(l) ? 'Mixing' : /engineer|record|programming/i.test(l) ? 'Engineering'
        : /writ|compos|lyric|author/i.test(l) ? 'Writers' : /produc/i.test(l) ? 'Producers' : /arrang/i.test(l) ? 'Arrangement' : /vocal|guitar|bass|drum|key|piano|perform|feature/i.test(l) ? 'Performers' : 'Other';
      (cp.artists || []).forEach((a) => addG(role, a, l));
    }
    const groups = [...gm].map(([role, m]) => ({ role, people: [...m.values()].map((p) => ({ id: null, url: p.url, name: p.name, roles: [...p.roles] })) }));
    // Genius knows the original's own release year; Apple's copy may be a later reissue
    const uses = await Promise.all(pick('samples').slice(0, 4).map(async (u) => {
      const dd = await g('/songs/' + u.id.slice(1));
      return { ...u, year: (dd?.song?.release_date || '').slice(0, 4) };
    }));
    return { uses, usedBy: pick('sampled_in'), interpolates: pick('interpolates'), groups, song: { title: song.title, artist: song.primary_artist?.name } };
  } catch { return null; }
}

const GROUP_ORDER = ['Writers', 'Producers', 'Mixing', 'Mastering', 'Engineering', 'Arrangement', 'Performers', 'Other'];
function mergeGroups(a, b) {
  const by = new Map();
  for (const g of [...(a || []), ...(b || [])]) {
    if (!by.has(g.role)) by.set(g.role, new Map());
    const m = by.get(g.role);
    for (const p of g.people) {
      const k = norm(p.name);
      if (!m.has(k)) m.set(k, { ...p, roles: [...p.roles] });
      else { const e = m.get(k); e.roles = [...new Set([...e.roles, ...p.roles])]; e.id = e.id || p.id; e.url = e.url || p.url; }
    }
  }
  return GROUP_ORDER.filter((r) => by.has(r)).map((r) => ({ role: r, people: [...by.get(r).values()] }));
}

// ---------- credits lookup ----------
const CACHE_FILE = path.join(__dirname, '.cache.json');
const creditsCache = new Map(); // finished results, persisted to disk so replays are instant
try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')))) creditsCache.set(k, v); } catch {}
let saveTimer = null;
function persist() { clearTimeout(saveTimer); saveTimer = setTimeout(() => fs.writeFile(CACHE_FILE, JSON.stringify(Object.fromEntries(creditsCache)), () => {}), 500); }

const RELS = 'artist-rels+work-rels+work-level-rels+recording-rels+artist-credits';
const keyOf = ({ isrc, title, artist }) => isrc || norm(title) + '|' + norm(artist);
const geniusCache = new Map();
const geniusFor = (q) => { const k = keyOf(q); if (!geniusCache.has(k)) geniusCache.set(k, geniusSamples(q.title, q.artist)); return geniusCache.get(k); };

async function candidateIds({ isrc, title, artist }) {
  const ids = [];
  if (isrc) {
    const j = await mb(`isrc/${encodeURIComponent(isrc)}`);
    for (const r of j?.recordings || []) ids.push(r.id);
  }
  if (title && !ids.length) {
    const a = artist ? ` AND artist:"${artist.split(/,|&| feat\.?/i)[0].replace(/"/g, '').trim()}"` : '';
    const j = await mb(`recording?query=${encodeURIComponent(`recording:"${title.replace(/"/g, '')}"` + a)}&limit=8`);
    for (const r of j?.recordings || []) {
      if (r.score >= 85 && !/live|remix|edit|demo|acoustic|instrumental|karaoke|cover/i.test(r.disambiguation || '') && norm(r.title) === norm(title) && !ids.includes(r.id)) ids.push(r.id);
    }
  }
  return ids.slice(0, 3);
}

// Fast path: Genius only (about 1 second). The page shows this first, then swaps in the full result.
async function getFast(q) {
  const key = keyOf(q);
  if (creditsCache.has(key)) return { ...creditsCache.get(key), partial: false };
  const g = await geniusFor(q);
  if (!g) return { found: false, partial: true, groups: [], uses: [], usedBy: [], versions: [] };
  const out = { found: true, partial: true, match: { title: g.song.title, artist: g.song.artist }, groups: mergeGroups(g.groups), uses: g.uses, usedBy: g.usedBy.slice(0, 12), versions: [], source: 'genius' };
  await fillSamples(out, null);
  return out;
}

async function getCredits(q) {
  const key = keyOf(q);
  if (creditsCache.has(key)) return creditsCache.get(key);
  const gen = geniusFor(q); // starts immediately, runs alongside MusicBrainz
  let recs = [];
  try {
    for (const id of await candidateIds(q)) {
      const full = await mb(`recording/${id}?inc=${RELS}`);
      if (full) recs.push(full);
    }
  } catch (e) {
    const g = await gen;
    if (!g) throw e; // MusicBrainz down and no Genius: report the error
  }
  const g = await gen;
  if (!recs.length) {
    const out = { found: !!g, match: g ? { title: g.song.title, artist: g.song.artist } : null, groups: g ? mergeGroups(g.groups) : [], uses: [], usedBy: [], versions: [], source: 'genius' };
    if (g) { await fillSamples(out, g); creditsCache.set(key, out); persist(); }
    return out;
  }
  const seen = new Set(), relations = [];
  for (const r of recs) for (const rel of r.relations || []) {
    const k = JSON.stringify([rel.type, rel.direction, rel.artist?.id, rel.work?.id, rel.recording?.id, rel.attributes]);
    if (!seen.has(k)) { seen.add(k); relations.push(rel); }
  }
  const main = recs[0];
  const parsed = parseRecording({ relations });
  const dedupe = (arr) => { const s = new Set(); return arr.filter((x) => { const k = norm(x.title) + '|' + norm(x.artist); if (s.has(k)) return false; s.add(k); return true; }); };
  const out = {
    found: true,
    match: { id: main.id, title: main.title, artist: credit(main['artist-credit']) },
    groups: mergeGroups(parsed.groups, g?.groups),
    uses: dedupe([...parsed.uses, ...(g?.uses || [])]),
    usedBy: dedupe([...parsed.usedBy, ...(g?.usedBy || [])]).slice(0, 12),
    versions: dedupe(parsed.versions).slice(0, 10),
    source: g ? 'musicbrainz+genius' : 'musicbrainz',
  };
  await fillSamples(out, null);
  creditsCache.set(key, out); persist();
  return out;
}

async function fillSamples(out, g) {
  if (g) { out.uses = g.uses; out.usedBy = g.usedBy.slice(0, 12); }
  const attach = (list) => Promise.all(list.map(async (s) => ({ ...s, preview: await findPreview(s.title, s.artist) })));
  [out.uses, out.usedBy] = await Promise.all([attach(out.uses), attach(out.usedBy)]);
}


// ---------- "See more": other songs that flipped the same original ----------
const flipsCache = new Map();
async function geniusApi(p) {
  const r = await fetch('https://api.genius.com' + p, { headers: { Authorization: 'Bearer ' + GENIUS_TOKEN } });
  return r.ok ? (await r.json()).response : null;
}
async function getFlips({ gid, mbid, title, artist, exclude, excludeArtist }) {
  const key = gid || mbid || norm(title) + '|' + norm(artist);
  let list = flipsCache.get(key);
  if (!list) {
    const tasks = [];
    if (GENIUS_TOKEN) tasks.push((async () => {
      let id = gid ? gid.replace(/^g/, '') : null;
      if (!id && title) {
        const s = await geniusApi('/search?q=' + encodeURIComponent(`${title} ${artist || ''}`));
        const hit = (s?.hits || []).map((h) => h.result).find((x) => norm(x.title).startsWith(norm(title)));
        id = hit?.id;
      }
      if (!id) return [];
      const d = await geniusApi('/songs/' + id);
      const rel = (d?.song?.song_relationships || []).find((r) => r.relationship_type === 'sampled_in');
      return (rel?.songs || []).map((x) => ({ id: 'g' + x.id, title: x.title, artist: x.primary_artist?.name || '' }));
    })());
    if (mbid && /^[0-9a-f-]{36}$/.test(mbid)) tasks.push((async () => {
      const rec = await mb(`recording/${mbid}?inc=recording-rels+artist-credits`);
      return (rec?.relations || [])
        .filter((r) => r['target-type'] === 'recording' && r.type === 'samples material' && r.direction === 'forward' && r.recording)
        .map((r) => ({ id: r.recording.id, title: r.recording.title, artist: credit(r.recording['artist-credit']) }));
    })());
    const lists = await Promise.all(tasks.map((t) => t.catch(() => [])));
    const seen = new Set();
    list = lists.flat().filter((x) => { const k = norm(x.title) + '|' + norm(x.artist); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 24);
    list = await Promise.all(list.map(async (x) => ({ ...x, preview: await findPreview(x.title, x.artist) })));
    flipsCache.set(key, list);
  }
  // never list the song the user is already looking at
  return list.filter((x) => !(norm(x.title) === norm(exclude) && (!excludeArtist || norm(x.artist).includes(norm(excludeArtist).split(' ')[0]))));
}

// ---------- http ----------
const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  try {
    if (url.pathname === '/' ) return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'index.html')), 'text/html; charset=utf-8');

    if (url.pathname === '/api/status') return send(res, 200, { configured: !!CLIENT_ID, loggedIn: !!tokens, genius: !!GENIUS_TOKEN, redirect: REDIRECT });

    if (url.pathname === '/login') {
      if (!CLIENT_ID) return send(res, 400, 'Set SPOTIFY_CLIENT_ID in .env first (see README).', 'text/plain');
      const verifier = b64url(crypto.randomBytes(48));
      pending = { state: b64url(crypto.randomBytes(12)), verifier };
      const q = new URLSearchParams({
        response_type: 'code', client_id: CLIENT_ID, redirect_uri: REDIRECT, state: pending.state,
        code_challenge_method: 'S256', code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
        scope: 'user-read-currently-playing user-read-playback-state',
      });
      res.writeHead(302, { Location: 'https://accounts.spotify.com/authorize?' + q });
      return res.end();
    }

    if (url.pathname === '/callback') {
      if (!pending || url.searchParams.get('state') !== pending.state || !url.searchParams.get('code')) return send(res, 400, 'Login failed or expired. Go back and try again.', 'text/plain');
      const j = await tokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: REDIRECT, code_verifier: pending.verifier });
      pending = null;
      saveTokens({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + j.expires_in * 1000 });
      res.writeHead(302, { Location: '/' });
      return res.end();
    }

    if (url.pathname === '/api/now') {
      const t = await accessToken();
      if (!t) return send(res, 401, { error: 'not_logged_in' });
      const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing?additional_types=track', { headers: { Authorization: 'Bearer ' + t } });
      if (r.status === 204) return send(res, 200, { playing: false });
      if (r.status === 429) return send(res, 429, { error: 'rate_limited', retry: Number(r.headers.get('retry-after') || 5) });
      if (!r.ok) return send(res, 502, { error: 'spotify_' + r.status });
      const j = await r.json();
      const it = j.item;
      if (!it || it.type !== 'track') return send(res, 200, { playing: false, note: 'Not a music track' });
      return send(res, 200, {
        playing: j.is_playing, id: it.id, title: it.name, artists: it.artists.map((a) => a.name),
        album: it.album?.name, year: (it.album?.release_date || '').slice(0, 4),
        art: it.album?.images?.[0]?.url, isrc: it.external_ids?.isrc || null,
        progress: j.progress_ms, duration: it.duration_ms, url: it.external_urls?.spotify, isLocal: !!it.is_local,
      });
    }

    if (url.pathname === '/api/credits') {
      const q = { isrc: url.searchParams.get('isrc') || '', title: url.searchParams.get('title') || '', artist: url.searchParams.get('artist') || '' };
      return send(res, 200, url.searchParams.has('fast') ? await getFast(q) : await getCredits(q));
    }

    if (url.pathname === '/api/flips') {
      const g = (k) => url.searchParams.get(k) || '';
      const list = await getFlips({ gid: g('gid'), mbid: g('mbid'), title: g('title'), artist: g('artist'), exclude: g('exclude'), excludeArtist: g('excludeArtist') });
      return send(res, 200, { flips: list });
    }

    send(res, 404, 'Not found', 'text/plain');
  } catch (e) {
    console.error(e);
    send(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Song DNA running: http://127.0.0.1:${PORT}`);
  if (!CLIENT_ID) console.log('No SPOTIFY_CLIENT_ID yet: manual search works, now-playing needs setup (see README).');
});
