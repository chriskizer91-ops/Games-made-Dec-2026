/* Snowflake from scratch: the shared engine.
 *
 * Everything the nine scenes have in common lives here: a small WebGL2 helper
 * (SFS.gl), shared GLSL, the scene registry, the zoom compositor and the final
 * colour pass. Plain script, no build step, no libraries. The contract that a
 * scene has to keep is written down in docs/SCENES.md.
 */
(() => {
'use strict';

const SFS = window.SFS = { scenes: [], byId: Object.create(null), glsl: Object.create(null) };

/* ------------------------------------------------------------------ maths */

const M = SFS.math = {
  clamp: (x, a = 0, b = 1) => x < a ? a : x > b ? b : x,
  lerp: (a, b, t) => a + (b - a) * t,
  smooth: (a, b, x) => { const t = M.clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); },
  mod: (a, n) => ((a % n) + n) % n,
  /* A seeded generator, so that tests and saved snowflakes can be repeated. */
  rng(seed) {
    let a = seed >>> 0;
    const f = () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    f.range = (lo, hi) => lo + (hi - lo) * f();
    f.gauss = () => { let u = 0; while (u < 1e-9) u = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * f()); };
    return f;
  },
  /* Column-major 4x4 matrices, ready for uniformMatrix4fv. */
  perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), n = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * n, -1, 0, 0, 2 * far * near * n, 0]);
  },
  lookAt(eye, at, up) {
    const z = M.norm(M.sub(eye, at)), x = M.norm(M.cross(up, z)), y = M.cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -M.dot(x, eye), -M.dot(y, eye), -M.dot(z, eye), 1]);
  },
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  },
  invert(m) {
    const o = new Float32Array(16), a = m;
    const b00 = a[0] * a[5] - a[1] * a[4], b01 = a[0] * a[6] - a[2] * a[4], b02 = a[0] * a[7] - a[3] * a[4];
    const b03 = a[1] * a[6] - a[2] * a[5], b04 = a[1] * a[7] - a[3] * a[5], b05 = a[2] * a[7] - a[3] * a[6];
    const b06 = a[8] * a[13] - a[9] * a[12], b07 = a[8] * a[14] - a[10] * a[12], b08 = a[8] * a[15] - a[11] * a[12];
    const b09 = a[9] * a[14] - a[10] * a[13], b10 = a[9] * a[15] - a[11] * a[13], b11 = a[10] * a[15] - a[11] * a[14];
    const d = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
    o[0] = (a[5] * b11 - a[6] * b10 + a[7] * b09) * d; o[1] = (a[2] * b10 - a[1] * b11 - a[3] * b09) * d;
    o[2] = (a[13] * b05 - a[14] * b04 + a[15] * b03) * d; o[3] = (a[10] * b04 - a[9] * b05 - a[11] * b03) * d;
    o[4] = (a[6] * b08 - a[4] * b11 - a[7] * b07) * d; o[5] = (a[0] * b11 - a[2] * b08 + a[3] * b07) * d;
    o[6] = (a[14] * b02 - a[12] * b05 - a[15] * b01) * d; o[7] = (a[8] * b05 - a[10] * b02 + a[11] * b01) * d;
    o[8] = (a[4] * b10 - a[5] * b08 + a[7] * b06) * d; o[9] = (a[1] * b08 - a[0] * b10 - a[3] * b06) * d;
    o[10] = (a[12] * b04 - a[13] * b02 + a[15] * b00) * d; o[11] = (a[9] * b02 - a[8] * b04 - a[11] * b00) * d;
    o[12] = (a[5] * b07 - a[4] * b09 - a[6] * b06) * d; o[13] = (a[0] * b09 - a[1] * b07 + a[2] * b06) * d;
    o[14] = (a[13] * b01 - a[12] * b03 - a[14] * b00) * d; o[15] = (a[8] * b03 - a[9] * b01 + a[10] * b00) * d;
    return o;
  },
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  /* A camera on a sphere around the origin. Returns everything a mesh pass or
   * a raymarch pass needs. */
  orbit({ yaw = 0, pitch = 0, dist = 5, fov = 0.8, aspect = 1.6, at = [0, 0, 0], near, far }) {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const eye = [at[0] + dist * cp * Math.sin(yaw), at[1] + dist * sp, at[2] + dist * cp * Math.cos(yaw)];
    const up = [0, cp < 0 ? -1 : 1, 0];
    const V = M.lookAt(eye, at, up);
    const P = M.perspective(fov, aspect, near || dist * 0.01, far || dist * 100);
    const VP = M.mul(P, V);
    return {
      eye, at, V, P, VP, invVP: M.invert(VP), fov, aspect,
      right: [V[0], V[4], V[8]], up: [V[1], V[5], V[9]], fwd: [-V[2], -V[6], -V[10]],
      tanHalf: Math.tan(fov / 2),
    };
  },
  /* World point to normalised screen coordinates (x, y in -1..1, w > 0 in front). */
  project(VP, p) {
    const w = VP[3] * p[0] + VP[7] * p[1] + VP[11] * p[2] + VP[15];
    return { x: (VP[0] * p[0] + VP[4] * p[1] + VP[8] * p[2] + VP[12]) / w, y: (VP[1] * p[0] + VP[5] * p[1] + VP[9] * p[2] + VP[13]) / w, w };
  },
};

/* ------------------------------------------------------------ shared GLSL */

const GLSL = SFS.glsl;

GLSL.common = `
#define PI 3.14159265359
#define TAU 6.28318530718
// The two ingredients. These colours mean the same thing in every scene.
const vec3 HYDROGEN = vec3(1.00, 0.085, 0.165);
const vec3 OXYGEN   = vec3(0.015, 0.68, 0.66);
const vec3 NIGHT    = vec3(0.0030, 0.0048, 0.0105);
float sat(float x){ return clamp(x, 0.0, 1.0); }
vec3  sat(vec3 x){ return clamp(x, 0.0, 1.0); }
float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
mat2  rot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float remap(float x, float a, float b, float c, float d){ return c + (d - c) * clamp((x - a) / (b - a), 0.0, 1.0); }
`;

GLSL.hash = `
float hash11(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec2  hash21(float p){ vec3 p3 = fract(vec3(p) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
vec2  hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
vec3  hash31(float p){ vec3 p3 = fract(vec3(p) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xxy + p3.yzz) * p3.zyx); }
vec3  hash33(vec3 p3){ p3 = fract(p3 * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }
`;

/* Needs hash. Value noise, gradient-free, plus fbm in 2D and 3D (0..1). */
GLSL.noise = `
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), f.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), f.x), f.y); }
float noise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(mix(hash13(i), hash13(i+vec3(1,0,0)), f.x), mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)), f.x), mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec2 p, int oct){ float a = .5, s = 0., n = 0.; mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < oct; i++){ s += a*noise(p); n += a; a *= .5; p = m*p + 7.3; } return s/n; }
float fbm(vec3 p, int oct){ float a = .5, s = 0., n = 0.; mat3 m = mat3(0., 1.6, 1.2, -1.6, .72, -.96, -1.2, -.96, 1.28);
  for (int i = 0; i < oct; i++){ s += a*noise(p); n += a; a *= .5; p = m*p + 3.1; } return s/n; }
`;

/* Colour of a hot body at T kelvin, linear, normalised to a brightest channel of 1. */
GLSL.blackbody = `
vec3 blackbody(float T){
  T = clamp(T, 1000., 40000.) / 100.;
  vec3 c;
  c.r = T <= 66. ? 1. : clamp(1.2929 * pow(T - 60., -0.1332), 0., 1.);
  c.g = T <= 66. ? clamp(0.3901 * log(T) - 0.6318, 0., 1.) : clamp(1.1299 * pow(T - 60., -0.0755), 0., 1.);
  c.b = T >= 66. ? 1. : T <= 19. ? 0. : clamp(0.5432 * log(T - 10.) - 1.1963, 0., 1.);
  return c * c;
}
`;

/* A faint, stable field of background stars for a view direction. Needs hash.
 * Keep it dim: it is there to give the dark some depth. */
GLSL.stars = `
vec3 starfield(vec3 d, float density){
  vec3 col = vec3(0.);
  for (int l = 0; l < 2; l++){
    vec3 p = d * (90. + 110. * float(l)); vec3 i = floor(p), f = fract(p) - .5;
    vec3 h = hash33(i + float(l) * 17.);
    float on = step(1. - density * .05, h.x);
    float r = length(f - (h.yzx - .5) * .6);
    float m = exp(-r * r * 90.) * on * (.15 + .85 * pow(h.y, 6.));
    col += m * mix(vec3(1., .72, .5), vec3(.62, .78, 1.), h.z);
  }
  return col;
}
`;

const FS_HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler3D;\n';
const VS_HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler3D;\n';
const VS_QUAD = VS_HEAD + 'out vec2 uv; void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); uv = p; gl_Position = vec4(p * 2. - 1., 0., 1.); }';

/* ----------------------------------------------------------- WebGL helper */

function makeGL(gl) {
  const G = { gl };
  const cbf = gl.getExtension('EXT_color_buffer_float');
  const cbh = cbf || gl.getExtension('EXT_color_buffer_half_float');
  G.floatLinear = !!gl.getExtension('OES_texture_float_linear');
  G.floatBlend = !!gl.getExtension('EXT_float_blend');
  G.parallel = gl.getExtension('KHR_parallel_shader_compile');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  G.renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
  G.software = /swiftshader|llvmpipe|software|basic render/i.test(G.renderer);
  G.maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];

  const F = {
    rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE], r8: [gl.R8, gl.RED, gl.UNSIGNED_BYTE], rg8: [gl.RG8, gl.RG, gl.UNSIGNED_BYTE],
    srgb8: [gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE],
    rgba16f: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT], rg16f: [gl.RG16F, gl.RG, gl.HALF_FLOAT], r16f: [gl.R16F, gl.RED, gl.HALF_FLOAT],
    rgba32f: [gl.RGBA32F, gl.RGBA, gl.FLOAT], rg32f: [gl.RG32F, gl.RG, gl.FLOAT], r32f: [gl.R32F, gl.RED, gl.FLOAT],
  };

  /* A few phones cannot draw into every float format. Fall back to one that
   * they can, always four channels wide so that shaders read the same. */
  const renderable = {};
  G.canRender = fmt => {
    if (fmt in renderable) return renderable[fmt];
    const f = F[fmt], t = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, f[0], 4, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteTexture(t);
    return renderable[fmt] = ok;
  };
  const pick = fmt => {
    if (G.canRender(fmt)) return fmt;
    if (/32f$/.test(fmt) && G.canRender('rgba32f')) return 'rgba32f';
    if (/f$/.test(fmt) && G.canRender('rgba16f')) return 'rgba16f';
    return 'rgba8';
  };

  const wrapOf = w => w === 'repeat' ? gl.REPEAT : w === 'mirror' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;

  /* A texture. data: typed array, image, canvas or null. wrap may be 'clamp',
   * 'repeat', 'mirror' or a [s, t] pair. */
  G.texture = (w, h, { fmt = 'rgba8', filter = 'linear', wrap = 'clamp', data = null, mips = false, flipY = false } = {}) => {
    const f = F[fmt], t = gl.createTexture();
    if (/32f$/.test(fmt) && !G.floatLinear) filter = 'nearest';
    gl.bindTexture(gl.TEXTURE_2D, t);
    const isImg = data && !ArrayBuffer.isView(data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, !!flipY);
    if (isImg) gl.texImage2D(gl.TEXTURE_2D, 0, f[0], f[1], f[2], data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, f[0], w, h, 0, f[1], (/16f$/.test(fmt) && data instanceof Float32Array) ? gl.FLOAT : f[2], data);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    const lin = filter === 'linear' ? gl.LINEAR : gl.NEAREST, [ws, wt] = Array.isArray(wrap) ? wrap : [wrap, wrap];
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : lin);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, lin);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapOf(ws));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapOf(wt));
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    return { tex: t, w, h, fmt, target: gl.TEXTURE_2D, update(d) { gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, f[1], (/16f$/.test(fmt) && d instanceof Float32Array) ? gl.FLOAT : f[2], d); } };
  };

  G.texture3D = (w, h, d, { fmt = 'r8', filter = 'linear', wrap = 'clamp', data = null } = {}) => {
    const f = F[fmt], t = gl.createTexture();
    if (/32f$/.test(fmt) && !G.floatLinear) filter = 'nearest';
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, f[0], w, h, d, 0, f[1], (/16f$/.test(fmt) && data instanceof Float32Array) ? gl.FLOAT : f[2], data);
    const lin = filter === 'linear' ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, lin); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, lin);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, wrapOf(wrap));
    return { tex: t, w, h, d, fmt, target: gl.TEXTURE_3D, update(x) { gl.bindTexture(gl.TEXTURE_3D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, w, h, d, f[1], (/16f$/.test(fmt) && x instanceof Float32Array) ? gl.FLOAT : f[2], x); } };
  };

  /* Something to draw into. count > 1 gives several colour textures at once
   * (.texs[i]); depth: true adds a depth buffer. */
  G.target = (w, h, { fmt = 'rgba16f', filter = 'linear', wrap = 'clamp', depth = false, count = 1, data = null } = {}) => {
    fmt = pick(fmt);
    w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    // The stand-in may have more channels than the data was made for: spread it out.
    const wide = d => { const c = d.length / (w * h); if (!/^rgba/.test(fmt) || c >= 4) return d; const o = new Float32Array(w * h * 4); for (let i = 0; i < d.length; i++) o[Math.floor(i / c) * 4 + i % c] = d[i]; return o; };
    if (data) data = count > 1 ? data.map(wide) : wide(data);
    const texs = [], fb = gl.createFramebuffer();
    for (let i = 0; i < count; i++) texs.push(G.texture(w, h, { fmt, filter, wrap, data: count > 1 && data ? data[i] : data }));
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    texs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.tex, 0));
    if (count > 1) gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    let rb = null;
    if (depth) {
      rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    if (!data) { gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | (depth ? gl.DEPTH_BUFFER_BIT : 0)); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, texs, tex: texs[0].tex, target: gl.TEXTURE_2D, w, h, fmt, depth, dispose() { texs.forEach(t => gl.deleteTexture(t.tex)); gl.deleteFramebuffer(fb); if (rb) gl.deleteRenderbuffer(rb); } };
  };

  /* Two targets for a simulation: read from .read, draw into .write, .swap(). */
  G.pair = (w, h, o) => {
    const p = { read: G.target(w, h, o), write: G.target(w, h, o), w, h, swap() { const t = p.read; p.read = p.write; p.write = t; }, dispose() { p.read.dispose(); p.write.dispose(); } };
    return p;
  };

  const numbered = s => s.split('\n').map((l, i) => String(i + 1).padStart(4) + '  ' + l).join('\n');
  let current = null;

  /* Compile a program. Uniforms are set by name with P.set({uFoo: 1, uTex: target}):
   * textures, targets and pairs' .read all work as sampler values. */
  G.program = (name, vs, fs, { feedback = null } = {}) => {
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const v = mk(gl.VERTEX_SHADER, vs), f = mk(gl.FRAGMENT_SHADER, fs), p = gl.createProgram();
    gl.attachShader(p, v); gl.attachShader(p, f);
    if (feedback) gl.transformFeedbackVaryings(p, feedback, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);
    const P = { name, prog: p, u: null, attr: n => gl.getAttribLocation(P.ready().prog, n) };
    P.done = () => !G.parallel || gl.getProgramParameter(p, G.parallel.COMPLETION_STATUS_KHR);
    P.ready = () => {
      if (P.u) return P;
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
        const lv = gl.getShaderInfoLog(v), lf = gl.getShaderInfoLog(f), lp = gl.getProgramInfoLog(p);
        console.error(`[shader ${name}] ${lv || ''}\n${lf || ''}\n${lp || ''}\n` + numbered(lv ? vs : fs));
        throw new Error('Shader failed: ' + name + ' ' + (lv || lf || lp));
      }
      P.u = Object.create(null);
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
      let unit = 0;
      for (let i = 0; i < n; i++) {
        const a = gl.getActiveUniform(p, i), nm = a.name.replace(/\[0\]$/, ''), e = { type: a.type, size: a.size, loc: gl.getUniformLocation(p, a.name) };
        if (a.type === gl.SAMPLER_2D || a.type === gl.SAMPLER_3D || a.type === gl.SAMPLER_CUBE || a.type === gl.UNSIGNED_INT_SAMPLER_2D || a.type === gl.INT_SAMPLER_2D) { e.unit = unit; unit += a.size; }
        P.u[nm] = e;
      }
      gl.deleteShader(v); gl.deleteShader(f);
      return P;
    };
    P.use = () => { P.ready(); if (current !== p) { gl.useProgram(p); current = p; } return P; };
    P.set = vals => {
      P.use();
      for (const k in vals) {
        const e = P.u[k]; if (!e) continue;
        const x = vals[k], l = e.loc;
        switch (e.type) {
          case gl.FLOAT: e.size > 1 ? gl.uniform1fv(l, x) : gl.uniform1f(l, x); break;
          case gl.FLOAT_VEC2: gl.uniform2fv(l, x); break;
          case gl.FLOAT_VEC3: gl.uniform3fv(l, x); break;
          case gl.FLOAT_VEC4: gl.uniform4fv(l, x); break;
          case gl.INT: case gl.BOOL: e.size > 1 ? gl.uniform1iv(l, x) : gl.uniform1i(l, x); break;
          case gl.INT_VEC2: gl.uniform2iv(l, x); break;
          case gl.INT_VEC3: gl.uniform3iv(l, x); break;
          case gl.UNSIGNED_INT: gl.uniform1ui(l, x); break;
          case gl.FLOAT_MAT2: gl.uniformMatrix2fv(l, false, x); break;
          case gl.FLOAT_MAT3: gl.uniformMatrix3fv(l, false, x); break;
          case gl.FLOAT_MAT4: gl.uniformMatrix4fv(l, false, x); break;
          default: { // samplers
            const list = Array.isArray(x) ? x : [x];
            gl.uniform1iv(l, list.map((_, i) => e.unit + i));
            list.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + e.unit + i); gl.bindTexture(t.target || gl.TEXTURE_2D, t.tex || t); });
          }
        }
      }
      return P;
    };
    return P;
  };

  /* A fullscreen pass. You write the body with 'in vec2 uv' (0..1) and an
   * output 'out vec4 o' already declared. chunks: names from SFS.glsl. */
  G.screen = (name, body, { chunks = ['common'], outputs = 1 } = {}) => {
    let outs = 'layout(location=0) out vec4 o;\n';
    for (let i = 1; i < outputs; i++) outs += `layout(location=${i}) out vec4 o${i};\n`;
    return G.program(name, VS_QUAD, FS_HEAD + 'in vec2 uv;\n' + outs + chunks.map(c => GLSL[c]).join('') + body);
  };

  /* A program with your own vertex shader. Same chunks for both stages. */
  G.shader = (name, vs, fs, { chunks = ['common'], outputs = 1, feedback = null } = {}) => {
    const inc = chunks.map(c => GLSL[c]).join('');
    let outs = 'layout(location=0) out vec4 o;\n';
    for (let i = 1; i < outputs; i++) outs += `layout(location=${i}) out vec4 o${i};\n`;
    return G.program(name, VS_HEAD + inc + vs, FS_HEAD + outs + inc + fs, { feedback });
  };

  const emptyVAO = gl.createVertexArray();

  /* Point drawing at a target (or null for the canvas) and size the viewport. */
  G.bind = t => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null);
    gl.viewport(0, 0, t ? t.w : gl.drawingBufferWidth, t ? t.h : gl.drawingBufferHeight);
  };
  G.clear = (t, r = 0, g = 0, b = 0, a = 0) => { G.bind(t); gl.depthMask(true); gl.clearColor(r, g, b, a); gl.clear(gl.COLOR_BUFFER_BIT | (t && t.depth ? gl.DEPTH_BUFFER_BIT : 0)); };

  /* blend: 'none' | 'add' | 'alpha' | 'premul' | 'max' ; depth: false | 'test' | 'write' */
  G.state = ({ blend = 'none', depth = false, cull = false } = {}) => {
    if (blend === 'none') gl.disable(gl.BLEND);
    else {
      gl.enable(gl.BLEND);
      gl.blendEquation(blend === 'max' ? gl.MAX : gl.FUNC_ADD);
      if (blend === 'alpha') gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      else if (blend === 'premul') gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      else gl.blendFunc(gl.ONE, gl.ONE);
    }
    if (depth) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(depth === 'write'); } else { gl.disable(gl.DEPTH_TEST); gl.depthMask(false); }
    if (cull) { gl.enable(gl.CULL_FACE); gl.cullFace(cull === 'front' ? gl.FRONT : gl.BACK); } else gl.disable(gl.CULL_FACE);
  };

  /* Run a fullscreen program into a target. */
  G.pass = (P, target, uniforms, state) => {
    G.bind(target); G.state(state);
    P.set(uniforms || {});
    gl.bindVertexArray(emptyVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  /* Draw n points or instances with no vertex buffers at all: the vertex
   * shader works from gl_VertexID / gl_InstanceID (say, texelFetch). */
  G.drawIds = (P, target, uniforms, { mode = 'points', count, instances = 0, state = {} }) => {
    G.bind(target); G.state(state);
    P.set(uniforms || {});
    gl.bindVertexArray(emptyVAO);
    const m = { points: gl.POINTS, lines: gl.LINES, linestrip: gl.LINE_STRIP, triangles: gl.TRIANGLES, strip: gl.TRIANGLE_STRIP }[mode];
    if (instances) gl.drawArraysInstanced(m, 0, count, instances); else gl.drawArrays(m, 0, count);
  };

  /* A vertex buffer set. attribs: { aPos: {data, size, divisor, dynamic} }.
   * Attribute locations follow the order given: write layout(location=N). */
  G.mesh = ({ attribs, index = null, mode = 'triangles', count = null }) => {
    const vao = gl.createVertexArray(), bufs = {};
    gl.bindVertexArray(vao);
    let loc = 0, n = 0;
    for (const k in attribs) {
      const a = attribs[k], b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, a.data, a.dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      const isByte = a.data instanceof Uint8Array;
      gl.vertexAttribPointer(loc, a.size, isByte ? gl.UNSIGNED_BYTE : gl.FLOAT, isByte, 0, 0);
      if (a.divisor) gl.vertexAttribDivisor(loc, a.divisor); else n = Math.max(n, a.data.length / a.size);
      bufs[k] = b; loc++;
    }
    let it = 0;
    if (index) {
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      it = index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT; n = index.length;
    }
    gl.bindVertexArray(null);
    const m = { points: gl.POINTS, lines: gl.LINES, linestrip: gl.LINE_STRIP, triangles: gl.TRIANGLES, strip: gl.TRIANGLE_STRIP }[mode];
    return {
      vao, bufs, count: count || n,
      update(k, data) { gl.bindBuffer(gl.ARRAY_BUFFER, bufs[k]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); },
      draw(P, target, uniforms, { instances = 0, state = {}, count: c } = {}) {
        G.bind(target); G.state(state); P.set(uniforms || {});
        gl.bindVertexArray(vao);
        const k = c === undefined ? (count || n) : c;
        if (index) { if (instances) gl.drawElementsInstanced(m, k, it, 0, instances); else gl.drawElements(m, k, it, 0); }
        else if (instances) gl.drawArraysInstanced(m, 0, k, instances); else gl.drawArrays(m, 0, k);
        gl.bindVertexArray(null);
      },
    };
  };

  /* Read a target back as floats. Slow: never call it every frame. */
  G.read = (t, x = 0, y = 0, w = t.w, h = t.h) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    const byte = t.fmt === 'rgba8', buf = byte ? new Uint8Array(w * h * 4) : new Float32Array(w * h * 4);
    gl.readPixels(x, y, w, h, gl.RGBA, byte ? gl.UNSIGNED_BYTE : gl.FLOAT, buf);
    return buf;
  };

  return G;
}

/* Run a self-contained function in a Web Worker. fn gets the worker's global
 * scope and must not use anything from outside itself. Returns the Worker, or
 * null where workers are not allowed. */
SFS.worker = fn => {
  try { return new Worker(URL.createObjectURL(new Blob([`(${fn})(self)`], { type: 'text/javascript' }))); } catch (e) { return null; }
};

/* Long set-up work should pause now and then so that the page stays alive:
 * await SFS.breathe() lets a frame through. */
SFS.breathe = () => new Promise(r => setTimeout(r, 0));

/* --------------------------------------------------------- scene registry */

/* Add a scene. See docs/SCENES.md for every field. */
SFS.scene = def => {
  def.span = def.span || 30;
  def.state = 'cold'; // cold -> warming -> ready | failed
  def.age = 0;
  def.orbit = Object.assign({ yaw: 0, pitch: 0.35, minPitch: -1.45, maxPitch: 1.45, drift: 0.03, vy: 0, vp: 0 }, def.orbit);
  def.home = { yaw: def.orbit.yaw, pitch: def.orbit.pitch };
  SFS.scenes.push(def);
  SFS.scenes.sort((a, b) => a.order - b.order);
  SFS.byId[def.id] = def;
  return def;
};

/* ----------------------------------------------------------------- engine */

const E = SFS.engine = {
  G: null, gl: null, canvas: null, w: 0, h: 0, q: 2, scale: 1, calm: false, dead: false,
};

let P = null; // shared programs
let layerA = null, layerB = null, mixT = null, chain = [];

E.init = (canvas, { preserve = false } = {}) => {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: preserve });
  if (!gl) return false;
  const G = makeGL(gl);
  if (!G.canRender('rgba16f')) return false;
  Object.assign(E, { G, gl, canvas });
  SFS.gl = G;
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); E.dead = true; if (E.onLost) E.onLost(); });
  if (G.software) E.q = 0;

  P = {
    /* One scene grows out of the middle of the other. */
    mix: G.screen('mix', `
      uniform sampler2D uA, uB; uniform float uT, uAspect, uExpA, uExpB;
      void main(){
        vec2 p = (uv - .5) * vec2(uAspect, 1.) * 2.;
        float r = length(p) / length(vec2(uAspect, 1.));
        float m = smoothstep(0., 1., clamp(uT * 1.4 - r * .4, 0., 1.));
        vec3 a = texture(uA, uv).rgb * uExpA, b = texture(uB, uv).rgb * uExpB;
        // Keep the handover bright: light adds up while both are on screen.
        float k = 4. * m * (1. - m);
        // Bright things go sooner, or the new scene would open like a hole in them.
        vec3 c = a * pow(1. - m, 1. + 2.5 * sat(lum(a) * .8)) + b * m;
        c += k * .35 * max(a * (1. - m), b * m);
        o = vec4(max(c, 0.), 1.);
      }`),
    down: G.screen('down', `
      uniform sampler2D uT; uniform vec2 uPx; uniform float uFirst;
      vec3 s(vec2 d){ vec3 c = min(texture(uT, uv + d * uPx).rgb, vec3(60.)); return uFirst > .5 ? c / (1. + max(c.r, max(c.g, c.b)) * .08) : c; }
      void main(){
        vec3 c = s(vec2(0)) * .125;
        c += (s(vec2(-1,-1)) + s(vec2(1,-1)) + s(vec2(-1,1)) + s(vec2(1,1))) * .125;
        c += (s(vec2(-2,0)) + s(vec2(2,0)) + s(vec2(0,-2)) + s(vec2(0,2))) * .0625;
        c += (s(vec2(-2,-2)) + s(vec2(2,-2)) + s(vec2(-2,2)) + s(vec2(2,2))) * .03125;
        o = vec4(c, 1.);
      }`),
    up: G.screen('up', `
      uniform sampler2D uT, uBase; uniform vec2 uPx; uniform float uK;
      void main(){
        vec3 c = texture(uT, uv).rgb * 4.;
        c += (texture(uT, uv + uPx * vec2(1,0)).rgb + texture(uT, uv + uPx * vec2(-1,0)).rgb + texture(uT, uv + uPx * vec2(0,1)).rgb + texture(uT, uv + uPx * vec2(0,-1)).rgb) * 2.;
        c += texture(uT, uv + uPx * vec2(1,1)).rgb + texture(uT, uv + uPx * vec2(-1,1)).rgb + texture(uT, uv + uPx * vec2(1,-1)).rgb + texture(uT, uv + uPx * vec2(-1,-1)).rgb;
        o = vec4(mix(texture(uBase, uv).rgb, c / 16., uK), 1.);
      }`),
    final: G.screen('final', `
      uniform sampler2D uT, uBloom; uniform float uAmt, uTime, uAspect, uFade, uVig; uniform vec2 uRes;
      void main(){
        vec2 p = (uv - .5) * vec2(uAspect, 1.);
        vec3 c = texture(uT, uv).rgb;
        vec3 b = texture(uBloom, uv).rgb;
        c = mix(c, b, uAmt) + b * uAmt * .6;
        c *= mix(1., 1. - .55 * smoothstep(.35, 1.15, length(p)), uVig) * uFade;
        // Filmic roll-off. Very bright colours drift to white the way they do on film.
        float l = lum(c);
        c = mix(c, vec3(l), .28 * smoothstep(1.2, 9., l));
        c = 1. - exp(-c * 1.12);
        c = mix(vec3(lum(c)), c, 1.06);
        c = max(c, 0.);
        c = mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
        // Fine grain hides the steps in the very dark gradients.
        vec2 g = gl_FragCoord.xy + fract(uTime) * vec2(61.7, 113.3);
        float n = hash12(g) + hash12(g + 41.3) - 1.;
        c += n * (1.6 / 255.) ;
        o = vec4(c, 1.);
      }`, { chunks: ['common', 'hash'] }),
  };
  return true;
};

E.resize = (w, h) => {
  w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h));
  if (w === E.w && h === E.h) return;
  E.w = w; E.h = h; E.canvas.width = w; E.canvas.height = h;
  const G = E.G;
  [layerA, layerB, mixT, ...chain.flatMap(c => [c.d, c.u])].forEach(t => t && t.dispose());
  layerA = G.target(w, h, { depth: true }); layerB = G.target(w, h, { depth: true }); mixT = G.target(w, h);
  chain = [];
  let cw = w, ch = h;
  for (let i = 0; i < 7; i++) {
    cw = Math.max(2, cw >> 1); ch = Math.max(2, ch >> 1);
    chain.push({ d: G.target(cw, ch), u: G.target(cw, ch) });
    if (Math.min(cw, ch) < 8) break;
  }
};

/* Get a scene ready. init may return a promise. Safe to call many times. */
E.warm = async s => {
  if (s.warming) return s.warming;
  s.state = 'warming';
  s.warming = (async () => {
    try { await s.init(E.G, E); s.state = 'ready'; }
    catch (e) { s.state = 'failed'; s.error = e; console.error(`[scene ${s.id}]`, e); }
    return s;
  })();
  return s.warming;
};

/* Which scenes are on screen at zoom position Z (scene i sits at Z = i, and
 * the far end joins back to the start). */
const LO = 0.32, HI = 0.68;
E.at = Z => {
  const n = SFS.scenes.length, i = Math.floor(Z), f = Z - i;
  const a = SFS.scenes[M.mod(i, n)], b = SFS.scenes[M.mod(i + 1, n)];
  if (f <= LO) return { a, za: f, b: null, zb: 0, t: 0 };
  if (f >= HI) return { a: b, za: f - 1, b: null, zb: 0, t: 0 };
  return { a, za: f, b, zb: f - 1, t: (f - LO) / (HI - LO) };
};

const viewFor = (s, z, target) => ({
  z, zoom: Math.pow(s.span, z), w: target.w, h: target.h, aspect: target.w / target.h, target,
  time: s.age, yaw: s.orbit.yaw, pitch: s.orbit.pitch, q: E.q, calm: E.calm, px: E.h / 900,
});

/* The orbit that a drag turns: gentle drift, and a flick keeps going a while. */
E.turn = (s, dt) => {
  const o = s.orbit;
  if (!o.held) {
    o.yaw += o.vy * dt + (E.calm ? 0 : o.drift * dt);
    o.pitch += o.vp * dt;
    const k = Math.exp(-dt * 2.6); o.vy *= k; o.vp *= k;
  }
  o.pitch = M.clamp(o.pitch, o.minPitch, o.maxPitch);
};

/* Advance and draw one frame at zoom position Z. */
E.frame = (dt, Z, { fade = 1, time = 0, still = false, solo = null } = {}) => {
  if (E.dead) return null;
  const G = E.G, on = solo ? { a: solo.s, za: solo.z, b: null, zb: 0, t: 0 } : E.at(Z), list = [[on.a, on.za, layerA]];
  if (on.b) list.push([on.b, on.zb, layerB]);
  let shown = 0;
  for (const it of list) {
    const [s, z, target] = it;
    if (s.state !== 'ready') { if (s.state === 'cold') E.warm(s); G.clear(target, 0.003, 0.0048, 0.0105, 1); continue; }
    if (!s.live) { s.live = true; if (s.enter) s.enter(); }
    if (!still) { s.age += dt; E.turn(s, dt); s.step(dt, { time: s.age, z, q: E.q, calm: E.calm }); }
    G.clear(target, 0, 0, 0, 1);
    s.render(viewFor(s, z, target));
    shown++;
  }
  for (const s of SFS.scenes) if (s.live && s !== on.a && s !== on.b) { s.live = false; if (s.leave) s.leave(); }

  const ea = on.a.exposure || 1, eb = on.b ? on.b.exposure || 1 : 1;
  const bl = M.lerp(on.a.bloom ?? 0.1, on.b ? on.b.bloom ?? 0.1 : 0, on.b ? on.t : 0);
  const vg = M.lerp(on.a.vignette ?? 1, on.b ? on.b.vignette ?? 1 : 0, on.b ? on.t : 0);
  G.pass(P.mix, mixT, { uA: layerA, uB: on.b ? layerB : layerA, uT: on.b ? on.t : 0, uAspect: E.w / E.h, uExpA: ea, uExpB: eb });

  let src = mixT;
  chain.forEach((c, i) => { G.pass(P.down, c.d, { uT: src, uPx: [1 / src.w, 1 / src.h], uFirst: i ? 0 : 1 }); src = c.d; });
  let up = chain[chain.length - 1].d;
  for (let i = chain.length - 2; i >= 0; i--) { G.pass(P.up, chain[i].u, { uT: up, uBase: chain[i].d, uPx: [1 / up.w, 1 / up.h], uK: 0.62 }); up = chain[i].u; }
  G.pass(P.final, null, { uT: mixT, uBloom: up, uAmt: bl, uTime: time, uAspect: E.w / E.h, uFade: fade, uVig: vg, uRes: [E.w, E.h] });
  on.shown = shown;
  return on;
};

/* --------------------------------------------------- sound from the scenes */

/* Scenes call SFS.sound(name, {v, x, pitch}). audio.js fills this in; until
 * then, or with sound off, it does nothing. */
SFS.sound = () => {};

/* ------------------------------------------------------ headless test rig */

/* tools/shot.mjs calls this: run one scene (or the composite) at a fixed time
 * step and hand back a PNG. */
SFS.test = async ({ scene, z = 0, Z = null, seconds = 4, dt = 1 / 30, w = 960, h = 600, q = 1, acts = [], yaw = null, pitch = null, settle = true }) => {
  if (!E.G) { if (!E.init(document.getElementById('c') || document.body.appendChild(document.createElement('canvas')), { preserve: true })) throw new Error('no WebGL2'); }
  E.q = q; E.resize(w, h);
  const s = scene ? SFS.byId[scene] : null;
  if (scene && !s) throw new Error('no such scene: ' + scene + '. Have: ' + SFS.scenes.map(x => x.id));
  const warm = async x => { const t0 = performance.now(); await E.warm(x); if (x.state === 'failed') throw x.error; return Math.round(performance.now() - t0); };
  const initMs = {};
  if (s) initMs[s.id] = await warm(s); else { const on = E.at(Z); initMs[on.a.id] = await warm(on.a); if (on.b) initMs[on.b.id] = await warm(on.b); }
  const zz = s ? 0 : Z;
  if (s) { if (yaw !== null) s.orbit.yaw = yaw; if (pitch !== null) s.orbit.pitch = pitch; }
  const steps = Math.round(seconds / dt); let stepMs = 0;
  const list = s ? [s] : [E.at(zz).a, E.at(zz).b].filter(Boolean);
  for (let i = 0; i < steps; i++) {
    const t = i * dt;
    for (const a of acts) if (!a.done && t >= a.at) {
      a.done = true;
      if (a.control) { const c = (s.controls || []).find(c => c.id === a.control); if (!c) throw new Error('no control ' + a.control); c.on(a.value); if (c.type !== 'button') c.value = a.value; }
      else if (s.pointer) s.pointer({ type: a.type || 'tap', x: a.x || 0, y: a.y || 0, ax: (a.x || 0) * w / h, dx: a.dx || 0, dy: a.dy || 0, aspect: w / h });
    }
    const t0 = performance.now();
    for (const x of list) { if (!x.live) { x.live = true; if (x.enter) x.enter(); } x.age += dt; E.turn(x, yaw !== null ? 0 : dt); x.step(dt, { time: x.age, z, q, calm: false }); if (settle && x.settle) await x.settle(); }
    stepMs += performance.now() - t0;
  }
  if (s && yaw !== null) s.orbit.yaw = yaw;
  const t1 = performance.now();
  const on = E.frame(dt, zz, { still: true, time: 0.37, solo: s ? { s, z } : null });
  E.G.gl.finish();
  const err = E.G.gl.getError();
  const png = E.canvas.toDataURL('image/png');
  return { png, initMs, stepMs: steps ? +(stepMs / steps).toFixed(2) : 0, renderMs: Math.round(performance.now() - t1), glError: err, readout: s && s.readout ? s.readout() : '', labels: on && s && s.labels ? s.labels(viewFor(s, z, { w, h })) : [] };
};

})();
