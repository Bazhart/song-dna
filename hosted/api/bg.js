// Crops + darkens a Spotify artist photo into pieces for the widget background.
// Pieces surround a bottom-right tab (x 274..342, y 92..134 pt); two small PNG corner pieces fill the curved corners with photo.
const sharp = require('sharp');
const PARTS = {
  top: { left: 0, top: 0, width: 684, height: 184 },
  left: { left: 0, top: 184, width: 548, height: 84 },
  bottom: { left: 0, top: 268, width: 684, height: 56 },
};
const CORNERS = {
  cornerTL: { box: { left: 548, top: 184, width: 28, height: 28 }, d: 'M0,0 H28 A28,28 0 0 0 0,28 Z' },
  cornerBL: { box: { left: 548, top: 240, width: 28, height: 28 }, d: 'M0,0 A28,28 0 0 0 28,28 H0 Z' },
};
module.exports = async (req, res) => {
  try {
    const q = new URL(req.url, 'http://x').searchParams;
    const id = q.get('id') || '', name = q.get('p');
    if (!/^[a-f0-9]{40}$/.test(id) || !(PARTS[name] || CORNERS[name])) { res.statusCode = 400; return res.end('bad request'); }
    const r = await fetch('https://i.scdn.co/image/' + id, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) { res.statusCode = 502; return res.end('upstream ' + r.status); }
    const band = await sharp(Buffer.from(await r.arrayBuffer())).resize(684, 324, { fit: 'cover', position: 'centre' }).modulate({ brightness: 0.55 }).toBuffer();
    let out, type;
    if (PARTS[name]) { out = await sharp(band).extract(PARTS[name]).jpeg({ quality: 72 }).toBuffer(); type = 'image/jpeg'; }
    else {
      const c = CORNERS[name], mask = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><path d="' + c.d + '" fill="#fff"/></svg>');
      out = await sharp(band).extract(c.box).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer(); type = 'image/png';
    }
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
    res.end(out);
  } catch (e) { res.statusCode = 500; res.end('error'); }
};
