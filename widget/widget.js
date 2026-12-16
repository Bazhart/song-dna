// Set these two before installing the widget. See README → "iPhone widget".
const API_TOKEN = "YOUR_API_TOKEN";
const URL = "https://YOUR_DEPLOYMENT_URL/api/now?key=" + encodeURIComponent(API_TOKEN);
const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o });
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };
const P = (light, dark) => ({ light, dark });
const { ground, well, ink, gray, accent, t, second } = system({
  ground: P("#FF6B35", "#FF6B35"), well: P("#FF8A4F", "#FF8A4F"), ink: P("#2A0800", "#2A0800"),
  gray: P("#2A0800C0", "#2A0800C0"), accent: P("#FFF3E8", "#FFF3E8"), muted: P("#2A0800A0", "#2A0800A0") });
const HOST = "https://YOUR_DEPLOYMENT_URL/";
const pin = (...kids) => ZStack({ align: "topLeading", ...FULL, frameAlign: "topLeading" }, kids);
const box = (x, y, w, h, ...kids) => ZStack({ align: "topLeading", width: w, height: h, frameAlign: "topLeading", offset: { x, y } }, kids);
const piece = (file, x, y, w, h) => Image(HOST + file, { mode: "fill", width: w, height: h, offset: { x, y }, frameAlign: "topLeading", label: "Background" });
const root = { containerBackground: { linear: ["#FF6B35", "#FF5F2D"] }, tint: ink, color: ink, lineGap: 3, padding: 4, ...FULL };
const sampleText = k => k && k.sample ? "sampled " + k.sample.title + (k.sample.artist ? " by " + k.sample.artist : "") : null;
const chunks = (str, cap) => { if (str.length <= cap) return [str]; const w = str.split(" "), out = []; let i = 0; while (i < w.length) { let line = w[i], j = i + 1; while (j < w.length && (line + " " + w[j]).length <= cap) { line += " " + w[j]; j++; } out.push(line); i = j; } return out; };
const TITLE_CAP = 16, ARTIST_CAP = 22;
const plan = k => { const art = k.artists.join(", "), names = k.producers.join(", "), sm = sampleText(k), c = names ? Math.min(2, Math.ceil(names.length / 26)) : 0, sl = sm ? Math.min(2, Math.ceil(sm.length / 26)) : 0, a = Math.ceil(art.length / ARTIST_CAP); return { art, a, full: a <= 2 && a <= 5 - c - sl }; };
const pagesOf = k => { if (!k) return ["main"]; const pl = plan(k), n = Math.max(chunks(k.title, TITLE_CAP).length, pl.full ? 1 : chunks(pl.art, ARTIST_CAP).length), p = Array.from({ length: n }, () => "main"); const sm = sampleText(k); if (sm && sm.length >= 48) p.push("sample"); return p; };
const dayKey = (now, zone) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
const tally = (st, now, zone) => { const d = dayKey(now, zone); return st.today === d ? { count: st.count || 0, prev: st.prev || 0 } : { count: 0, prev: Math.max(st.prev || 0, st.today ? st.count || 0 : 0) }; };
const DARK = "#C23A00";
widget = {
  layout: 2,
  initialState: { track: null, page: 0, today: "", ids: [], count: 0, prev: 0 },
  refreshMinutes: 15,
  actions: { async refresh(ctx) { ctx.state.page = 0; await widget.load(ctx); }, async flip(ctx) { ctx.state.page = ((ctx.state.page || 0) + 1) % pagesOf(ctx.state.track).length; } },
  leftOut: { small: ["refresh", "flip"], large: ["flip"], extraLarge: ["flip"] },
  timeline(ctx) {
    const n = pagesOf(ctx.state.track).length;
    if (n < 2) return [];
    return Array.from({ length: 20 }, (_, i) => ({ at: ctx.now + (i + 1) * 180000, state: { page: (i + 1) % n } }));
  },
  async load(ctx) {
    const r = await fetch(URL);
    if (!r.ok) throw new Error("HTTP " + r.status + " for now playing: " + (await r.text()).slice(0, 200));
    const d = await r.json();
    if (d && d.id) {
      const st = ctx.state, k = dayKey(ctx.now, ctx.timeZone);
      if (st.today !== k) { st.prev = Math.max(st.prev || 0, st.today ? st.count || 0 : 0); st.today = k; st.ids = []; st.count = 0; }
      if (!st.ids.includes(d.id)) { st.ids.push(d.id); st.count = st.ids.length; }
    }
    if (d && d.title) ctx.state.track = { title: d.title, artists: d.artists || [], cover: d.cover || null, artistImg: d.artistImage || null, producers: d.producers || [], sample: d.sample || null, playing: !!d.playing };
  },
  render(ctx) {
    const f = ctx.family, k = ctx.state.track;
    if (!k) return VStack({ ...root, align: "leading", spacing: 4 }, Spacer(), t("No song yet", 17, "bold"), second("Play something on Spotify", 13, { lineLimit: 2 }), Spacer());
    const artist = k.artists.join(", "), small = f === "small", medium = f === "medium", xl = f === "extraLarge";
    const sample = k.sample ? "sampled " + k.sample.title + (k.sample.artist ? " by " + k.sample.artist : "") : null;
    const size = small ? 56 : medium ? 46 : xl ? 306 : 130;
    const cover = k.cover
      ? Image(k.cover, { mode: "fill", width: size, height: xl ? 200 : size, cornerRadius: 12, label: "Album cover for " + k.title })
      : ZStack({ width: size, height: xl ? 200 : size, background: well, cornerRadius: 12 }, Icon("music-note", { font: 28, color: gray, style: "duotone" }));
    const photoBg = medium && k.artistImg, fg = photoBg ? "#FFFFFF" : ink, fg2 = photoBg ? "#FFFFFFD0" : gray;
    const names = k.producers.join(", ");
    const credit = names ? t(names, medium ? 13 : 17, "semibold", { lineLimit: medium ? 2 : 4, maxWidth: "infinity", frameAlign: "leading", color: fg }) : null;
    const smp = sample ? second(sample, 13, { lineLimit: 2, color: fg2 }) : null;
    const rf = Button({ action: "refresh", style: "plain" }, Icon("arrow-clockwise", { label: "Refresh", font: 17, color: gray, width: 32, height: 32, frameAlign: "trailing" }));
    const rfl_unused = Button({ action: "refresh", style: "plain" }, Icon("arrow-clockwise", { label: "Refresh", font: 17, color: gray, width: 32, height: 32, frameAlign: "leading" }));
    const status = k.playing ? "Playing now" : "Last played";
    if (small) return VStack({ ...root, align: "leading", spacing: 0 }, List({ id: "producers", spacing: 0 },
      Header(t("Prod. by", 13, "semibold")), t(k.title, 15, "bold", { lineLimit: 2, height: 44, maxWidth: "infinity", frameAlign: "leading" }), ...k.artists.map(n => second(n, 13, { height: 36, lineLimit: 2, maxWidth: "infinity", frameAlign: "leading" })), ...k.producers.map(n => t(n, 15, "regular", { height: 36, maxWidth: "infinity", frameAlign: "leading" }))));
    const { count, prev } = tally(ctx.state, ctx.now, ctx.timeZone), crown = count > 0 && count > prev;
    const counter = VStack({ spacing: 0, align: "center" }, Icon("crown", { font: 17, style: "fill", color: accent, hidden: !crown, label: crown ? "New high score" : "" }),
      t(count, 34, "bold", { color: fg, lineLimit: 1, minScale: 0.6, textAlign: "center", label: count + " songs discovered today" }));
    if (medium) {
      const pgs = pagesOf(k), idx = (ctx.state.page || 0) % pgs.length, pg = pgs[idx];
      const tc = chunks(k.title, TITLE_CAP), ac = chunks(artist, ARTIST_CAP), pl = plan(k);
      const GREY = "#E8541E", rx = 14 / 60, ry = 14 / 42, rx2 = 14 / 68;
      const base = Path({ d: [["M", rx2, 0], ["L", 1, 0], ["L", 1, 1], ["L", rx2, 1], ["Q", 0, 1, 0, 1 - ry], ["L", 0, ry], ["Q", 0, 0, rx2, 0], ["Z"]], fill: GREY, width: 68, height: 42, offset: { x: 274, y: 92 }, frameAlign: "topLeading" });
      const tab = Button({ action: "refresh", style: "plain" }, ZStack({ width: 60, height: 42 },
        Path({ d: [["M", rx, 0], ["L", 1, 0], ["L", 1, 1], ["L", rx, 1], ["Q", 0, 1, 0, 1 - ry], ["L", 0, ry], ["Q", 0, 0, rx, 0], ["Z"]], fill: GREY, width: 60, height: 42 }),
        Icon("arrow-clockwise", { label: "Refresh", font: 28, style: "bold", weight: "bold", color: "#FFFFFF", offset: { x: 5, y: 0 } })));
      const content = HStack({ lineGap: 3, padding: 20, spacing: 12, align: "center", ...FULL },
        VStack({ align: "leading", spacing: 0, width: 46, height: 98 }, cover, Spacer()),
        VStack({ align: "leading", spacing: 4, ...FULL },
          VStack({ align: "leading", spacing: 6 }, t(pg === "sample" ? tc[0] : tc[idx % tc.length], 20, "bold", { minScale: 0.8, color: fg }), pl.full ? second(artist, 13, { lineLimit: pl.a, color: fg2 }) : second(pg === "sample" ? ac[0] : ac[idx % ac.length], 13, { color: fg2 })),
          pg === "sample" ? t(sample, 15, "semibold", { lineLimit: 3, maxWidth: "infinity", frameAlign: "leading", color: fg }) : null, pg === "sample" ? null : credit, pg === "sample" ? null : smp),
        VStack({ align: "center", spacing: 0, height: 122 }, counter, Spacer()));
      const aid = photoBg ? k.artistImg.split("/").pop() : "", U = p => HOST + "api/bg?p=" + p + "&id=" + aid;
      const img = (p, x, y, w, h) => Image(U(p), { mode: "fill", width: w, height: h, offset: { x, y }, frameAlign: "topLeading", label: "Background" });
      return ZStack({ fullBleed: true, padding: 0, containerBackground: { linear: [photoBg ? "#1A0A05" : "#FF6B35", photoBg ? "#1A0A05" : "#FF6B35"] }, color: fg, tint: fg, ...FULL },
        photoBg ? pin(img("top", 0, 0, 342, 92), img("left", 0, 92, 274, 42), img("bottom", 0, 134, 342, 28), img("cornerTL", 274, 92, 14, 14), img("cornerBL", 274, 120, 14, 14)) : null,
        content, pin(base, box(274, 92, 60, 42, tab)));
    }
    const head = VStack({ align: "leading", spacing: 6, ...FULL }, HStack({ spacing: 8 }, crown ? Icon("crown", { font: 17, style: "fill", color: accent, label: "New high score" }) : null, t(count, 28, "bold", { label: count + " songs discovered today" }), Spacer(), rf), t(k.title, xl ? 28 : 20, "bold", { lineLimit: 2, minScale: 0.8 }), second(artist, 15, { lineLimit: 2 }));
    const blocks0 = [credit ? VStack({ align: "leading", spacing: 4 }, second("Beatmakers", 15), credit) : null,
      sample ? VStack({ align: "leading", spacing: 4 }, second("Sample", 15), t(sample, 17, "semibold", { lineLimit: 4, maxWidth: "infinity", frameAlign: "leading" })) : null], blocks = blocks0;
    if (xl) return VStack({ ...root, align: "leading", spacing: 16 }, cover, head, ...blocks, Spacer());
    return VStack({ ...root, align: "leading", spacing: 16 }, HStack({ spacing: 16, align: "center" }, cover, head), ...blocks, Spacer());
  },
};
