// Stand-in media for the tests and the app harness (Kea 0.149, the directed production flow): real files of the right
// shape, made here with no outside tools, deterministic for the same request.
// - png(w, h, seedText): a picture whose colours come from the text (the same prompt gives the same picture), with a
//   "subject" block in the middle, so a keyframe, a reference sheet and a take look related when they share a prompt.
// - h264Mp4({ width, height, seconds, fps, seedText }): a playable MP4 (H.264 Baseline, one track, no sound). Every
//   macroblock is sent raw (I_PCM), so no encoder is needed: an IDR frame first, then P frames that redraw only the
//   moving bar (the rest is skipped), so a 720p clip of 5 s is about 1–2 MB. Any decoder (browsers' WebCodecs, ffmpeg)
//   plays it; Kea's video editor imports, edits and exports it like a real clip.
'use strict';
const zlib = require('zlib');
const crypto = require('crypto');

// ---------- Colours from text ----------
function hashBytes(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest();
}
/** Two colours (background, subject) for a piece of text. */
function coloursOf(text) {
  const h = hashBytes(text);
  const bg = [40 + (h[0] % 140), 40 + (h[1] % 140), 40 + (h[2] % 140)];
  const fg = [90 + (h[3] % 160), 90 + (h[4] % 160), 90 + (h[5] % 160)];
  return { bg, fg };
}

// ---------- PNG ----------
const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return (buf) => {
    let c = -1;
    for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
})();
/** The pixel (r, g, b) of the stand-in picture at x, y, for frame `t` (0–1 across a clip; null: a still). */
function pixel(x, y, w, h, col, t) {
  const inSubject = x > w * 0.35 && x < w * 0.65 && y > h * 0.3 && y < h * 0.85;
  const shade = 0.75 + 0.25 * (y / h);
  let c = inSubject ? col.fg : col.bg.map((v) => Math.round(v * shade));
  if (t !== null) {
    const bar = Math.round(t * (w - w / 10));
    if (x >= bar && x < bar + Math.max(16, Math.round(w / 40))) c = [235, 235, 235];
  }
  return c;
}
function png(w = 288, h = 512, seedText = '') {
  const col = coloursOf(seedText);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(CRC(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const c = pixel(x, y, w, h, col, null);
      raw[o] = c[0];
      raw[o + 1] = c[1];
      raw[o + 2] = c[2];
    }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
/** A picture's size for a shape, at about `long` pixels on its long side (even numbers). */
function sizeFor(aspect, long = 512) {
  const [a, b] = String(aspect || '9:16').split(':').map(Number);
  if (!(a > 0 && b > 0)) return [long, long];
  const w = a >= b ? long : Math.round((long * a) / b / 2) * 2;
  const h = a >= b ? Math.round((long * b) / a / 2) * 2 : long;
  return [w, h];
}

// ---------- H.264 (Baseline, I_PCM) ----------
class Bits {
  constructor() {
    this.bytes = [];
    this.cur = 0;
    this.n = 0;
  }
  u(v, bits) {
    for (let i = bits - 1; i >= 0; i--) {
      this.cur = (this.cur << 1) | ((v >>> i) & 1);
      if (++this.n === 8) this.flush();
    }
  }
  flush() {
    this.bytes.push(this.cur & 0xff);
    this.cur = 0;
    this.n = 0;
  }
  ue(v) {
    const x = v + 1;
    const len = Math.floor(Math.log2(x));
    this.u(0, len);
    this.u(x, len + 1);
  }
  se(v) {
    this.ue(v <= 0 ? -2 * v : 2 * v - 1);
  }
  align0() {
    while (this.n) this.u(0, 1);
  }
  bytesRaw(buf) {
    // (Only called byte-aligned.)
    for (const b of buf) this.bytes.push(b);
  }
  trailing() {
    this.u(1, 1);
    this.align0();
  }
  out() {
    return Buffer.from(this.bytes);
  }
}
/** A NAL unit: header byte, then the payload with emulation prevention. */
function nal(refIdc, type, rbsp) {
  const out = [(refIdc << 5) | type];
  let zeros = 0;
  for (const b of rbsp) {
    if (zeros >= 2 && b <= 3) {
      out.push(3);
      zeros = 0;
    }
    out.push(b);
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return Buffer.from(out);
}
const LOG2_MAX_FRAME_NUM = 4;
function sps(mbw, mbh, cropBottom, cropRight) {
  const b = new Bits();
  b.u(66, 8); // profile_idc: Baseline
  b.u(0xc0, 8); // constraint_set0 and 1
  b.u(40, 8); // level 4.0
  b.ue(0); // seq_parameter_set_id
  b.ue(LOG2_MAX_FRAME_NUM - 4);
  b.ue(2); // pic_order_cnt_type 2
  b.ue(1); // max_num_ref_frames
  b.u(0, 1); // gaps_in_frame_num_value_allowed_flag
  b.ue(mbw - 1);
  b.ue(mbh - 1);
  b.u(1, 1); // frame_mbs_only_flag
  b.u(1, 1); // direct_8x8_inference_flag
  if (cropBottom || cropRight) {
    b.u(1, 1);
    b.ue(0);
    b.ue(cropRight / 2);
    b.ue(0);
    b.ue(cropBottom / 2);
  } else b.u(0, 1);
  b.u(0, 1); // vui_parameters_present_flag
  b.trailing();
  return nal(3, 7, b.out());
}
function pps() {
  const b = new Bits();
  b.ue(0);
  b.ue(0);
  b.u(0, 1); // CAVLC
  b.u(0, 1);
  b.ue(0); // one slice group
  b.ue(0);
  b.ue(0);
  b.u(0, 1);
  b.u(0, 2);
  b.se(0);
  b.se(0);
  b.se(0);
  b.u(1, 1); // deblocking_filter_control_present_flag
  b.u(0, 1);
  b.u(0, 1);
  b.trailing();
  return nal(3, 8, b.out());
}
/** One macroblock's raw samples (16×16 luma, 8×8 Cb, 8×8 Cr) from a YUV frame. */
function pcmOf(frame, mbx, mby) {
  const { Y, U, V, W } = frame;
  const out = Buffer.alloc(384);
  let o = 0;
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) out[o++] = Y[(mby * 16 + y) * W + mbx * 16 + x];
  const cw = W / 2;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out[o++] = U[(mby * 8 + y) * cw + mbx * 8 + x];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out[o++] = V[(mby * 8 + y) * cw + mbx * 8 + x];
  return out;
}
const clampByte = (v) => Math.max(1, Math.min(254, Math.round(v)));
/** A frame as YUV 4:2:0 (coded size W×H, multiples of 16), for time t (0–1). */
function yuvFrame(W, H, w, h, col, t) {
  const Y = Buffer.alloc(W * H);
  const U = Buffer.alloc((W / 2) * (H / 2));
  const V = Buffer.alloc((W / 2) * (H / 2));
  const rgbAt = (x, y) => pixel(Math.min(x, w - 1), Math.min(y, h - 1), w, h, col, t);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [r, g, b] = rgbAt(x, y);
      Y[y * W + x] = clampByte(16 + 0.257 * r + 0.504 * g + 0.098 * b);
    }
  for (let y = 0; y < H / 2; y++)
    for (let x = 0; x < W / 2; x++) {
      const [r, g, b] = rgbAt(x * 2, y * 2);
      U[y * (W / 2) + x] = clampByte(128 - 0.148 * r - 0.291 * g + 0.439 * b);
      V[y * (W / 2) + x] = clampByte(128 + 0.439 * r - 0.368 * g - 0.071 * b);
    }
  return { Y, U, V, W, H };
}
function idrSlice(frame, mbw, mbh, idrId) {
  const b = new Bits();
  b.ue(0); // first_mb_in_slice
  b.ue(7); // slice_type: I (all)
  b.ue(0); // pps id
  b.u(0, LOG2_MAX_FRAME_NUM); // frame_num
  b.ue(idrId); // idr_pic_id
  b.u(0, 1); // no_output_of_prior_pics_flag
  b.u(0, 1); // long_term_reference_flag
  b.se(0); // slice_qp_delta
  b.ue(1); // disable_deblocking_filter_idc: off
  for (let my = 0; my < mbh; my++)
    for (let mx = 0; mx < mbw; mx++) {
      b.ue(25); // I_PCM
      b.align0();
      b.bytesRaw(pcmOf(frame, mx, my));
    }
  b.trailing();
  return nal(3, 5, b.out());
}
/** A P frame: only the macroblocks in `changed` (a Set of mb indexes) are sent (I_PCM); the rest are skipped. */
function pSlice(frame, mbw, mbh, frameNum, changed) {
  const b = new Bits();
  b.ue(0);
  b.ue(5); // slice_type: P (all)
  b.ue(0);
  b.u(frameNum % (1 << LOG2_MAX_FRAME_NUM), LOG2_MAX_FRAME_NUM);
  b.u(0, 1); // num_ref_idx_active_override_flag
  b.u(0, 1); // ref_pic_list_modification_flag_l0
  b.u(0, 1); // adaptive_ref_pic_marking_mode_flag
  b.se(0);
  b.ue(1);
  const total = mbw * mbh;
  const list = [...changed].sort((a, c) => a - c);
  let next = 0;
  for (const i of list) {
    b.ue(i - next); // mb_skip_run
    b.ue(30); // I_PCM in a P slice (5 + 25)
    b.align0();
    b.bytesRaw(pcmOf(frame, i % mbw, Math.floor(i / mbw)));
    next = i + 1;
  }
  if (next < total) b.ue(total - next);
  b.trailing();
  return nal(2, 1, b.out());
}

// ---------- MP4 ----------
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + body.length);
  h.write(type, 4, 'latin1');
  return Buffer.concat([h, body]);
};
const full = (type, version, flags, ...parts) => {
  const vf = Buffer.alloc(4);
  vf.writeUInt32BE(((version & 0xff) << 24) | (flags & 0xffffff));
  return box(type, vf, ...parts);
};
const u32 = (...v) => {
  const b = Buffer.alloc(4 * v.length);
  v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4));
  return b;
};
const u16 = (...v) => {
  const b = Buffer.alloc(2 * v.length);
  v.forEach((x, i) => b.writeUInt16BE(x & 0xffff, i * 2));
  return b;
};
const MATRIX = u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000);

/**
 * A playable H.264 MP4 of `seconds` at `fps`, w×h (even numbers), coloured from `seedText`, with a bar sweeping across
 * (so frames differ). `everyFrames`: the bar moves every this many frames (fewer bytes).
 */
function h264Mp4({ width = 256, height = 448, seconds = 3, fps = 24, seedText = '', everyFrames = 6 } = {}) {
  const w = Math.max(16, Math.round(width / 2) * 2);
  const h = Math.max(16, Math.round(height / 2) * 2);
  const mbw = Math.ceil(w / 16);
  const mbh = Math.ceil(h / 16);
  const W = mbw * 16;
  const H = mbh * 16;
  const col = coloursOf(seedText);
  const n = Math.max(1, Math.round(seconds * fps));
  const spsN = sps(mbw, mbh, H - h, W - w);
  const ppsN = pps();
  const samples = [];
  let prev = null;
  for (let f = 0; f < n; f++) {
    const step = Math.floor(f / everyFrames);
    const t = n > 1 ? Math.min(1, (step * everyFrames) / (n - 1)) : 0;
    if (f === 0) {
      prev = yuvFrame(W, H, w, h, col, t);
      samples.push({ data: idrSlice(prev, mbw, mbh, 0), key: true });
      continue;
    }
    const changed = new Set();
    let frame = prev;
    if (f % everyFrames === 0) {
      frame = yuvFrame(W, H, w, h, col, t);
      for (let my = 0; my < mbh; my++)
        for (let mx = 0; mx < mbw; mx++) {
          const a = pcmOf(prev, mx, my);
          const b2 = pcmOf(frame, mx, my);
          if (!a.equals(b2)) changed.add(my * mbw + mx);
        }
    }
    samples.push({ data: pSlice(frame, mbw, mbh, f, changed), key: false });
    prev = frame;
  }
  // Length-prefixed samples.
  const chunks = samples.map((s) => Buffer.concat([u32(s.data.length), s.data]));
  const mdatBody = Buffer.concat(chunks);
  const timescale = fps * 1000;
  const dur = n * 1000;
  const movieDur = Math.round((n / fps) * 1000);
  const avcC = box('avcC', Buffer.from([1, 66, 0xc0, 40, 0xff, 0xe1]), u16(spsN.length), spsN, Buffer.from([1]), u16(ppsN.length), ppsN);
  const avc1 = box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(w, h), u32(0x00480000, 0x00480000, 0), u16(1), Buffer.alloc(32), u16(0x18, 0xffff), avcC);
  const make = (mdatOffset) => {
    const stbl = box(
      'stbl',
      full('stsd', 0, 0, u32(1), avc1),
      full('stts', 0, 0, u32(1, n, 1000)),
      full('stss', 0, 0, u32(1, 1)),
      full('stsc', 0, 0, u32(1, 1, n, 1)),
      full('stsz', 0, 0, u32(0, n), u32(...chunks.map((c) => c.length))),
      full('stco', 0, 0, u32(1, mdatOffset))
    );
    const minf = box('minf', full('vmhd', 0, 1, u16(0, 0, 0, 0)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), stbl);
    const mdia = box('mdia', full('mdhd', 0, 0, u32(0, 0, timescale, dur), u16(0x55c4, 0)), full('hdlr', 0, 0, u32(0), Buffer.from('vide'), Buffer.alloc(12), Buffer.from('VideoHandler\0')), minf);
    const tkhd = full('tkhd', 0, 3, u32(0, 0, 1, 0, movieDur), Buffer.alloc(8), u16(0, 0, 0, 0), MATRIX, u32(w << 16, h << 16));
    const mvhd = full('mvhd', 0, 0, u32(0, 0, 1000, movieDur, 0x00010000), u16(0x0100), Buffer.alloc(10), MATRIX, Buffer.alloc(24), u32(2));
    return box('moov', mvhd, box('trak', tkhd, mdia));
  };
  const ftyp = box('ftyp', Buffer.from('isom'), u32(0x200), Buffer.from('isomiso2avc1mp41'));
  const moovSize = make(0).length;
  const moov = make(ftyp.length + moovSize + 8);
  return Buffer.concat([ftyp, moov, box('mdat', mdatBody)]);
}

/** A clip's size for a shape and resolution ("720p": 720 on the short side), even numbers. */
function videoSize(aspect, resolution = '720p') {
  const short = { '360p': 360, '480p': 480, '540p': 540, '720p': 720, '1080p': 1080 }[String(resolution).toLowerCase()] || 720;
  const [a, b] = String(aspect || '16:9').split(':').map(Number);
  if (!(a > 0 && b > 0)) return [short, short];
  const long = Math.round((short * Math.max(a, b)) / Math.min(a, b) / 2) * 2;
  return a >= b ? [long, short] : [short, long];
}

module.exports = { png, h264Mp4, sizeFor, videoSize, coloursOf };
