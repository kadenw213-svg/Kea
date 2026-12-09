// Pipelines, Generate steps (Kea 0.136): what a provider sent back, as a file Kea's editors open. Sniffs the bytes (a
// provider's content-type isn't trusted), wraps raw PCM as WAV, refuses anything that isn't audio, an image or a video.
'use strict';

/** A WAV file around 16-bit little-endian PCM. */
function wavFromPcm(pcm, sampleRate = 24000, channels = 1) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** What the bytes are: { ext, kind: 'audio' | 'image' | 'video', mime } or null. */
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  const s = (a, b) => buf.toString('latin1', a, b);
  if (buf[0] === 0x89 && s(1, 4) === 'PNG') return { ext: 'png', kind: 'image', mime: 'image/png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', kind: 'image', mime: 'image/jpeg' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return { ext: 'webp', kind: 'image', mime: 'image/webp' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE') return { ext: 'wav', kind: 'audio', mime: 'audio/wav' };
  if (s(0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { ext: 'mp3', kind: 'audio', mime: 'audio/mpeg' };
  if (s(0, 4) === 'OggS') return { ext: 'ogg', kind: 'audio', mime: 'audio/ogg' };
  if (s(0, 4) === 'fLaC') return { ext: 'flac', kind: 'audio', mime: 'audio/flac' };
  if (s(4, 8) === 'ftyp') {
    const brand = s(8, 12);
    if (/^M4A/.test(brand)) return { ext: 'm4a', kind: 'audio', mime: 'audio/mp4' };
    if (/^qt/.test(brand)) return { ext: 'mov', kind: 'video', mime: 'video/quicktime' };
    return { ext: 'mp4', kind: 'video', mime: 'video/mp4' };
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { ext: 'webm', kind: 'video', mime: 'video/webm' };
  if (s(0, 6) === 'GIF87a' || s(0, 6) === 'GIF89a') return { ext: 'gif', kind: 'image', mime: 'image/gif' };
  // (Kea 0.148: vector pictures from Recraft. Saved as a file only; Kea never runs what's inside one.)
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(buf.toString('utf8', 0, Math.min(buf.length, 2048)))) return { ext: 'svg', kind: 'image', mime: 'image/svg+xml' };
  return null;
}

// (Kea 0.148: the new kinds. Upscale takes a picture or a video and gives back the same kind, so it isn't fixed here;
// the adapter's job says which it asked for. Transcribe and clone give no media: see index.cjs saveOutputs.)
const KIND_OF_STEP = { voice: 'audio', music: 'audio', sfx: 'audio', image: 'image', video: 'video', avatar: 'video', lipsync: 'video', interpolate: 'video', cutout: 'image', foley: 'audio', vedit: 'video', perform: 'video' };
/** The step kinds whose files are video (bigger downloads). */
const VIDEO_KINDS = new Set(['video', 'avatar', 'lipsync', 'interpolate', 'vedit', 'perform', 'upscale', 'foley']);

/**
 * How long a sound or video file is, in seconds, when the bytes say so: a WAV's header, an MP4's movie header (mvhd),
 * or an MP3 by its first frame's bit rate (a constant-rate guess). null when it can't tell. Used so the steps after
 * (lip-sync, upscaling, transcription) can be priced from the real length.
 */
function durationOf(buf, ext) {
  try {
    if (!buf || buf.length < 44) return null;
    if (ext === 'wav') {
      // Walk the chunks for "fmt " (byte rate) and "data" (its length).
      let at = 12;
      let byteRate = 0;
      while (at + 8 <= buf.length) {
        const id = buf.toString('latin1', at, at + 4);
        const size = buf.readUInt32LE(at + 4);
        if (id === 'fmt ') byteRate = buf.readUInt32LE(at + 16);
        if (id === 'data') return byteRate ? Math.round(((Math.min(size, buf.length - at - 8)) / byteRate) * 100) / 100 : null;
        at += 8 + size + (size % 2);
      }
      return null;
    }
    if (ext === 'mp4' || ext === 'mov' || ext === 'm4a') {
      const i = buf.indexOf('mvhd', 0, 'latin1');
      if (i < 4) return null;
      const v = buf[i + 4];
      const ts = v === 1 ? buf.readUInt32BE(i + 24) : buf.readUInt32BE(i + 16);
      const dur = v === 1 ? Number(buf.readBigUInt64BE(i + 28)) : buf.readUInt32BE(i + 20);
      return ts ? Math.round((dur / ts) * 100) / 100 : null;
    }
    if (ext === 'mp3') {
      let at = 0;
      if (buf.toString('latin1', 0, 3) === 'ID3') at = 10 + ((buf[6] & 0x7f) << 21) + ((buf[7] & 0x7f) << 14) + ((buf[8] & 0x7f) << 7) + (buf[9] & 0x7f);
      if (buf[at] !== 0xff || (buf[at + 1] & 0xe0) !== 0xe0) return null;
      const KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
      const kbps = KBPS[buf[at + 2] >> 4];
      return kbps ? Math.round((((buf.length - at) * 8) / (kbps * 1000)) * 100) / 100 : null;
    }
  } catch {}
  return null;
}

/**
 * Check one output against the step's medium and return { buf, ext, kind, mime }. `pcm`: the adapter asked for raw PCM
 * at that rate (it becomes WAV). Throws in plain words when it's something else (an error page, a program…).
 */
function asMedia(buf, stepKind, { pcm, want: wanted } = {}) {
  let b = buf;
  let info = sniff(b);
  if (!info && pcm) {
    b = wavFromPcm(b, pcm);
    info = sniff(b);
  }
  const want = wanted || KIND_OF_STEP[stepKind];
  if (!info) throw new Error('The provider sent back something that isn’t a picture, sound or video Kea can open.');
  if (want && info.kind !== want) throw new Error(`The provider sent back ${info.kind === 'image' ? 'a picture' : info.kind === 'audio' ? 'a sound file' : 'a video'} (${info.ext}) where ${want === 'image' ? 'a picture' : want === 'audio' ? 'a sound file' : 'a video'} was expected.`);
  return { buf: b, ...info };
}

module.exports = { wavFromPcm, sniff, asMedia, durationOf, KIND_OF_STEP, VIDEO_KINDS };
