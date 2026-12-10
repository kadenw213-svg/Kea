// Electron helper for scripts/ai-eval/artDirect.mjs (Kea 0.152): picture work in a hidden window, nothing installed.
//   electron artTools.cjs <jobs.json>   → writes the files, prints "@@ {json}" per job
// Jobs:
//   { op: 'resize', in, out, max }                 a JPEG at most `max` px on the long side (for the judge: 512–768)
//   { op: 'frames', in, times, out, max }          frames of a video (out: a pattern with {n}) as JPEGs
//   { op: 'type', in, out, treatment, headline, sub, max }
//        treatment 'plate': the common machine look (centred, a rounded box behind every line, one size, system font);
//        treatment 'directed': an art director's setting (in the picture's emptiest third, balanced lines, a clear
//        scale between headline and the line under it, a quiet shadow instead of a box, colour picked for contrast).
//   { op: 'standin', out, look, seed, w, h }       a stand-in picture: 'ai' (centred, symmetric, gradient, flat) or
//        'crafted' (off-centre, directional light, texture): only to exercise the loop without a picture service.
//   { op: 'video', ins, out, seconds, w, h, fps, treatment, headline, sub }  stills with a slow push (Ken Burns), the
//        type eased in ('directed') or popped on ('plate'), recorded to WebM with the canvas recorder.
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const jobsFile = process.argv[process.argv.length - 1];
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'kea-arttools-')));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const PAGE = `
const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('cannot load ' + src)); i.src = src; });
const fit = (w, h, max) => { const s = Math.min(1, max / Math.max(w, h)); return [Math.round(w * s), Math.round(h * s)]; };
const jpeg = (c, q = 0.86) => c.toDataURL('image/jpeg', q).split(',')[1];
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rnd(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function wrap(ctx, text, maxW) {
  const words = String(text).split(/\\s+/).filter(Boolean); const lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur);
  // balance: move words down while the last line is much shorter
  for (let k = 0; k < 4 && lines.length > 1; k++) { const a = lines[lines.length - 2].split(' '); const b = lines[lines.length - 1]; if (a.length > 1 && ctx.measureText(b).width < ctx.measureText(lines[lines.length - 2]).width * 0.6) { const w = a.pop(); lines[lines.length - 2] = a.join(' '); lines[lines.length - 1] = w + ' ' + b; } else break; }
  return lines;
}
function busyness(ctx, x, y, w, h) {
  const d = ctx.getImageData(x, y, w, h).data; let s = 0, s2 = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 7) { const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; s += l; s2 += l * l; n++; }
  const m = s / n; return { varc: s2 / n - m * m, mean: m };
}
function drawType(ctx, W, H, treatment, headline, sub, t = 1) {
  const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
  if (treatment === 'plate') {
    const size = Math.round(W * 0.06); ctx.font = '600 ' + size + 'px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const lines = [...wrap(ctx, headline, W * 0.8), ...(sub ? wrap(ctx, sub, W * 0.8) : [])];
    if (t < 0.5) return;
    lines.forEach((l, i) => { const y = H * 0.5 + (i - (lines.length - 1) / 2) * size * 1.5; const w = ctx.measureText(l).width + size; ctx.fillStyle = 'rgba(20,20,40,0.72)'; const r = size * 0.4, x0 = W / 2 - w / 2, y0 = y - size * 0.7, h0 = size * 1.4; ctx.beginPath(); ctx.roundRect(x0, y0, w, h0, r); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(l, W / 2, y); });
    return;
  }
  // directed: the emptiest of the top or bottom third, left-aligned on the margin
  const top = busyness(ctx, 0, 0, W, Math.round(H / 3)); const bot = busyness(ctx, 0, Math.round(H * 2 / 3), W, Math.round(H / 3));
  const useTop = top.varc <= bot.varc; const zone = useTop ? top : bot;
  const light = zone.mean > 150; const ink = light ? '#141414' : '#FFFFFF';
  const m = Math.round(W * 0.08); const hs = Math.round(W * 0.085); const ss = Math.round(hs * 0.42);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = '700 ' + hs + 'px Georgia'; const hl = wrap(ctx, headline, W * 0.7);
  ctx.font = '500 ' + ss + 'px "Segoe UI", Arial'; const sl = sub ? wrap(ctx, sub, W * 0.62) : [];
  const blockH = hl.length * hs * 1.05 + (sl.length ? ss * 0.9 + sl.length * ss * 1.35 : 0);
  let y = useTop ? H * 0.1 + hs : H * 0.9 - blockH + hs;
  ctx.shadowColor = light ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.45)'; ctx.shadowBlur = Math.round(hs * 0.35); ctx.shadowOffsetY = Math.round(hs * 0.04);
  hl.forEach((l, i) => { const a = ease((t - i * 0.12) / 0.5); ctx.globalAlpha = a; ctx.fillStyle = ink; ctx.font = '700 ' + hs + 'px Georgia'; ctx.fillText(l, m, y + (1 - a) * hs * 0.3); y += hs * 1.05; });
  y += ss * 0.9;
  sl.forEach((l, i) => { const a = ease((t - (hl.length + i) * 0.12 - 0.1) / 0.5); ctx.globalAlpha = a * 0.9; ctx.fillStyle = ink; ctx.font = '500 ' + ss + 'px "Segoe UI", Arial'; ctx.fillText(l, m, y); y += ss * 1.35; });
  ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
}
function standin(look, seed, W, H) {
  const c = canvas(W, H); const x = c.getContext('2d'); const r = rnd(seed);
  if (look === 'ai') {
    const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#6a3cff'); g.addColorStop(1, '#19c3ff'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = '#ff7a1a'; x.beginPath(); x.arc(W / 2, H / 2, Math.min(W, H) * 0.22, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#ffffff'; x.fillRect(W / 2 - W * 0.06, H / 2 - H * 0.2, W * 0.12, H * 0.4);
    x.strokeStyle = '#ffe0f0'; x.lineWidth = 6; for (let k = 0; k < 4; k++) { x.beginPath(); x.arc(W / 2, H / 2, Math.min(W, H) * (0.28 + k * 0.05), 0, Math.PI * 2); x.stroke(); }
  } else {
    const g = x.createLinearGradient(0, 0, W, 0); g.addColorStop(0, '#d9b98f'); g.addColorStop(1, '#5a4634'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = '#3b2c20'; x.fillRect(0, H * 0.68, W, H * 0.32);
    const cx = W * 0.64, cy = H * 0.6; x.fillStyle = 'rgba(0,0,0,0.35)'; x.beginPath(); x.ellipse(cx + W * 0.06, cy + H * 0.1, W * 0.14, H * 0.025, 0, 0, Math.PI * 2); x.fill();
    const mg = x.createLinearGradient(cx - W * 0.1, 0, cx + W * 0.1, 0); mg.addColorStop(0, '#f4efe6'); mg.addColorStop(1, '#a89c8a'); x.fillStyle = mg; x.beginPath(); x.roundRect(cx - W * 0.1, cy - H * 0.14, W * 0.2, H * 0.24, 12); x.fill();
    const id = x.getImageData(0, 0, W, H); for (let i = 0; i < id.data.length; i += 4) { const n = (r() - 0.5) * 26; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n; } x.putImageData(id, 0, 0);
  }
  return c;
}
window.__job = async (j) => {
  if (j.op === 'standin') return { data: jpeg(standin(j.look, j.seed || 1, j.w || 768, j.h || 768)) };
  if (j.op === 'resize' || j.op === 'type') {
    const img = await load(j.src); const [w, h] = fit(img.naturalWidth, img.naturalHeight, j.max || 1024);
    const c = canvas(w, h); const x = c.getContext('2d'); x.drawImage(img, 0, 0, w, h);
    if (j.op === 'type') drawType(x, w, h, j.treatment, j.headline, j.sub, 1);
    return { data: jpeg(c) };
  }
  if (j.op === 'frames') {
    const v = document.createElement('video'); v.src = j.src; v.muted = true; await new Promise((r, e) => { v.onloadeddata = r; v.onerror = () => e(new Error('cannot load video')); });
    const out = [];
    for (const t of j.times) { await new Promise((r) => { v.onseeked = r; v.currentTime = Math.min(t, (v.duration || t) - 0.05); }); const [w, h] = fit(v.videoWidth, v.videoHeight, j.max || 640); const c = canvas(w, h); c.getContext('2d').drawImage(v, 0, 0, w, h); out.push(jpeg(c)); }
    return { frames: out, duration: v.duration };
  }
  if (j.op === 'video') {
    const imgs = []; for (const s of j.srcs) imgs.push(await load(s));
    const W = j.w || 540, H = j.h || 960, fps = j.fps || 24, per = j.seconds || 3; const c = canvas(W, H); const x = c.getContext('2d');
    const rec = new MediaRecorder(c.captureStream(fps), { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 4e6 }); const chunks = []; rec.ondataavailable = (e) => chunks.push(e.data);
    rec.start();
    const total = imgs.length * per; const t0 = performance.now(); const want = (j.frameTimes || []).slice().sort((a, b) => a - b); const shots = [];
    await new Promise((done) => { const tick = () => { const t = (performance.now() - t0) / 1000; if (t >= total) return done(); const k = Math.min(imgs.length - 1, Math.floor(t / per)); const u = (t - k * per) / per; const img = imgs[k]; const s = 1 + 0.08 * u * (k % 2 ? -1 : 1) + (k % 2 ? 0.08 : 0); const iw = img.naturalWidth, ih = img.naturalHeight; const cover = Math.max(W / iw, H / ih) * s; const dw = iw * cover, dh = ih * cover; x.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh); if (k === 0) drawType(x, W, H, j.treatment, j.headline, '', j.treatment === 'plate' ? (u > 0 ? 1 : 0) : u * per / 1.2); if (k === imgs.length - 1 && j.sub) drawType(x, W, H, j.treatment, j.sub, '', j.treatment === 'plate' ? 1 : u * per / 1.2); if (shots.length < want.length && t >= want[shots.length]) { const [fw, fh] = fit(W, H, j.max || 768); const f = canvas(fw, fh); f.getContext('2d').drawImage(c, 0, 0, fw, fh); shots.push(jpeg(f)); } setTimeout(tick, 1000 / fps); }; tick(); });
    rec.stop(); await new Promise((r) => (rec.onstop = r));
    const buf = await new Blob(chunks, { type: 'video/webm' }).arrayBuffer(); let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return { data: btoa(s), webm: true, shots };
  }
  throw new Error('unknown op ' + j.op);
};`;

const url = (p) => 'file:///' + String(p).replace(/\\/g, '/');
process.on('unhandledRejection', (e) => {
  process.stdout.write('@@ ' + JSON.stringify({ ok: false, out: '', error: String(e?.message || e) }) + '\n');
  app.exit(1);
});
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, width: 600, height: 1000, webPreferences: { offscreen: false, webSecurity: false, backgroundThrottling: false } });
  await w.loadURL('data:text/html,<!doctype html><meta charset="utf-8"><body></body>');
  // (The page script ends on an assignment of a function, which can't be sent back: end it on a plain value.)
  await w.webContents.executeJavaScript(`${PAGE}\n;0`);
  const jobs = JSON.parse(fs.readFileSync(jobsFile, 'utf8'));
  for (const j of jobs) {
    try {
      const r = await w.webContents.executeJavaScript(`window.__job(${JSON.stringify({ ...j, ...(j.in ? { src: url(j.in) } : {}), ...(j.ins ? { srcs: j.ins.map(url) } : {}) })})`);
      fs.mkdirSync(path.dirname(j.out), { recursive: true });
      if (r.frames) {
        const files = r.frames.map((d, n) => {
          const f = j.out.replace('{n}', String(n + 1).padStart(2, '0'));
          fs.writeFileSync(f, Buffer.from(d, 'base64'));
          return f;
        });
        process.stdout.write('@@ ' + JSON.stringify({ ok: true, out: j.out, files, duration: r.duration }) + '\n');
      } else {
        fs.writeFileSync(j.out, Buffer.from(r.data, 'base64'));
        // (A video's frames, captured while it was drawn, for the judge.)
        const shots = (r.shots || []).map((d, n) => {
          const f = j.out.replace(/\.webm$/, ` frame ${String(n + 1).padStart(2, '0')}.jpg`);
          fs.writeFileSync(f, Buffer.from(d, 'base64'));
          return f;
        });
        process.stdout.write('@@ ' + JSON.stringify({ ok: true, out: j.out, ...(shots.length ? { files: shots } : {}) }) + '\n');
      }
    } catch (e) {
      process.stdout.write('@@ ' + JSON.stringify({ ok: false, out: j.out, error: String(e.message || e) }) + '\n');
    }
  }
  app.exit(0);
});
