# Song DNA

**Who is actually behind the song you're playing?**

Song DNA watches your Spotify and shows the people and records inside the track that's on right now: writers, producers, engineers, and the samples it's built on. Hover a sample to hear a 30-second preview of the original.

It runs in three places:

| Surface | What it is | Needs |
|---|---|---|
| **Local web app** | `server.js` + `public/`, opens at `http://127.0.0.1:8888` | Node 18+, zero npm installs |
| **macOS menu-bar app** | A floating panel that sits above every window (`menubar/`) | Xcode Command Line Tools |
| **iPhone widget** | Home Screen widget backed by a tiny hosted endpoint (`hosted/` + `widget/`) | A free Vercel account |

Data sources: Spotify (now playing, read-only), MusicBrainz (credits, some samples), Genius (samples and producers, optional), Apple iTunes Search (previews).

---

## Quick start (local)

```bash
git clone https://github.com/Bazhart/song-dna.git
cd song-dna
cp .env.example .env        # fill in SPOTIFY_CLIENT_ID, optionally GENIUS_TOKEN
node server.js
open http://127.0.0.1:8888
```

1. Create a Spotify app at <https://developer.spotify.com/dashboard> and add the redirect URI `http://127.0.0.1:8888/callback`.
2. (Recommended) Create a Genius API client at <https://genius.com/api-clients> and generate an access token. Sample data gets much better.
3. Click **Connect Spotify** once. Login uses PKCE, so no client secret is ever needed. Tokens are saved to `.tokens.json` (mode 600, git-ignored).

No Spotify setup yet? Manual search still works.

## Menu-bar app (macOS)

```bash
./menubar/build.sh
open menubar/SongDNA.app
```

Left-click the waveform icon to show/hide the floating panel; right-click for options. The app starts `server.js` for you if it isn't already running.

## iPhone widget (hosted endpoint)

The widget can't reach your laptop, so it reads a tiny serverless endpoint instead. **The endpoint is token-protected**: without the token it answers `401` and reveals nothing about what you're listening to.

```bash
cd hosted
npm install
vercel deploy --prod
```

Set these environment variables in Vercel (Project → Settings → Environment Variables), **never in git**:

| Variable | Where it comes from |
|---|---|
| `SPOTIFY_CLIENT_ID` | Your Spotify app |
| `SPOTIFY_REFRESH_TOKEN` | Log in once with the local app, then copy `refresh_token` from `.tokens.json` |
| `GENIUS_TOKEN` | Optional, for producers and samples |
| `SONGDNA_API_TOKEN` | Generate one: `openssl rand -hex 32` |

If `SONGDNA_API_TOKEN` is not set, the endpoint refuses every request. It never falls back to being public.

Then open `widget/widget.js` and replace the two placeholders:

```js
const API_TOKEN = "YOUR_API_TOKEN";              // the SONGDNA_API_TOKEN value
const HOST = "https://YOUR_DEPLOYMENT_URL/";     // e.g. my-song-dna.vercel.app
```

Call it from anything else with:

```bash
curl -H "Authorization: Bearer $SONGDNA_API_TOKEN" https://YOUR_DEPLOYMENT_URL/api/now
```

`?key=` is accepted too, for widget runtimes that can't set headers. Header auth is preferred, because query strings can end up in access logs.

### Test the endpoint locally

```bash
node hosted/test-local.js   # uses the local app's saved login, prints only the JSON response
```

## API (local server)

| Route | Returns |
|---|---|
| `GET /api/status` | Whether Spotify/Genius are configured and you're logged in |
| `GET /api/now` | The track playing now |
| `GET /api/credits?isrc=&title=&artist=` | Writers, producers, engineers, samples |
| `GET /api/flips?title=&artist=` | Other songs that sampled the same record |

The local server binds to `127.0.0.1` only.

## Privacy

- Spotify access is read-only (`user-read-currently-playing`, `user-read-playback-state`).
- Nothing leaves your machine except calls to the data sources above.
- `.env`, `.tokens.json` and the local cache are all git-ignored.

## License

MIT. See [LICENSE](LICENSE).
