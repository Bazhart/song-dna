// Local check of api/now.js using the Mac app's saved login. Prints only the endpoint's JSON, never secrets.
const fs = require('fs'), path = require('path');
for (const l of fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n')) {
  const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m) process.env[m[1]] = m[2];
}
const t = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.tokens.json'), 'utf8'));
process.env.SPOTIFY_REFRESH_TOKEN = 'unused-in-test';
process.env.SONGDNA_API_TOKEN = process.env.SONGDNA_API_TOKEN || 'local-test-token';
process.env.TEST_ACCESS_TOKEN = t.access_token; // valid for about an hour after the Mac app last refreshed it
const handler = require('./api/now.js');
const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { console.log(this.statusCode || 200, b); } };
handler({ headers: { authorization: 'Bearer ' + process.env.SONGDNA_API_TOKEN }, url: '/api/now' }, res);
