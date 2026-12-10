// Finishing effects on adjustment layers (Kea 0.150): film grain, glow, light leaks, vignette, camera shake,
// sharpen, denoise, letterbox bars and a grade over everything below. An adjustment layer is a clip (kind 'adjust')
// on a video track; while it plays, its effects apply to the picture made by the tracks under it (the titles and
// captions above it stay clean, as in Premiere and Resolve). Both renderers run the same shader (ADJUST_GLSL): the
// 16-bit compositor natively on its frame, the basic renderer through AdjustGl on its 2D canvas. The pure parts
// (shake path, motion-blur amount, uniforms) are here so the tests check them directly.
import type { AdjustFx, Clip, Colour } from './model';
import { propAt } from './model';

/* ---------- Pure helpers ---------- */

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const amt = (v: number | undefined) => clamp01((Number(v) || 0) / 100);

/** True when an adjustment layer would change the picture. */
export function adjustActive(fx: AdjustFx | undefined): boolean {
  if (!fx) return false;
  const c = fx.colour || {};
  return !!(fx.grain || fx.glow || fx.sharpen || fx.denoise || fx.vignette || fx.leak || fx.shake || (fx.letterbox && fx.letterbox > 0) || Object.values(c).some((v) => Math.abs(Number(v) || 0) > 1e-4));
}

/**
 * The camera-shake offset at timeline time t: dx, dy as fractions of the frame, rot in radians, and the zoom that
 * keeps the edges out of sight. Smooth (sums of slow sines at unrelated rates, like a hand), the same every render.
 */
export function shakeAt(amount: number, speed: number, t: number, seed = 0): { dx: number; dy: number; rot: number; zoom: number } {
  const a = amt(amount) * 0.02;
  if (a <= 0) return { dx: 0, dy: 0, rot: 0, zoom: 1 };
  const w = Math.max(0.5, Math.min(30, speed || 6)) * Math.PI * 2;
  const s = seed * 1.7;
  const n = (k: number, p: number) => Math.sin(t * w * k + p + s) * 0.65 + Math.sin(t * w * k * 1.83 + p * 1.9 + s) * 0.27 + Math.sin(t * w * k * 3.1 + p * 3.1 + s) * 0.08;
  const dx = a * n(0.53, 0.3);
  const dy = a * n(0.61, 2.1);
  const rot = a * 0.6 * n(0.37, 4.2);
  return { dx, dy, rot, zoom: 1 + a * 2.4 + Math.abs(rot) * 0.6 };
}

/**
 * Extra blur (project pixels, a Gaussian sigma) for motion blur on a clip at t: how far its picture moves in one
 * frame (position, and the edge of its picture as it scales), times the shutter share (100 = 180°, half a frame).
 * Zero when the clip has no motion blur or isn't moving.
 */
export function motionBlurAt(c: Clip, t: number, fps: number, W: number, H: number): number {
  const mb = amt(c.motionBlur);
  if (mb <= 0) return 0;
  const dt = 1 / Math.max(1, fps);
  if (!c.kf.x?.length && !c.kf.y?.length && !c.kf.scale?.length && !c.kf.rotation?.length) return 0;
  const dx = propAt(c, 'x', t) - propAt(c, 'x', t - dt);
  const dy = propAt(c, 'y', t) - propAt(c, 'y', t - dt);
  // The picture's edge moves by half the size change.
  const ds = ((propAt(c, 'scale', t) - propAt(c, 'scale', t - dt)) / 100) * Math.hypot(W, H) * 0.5;
  const dr = (((propAt(c, 'rotation', t) - propAt(c, 'rotation', t - dt)) * Math.PI) / 180) * Math.hypot(W, H) * 0.5;
  const move = Math.hypot(dx, dy) + Math.abs(ds) + Math.abs(dr);
  // A smear of length L looks like a Gaussian of sigma ≈ L / 3; capped so a cut-style jump doesn't blur the frame away.
  return Math.min(W * 0.02, (move * mb * 0.5) / 3);
}

/** The adjustment effects as shader values at timeline time t (fps for the grain's frame-to-frame change). */
export function adjustUniforms(fx: AdjustFx, t: number, fps: number, W: number, H: number, mix: number) {
  const sh = shakeAt(fx.shake || 0, fx.shakeSpeed || 6, t);
  const c: Partial<Colour> = fx.colour || {};
  const lc = hexRgb(fx.leakColor || '#ff9a3c');
  return {
    mix: clamp01(mix),
    grain: amt(fx.grain),
    grainSize: Math.max(1, Math.min(4, fx.grainSize || 1.5)),
    glow: amt(fx.glow),
    sharpen: amt(fx.sharpen),
    denoise: amt(fx.denoise),
    vignette: amt(fx.vignette),
    leak: amt(fx.leak),
    leakColor: lc,
    shake: [sh.dx, sh.dy, sh.rot] as [number, number, number],
    shakeZoom: sh.zoom,
    letterbox: fx.letterbox && fx.letterbox > 0 ? Math.max(0, (1 - (W / H) / fx.letterbox) / 2) : 0,
    aspect: W / H,
    time: t,
    seed: (Math.round(t * Math.max(1, fps)) % 997) / 997,
    exposure: Number(c.exposure) || 0,
    contrast: (Number(c.contrast) || 0) / 100,
    saturation: (Number(c.saturation) || 0) / 100,
    temp: (Number(c.temperature) || 0) / 100,
    tint: (Number(c.tint) || 0) / 100,
    high: (Number(c.highlights) || 0) / 100,
    shadow: (Number(c.shadows) || 0) / 100
  };
}
export type AdjustValues = ReturnType<typeof adjustUniforms>;

export function hexRgb(hex: string): [number, number, number] {
  const h = String(hex || '').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h.slice(0, 6), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Ready-made adjustment layers (the Effects panel and edit_plan's finish presets). Tasteful amounts. */
export const ADJUST_PRESETS: { id: string; label: string; hint: string; fx: AdjustFx }[] = [
  { id: 'film', label: 'Film', hint: 'Fine grain, a soft vignette and a little glow.', fx: { grain: 22, grainSize: 1.6, vignette: 25, glow: 12 } },
  { id: 'grain', label: 'Film grain', hint: 'Fine, even grain, strongest in the mid-tones.', fx: { grain: 30, grainSize: 1.5 } },
  { id: 'glow', label: 'Glow', hint: 'A soft bloom around the bright parts.', fx: { glow: 35 } },
  { id: 'leak', label: 'Light leak', hint: 'Warm light drifting across the frame.', fx: { leak: 40, leakColor: '#ff9a3c' } },
  { id: 'vignette', label: 'Vignette', hint: 'Darker corners draw the eye to the middle.', fx: { vignette: 40 } },
  { id: 'shake', label: 'Shake', hint: 'A handheld feel (keep it short).', fx: { shake: 35, shakeSpeed: 6 } },
  { id: 'impact', label: 'Impact', hint: 'A hard, fast shake for a hit or a beat drop.', fx: { shake: 90, shakeSpeed: 14 } },
  { id: 'sharpen', label: 'Sharpen', hint: 'Crisper detail (soft or upscaled footage).', fx: { sharpen: 40 } },
  { id: 'denoise', label: 'Denoise', hint: 'Smooths grainy low-light footage, keeping edges.', fx: { denoise: 50 } },
  { id: 'letterbox', label: 'Letterbox', hint: 'Cinema bars top and bottom (2.39:1).', fx: { letterbox: 2.39 } },
  { id: 'clean', label: 'Crisp', hint: 'A touch of sharpening and contrast for product shots.', fx: { sharpen: 25, colour: { contrast: 6, saturation: 4 } } }
];

/* ---------- The shader ---------- */

/**
 * GLSL shared by both renderers. The includer defines SRC(uv) (display-space RGB of the picture so far) and declares
 * u_texel (1/size of that picture). adjust(uv) returns the finished display-space RGB.
 */
export const ADJUST_GLSL = `
uniform vec2 u_texel;
uniform vec2 u_res;
uniform float u_mix, u_grain, u_grainSize, u_glow, u_sharpen, u_denoise, u_vig, u_leak, u_letterbox, u_aspect, u_time, u_seed, u_shakeZoom;
uniform vec3 u_leakColor;
uniform vec3 u_shake;
uniform float u_exposure, u_contrast, u_saturation, u_temp, u_tint, u_high, u_shadow;
const vec3 ALUMA = vec3(0.2126, 0.7152, 0.0722);
float ahash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031 + u_seed * 7.13);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 shakeUv(vec2 uv) {
  vec2 c = uv - 0.5;
  c.x *= u_aspect;
  float cs = cos(u_shake.z);
  float sn = sin(u_shake.z);
  c = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  c.x /= u_aspect;
  return c / u_shakeZoom + 0.5 + u_shake.xy;
}
vec3 adjust(vec2 uv0) {
  vec2 uv = shakeUv(uv0);
  vec3 c = SRC(uv);
  if (u_denoise > 0.0) {
    // Edge-aware smoothing: neighbours count less the more they differ (a small bilateral filter).
    vec3 acc = c;
    float wsum = 1.0;
    float range = 0.02 + 0.18 * u_denoise;
    for (int i = -2; i <= 2; i++) {
      for (int j = -2; j <= 2; j++) {
        if (i == 0 && j == 0) continue;
        vec3 s = SRC(uv + vec2(float(i), float(j)) * u_texel);
        vec3 d = s - c;
        float w = exp(-dot(d, d) / (range * range)) * exp(-float(i * i + j * j) / 4.5);
        acc += s * w;
        wsum += w;
      }
    }
    c = mix(c, acc / wsum, min(1.0, 0.4 + u_denoise));
  }
  if (u_sharpen > 0.0) {
    vec3 n = SRC(uv + vec2(u_texel.x, 0.0)) + SRC(uv - vec2(u_texel.x, 0.0)) + SRC(uv + vec2(0.0, u_texel.y)) + SRC(uv - vec2(0.0, u_texel.y));
    c += (c - n * 0.25) * u_sharpen * 1.6;
  }
  // The grade (the same maths as a clip's colour correction).
  c *= exp2(u_exposure);
  c += vec3(u_temp * 0.08 + u_tint * 0.04, -u_tint * 0.08, -u_temp * 0.08 + u_tint * 0.04);
  float l = dot(c, ALUMA);
  c += u_shadow * 0.25 * (1.0 - smoothstep(0.0, 0.55, l));
  c += u_high * 0.25 * smoothstep(0.45, 1.0, l);
  c = (c - 0.5) * (1.0 + u_contrast) + 0.5;
  l = dot(c, ALUMA);
  c = mix(vec3(l), c, 1.0 + u_saturation);
  c = clamp(c, 0.0, 1.0);
  if (u_glow > 0.0) {
    // Bloom: the bright parts of a ring of samples at two radii, added back with a screen blend.
    vec3 b = vec3(0.0);
    float r1 = 0.006;
    float r2 = 0.016;
    for (int k = 0; k < 12; k++) {
      float a = float(k) * 0.5235988;
      vec2 d = vec2(cos(a), sin(a) * u_aspect);
      vec3 s1 = SRC(uv + d * r1);
      vec3 s2 = SRC(uv + d * r2);
      b += max(s1 - 0.55, 0.0) * 1.2 + max(s2 - 0.55, 0.0);
    }
    b = b / 12.0 * u_glow * 2.0;
    c = 1.0 - (1.0 - c) * (1.0 - clamp(b, 0.0, 1.0));
  }
  if (u_leak > 0.0) {
    // Two soft blobs of warm light drifting slowly across the frame, screened on.
    vec2 p = vec2((uv0.x - 0.5) * u_aspect, uv0.y - 0.5);
    vec2 a1 = vec2(sin(u_time * 0.31 + 1.3) * 0.7 * u_aspect, cos(u_time * 0.23) * 0.45);
    vec2 a2 = vec2(cos(u_time * 0.19 + 2.1) * 0.8 * u_aspect, sin(u_time * 0.27 + 0.4) * 0.5);
    float g = smoothstep(0.85, 0.0, length(p - a1)) * 0.9 + smoothstep(0.65, 0.0, length(p - a2)) * 0.6;
    g *= 0.75 + 0.25 * sin(u_time * 0.9);
    c = 1.0 - (1.0 - c) * (1.0 - clamp(u_leakColor * g * u_leak, 0.0, 1.0));
  }
  if (u_vig > 0.0) {
    float r = length(uv0 - 0.5) * 1.414;
    c *= mix(1.0, smoothstep(1.15, 0.35, r), u_vig);
  }
  if (u_grain > 0.0) {
    vec2 cell = floor(uv0 * u_res / u_grainSize);
    float n = (ahash(cell) + ahash(cell + 19.7) - 1.0);
    float lum = dot(c, ALUMA);
    float w = 1.0 - abs(lum * 2.0 - 1.0) * 0.6;
    c += n * u_grain * 0.16 * w;
  }
  if (u_letterbox > 0.0 && (uv0.y < u_letterbox || uv0.y > 1.0 - u_letterbox)) c = vec3(0.0);
  c = clamp(c, 0.0, 1.0);
  return mix(SRC(uv0), c, u_mix);
}`;

export const ADJUST_UNIFORMS = ['u_texel', 'u_res', 'u_mix', 'u_grain', 'u_grainSize', 'u_glow', 'u_sharpen', 'u_denoise', 'u_vig', 'u_leak', 'u_letterbox', 'u_aspect', 'u_time', 'u_seed', 'u_shakeZoom', 'u_leakColor', 'u_shake', 'u_exposure', 'u_contrast', 'u_saturation', 'u_temp', 'u_tint', 'u_high', 'u_shadow'];

/** Set the adjustment uniforms (the source texture is bound by the caller). */
export function setAdjustUniforms(gl: WebGLRenderingContext | WebGL2RenderingContext, u: Record<string, WebGLUniformLocation | null>, v: AdjustValues, w: number, h: number) {
  gl.uniform2f(u.u_texel, 1 / Math.max(1, w), 1 / Math.max(1, h));
  gl.uniform2f(u.u_res, w, h);
  gl.uniform1f(u.u_mix, v.mix);
  gl.uniform1f(u.u_grain, v.grain);
  gl.uniform1f(u.u_grainSize, v.grainSize * Math.max(0.5, Math.min(2, h / 1080)));
  gl.uniform1f(u.u_glow, v.glow);
  gl.uniform1f(u.u_sharpen, v.sharpen);
  gl.uniform1f(u.u_denoise, v.denoise);
  gl.uniform1f(u.u_vig, v.vignette);
  gl.uniform1f(u.u_leak, v.leak);
  gl.uniform1f(u.u_letterbox, v.letterbox);
  gl.uniform1f(u.u_aspect, v.aspect);
  gl.uniform1f(u.u_time, v.time);
  gl.uniform1f(u.u_seed, v.seed);
  gl.uniform1f(u.u_shakeZoom, v.shakeZoom);
  gl.uniform3fv(u.u_leakColor, v.leakColor);
  gl.uniform3fv(u.u_shake, v.shake);
  gl.uniform1f(u.u_exposure, v.exposure);
  gl.uniform1f(u.u_contrast, v.contrast);
  gl.uniform1f(u.u_saturation, v.saturation);
  gl.uniform1f(u.u_temp, v.temp);
  gl.uniform1f(u.u_tint, v.tint);
  gl.uniform1f(u.u_high, v.high);
  gl.uniform1f(u.u_shadow, v.shadow);
}

/* ---------- The basic renderer's pass (WebGL 1 on its own canvas) ---------- */

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = (a_pos + 1.0) * 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;
const FRAG = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_src;
#define SRC(uv) texture2D(u_src, uv).rgb
${ADJUST_GLSL}
void main() {
  gl_FragColor = vec4(adjust(v_uv), 1.0);
}`;

/** Runs an adjustment layer over a finished 2D frame (the basic renderer). */
export class AdjustGl {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private tex: WebGLTexture | null = null;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.gl = this.canvas.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: false, antialias: false });
    const gl = this.gl;
    if (!gl) return;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn(gl.getProgramInfoLog(prog));
      this.gl = null;
      return;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
    for (const n of ['u_src', ...ADJUST_UNIFORMS]) this.u[n] = gl.getUniformLocation(prog, n);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }

  get ok() {
    return !!this.gl;
  }

  /** The frame with the effects applied (same size), or null without WebGL. */
  process(src: TexImageSource, w: number, h: number, v: AdjustValues): HTMLCanvasElement | null {
    const gl = this.gl;
    if (!gl) return null;
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    } catch {
      return null;
    }
    gl.uniform1i(this.u.u_src, 0);
    setAdjustUniforms(gl, this.u, v, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.canvas;
  }
}

const procs = new WeakMap<object, AdjustGl>();
/** One adjustment pass per renderer (keyed by its effects object), made on first use. */
export function adjustGlFor(owner: object): AdjustGl {
  let a = procs.get(owner);
  if (!a) procs.set(owner, (a = new AdjustGl()));
  return a;
}
