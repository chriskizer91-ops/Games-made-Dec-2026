/* One hydrogen atom.
 *
 * What is computed. The electron is a wave built from exact solutions of the
 * Schroedinger equation for hydrogen: a sum of all 30 states with n = 1 to 4,
 * each with its own complex coefficient. None of the shapes is drawn by hand.
 *  - Every coefficient turns at the rate of its true energy, -13.6 eV / n^2.
 *    That is why a mix of two levels swings or goes round. The clock runs about
 *    10^15 times slow, and it is geared so that whichever swing is under way
 *    takes a couple of seconds; at any one moment all states share one clock.
 *  - Light drives it from state to state by the two-level (Rabi) equations. The
 *    state it goes to is found by applying the dipole operator, along the
 *    light's polarisation, to the state it is in. The selection rule (l changes
 *    by one) and the direction of the lobes both come out of that.
 *  - Giving out light follows the semi-classical theory of Jaynes: the swinging
 *    charge radiates, and its own light brings it down. The rings that spread
 *    out are the field of the live dipole moment <psi| r |psi>, as strong as it
 *    was when they left. Unless the show or the slider asks for a certain
 *    level, the one it falls to is drawn with the true odds.
 *  - The sparks are positions drawn at random from |psi|^2 by rejection
 *    sampling: where the electron would be found, measured on many atoms alike.
 *  - The foam further in is a vacuum: a flat sheet of a free, massless field
 *    whose every wave has its zero-point strength (variance 1 / 2w) and turns
 *    at its own rate w. It is summed with a Fourier transform.
 *
 * What is simplified. Spin and all finer splitting are left out, and so is the
 * oxygen the atom is bound to, apart from a glow. Real atoms give out light at
 * a random moment; here the show decides when. Light is shown as fine ripples
 * far closer together than the real wavelength, which is a thousand times the
 * size of the atom, and its colour is a hint: most of it is not visible. The
 * membranes in the cloud join places of equal density; pale means that the wave
 * is at its crest there. The lamp that seems to shine on them is for looks. The
 * camera backs off as the atom grows, by less than the real growth. The core is
 * drawn as a point of light, though to scale it could not be seen at all. The
 * foam is the same small sheet laid over itself at several sizes; how it takes
 * over from the cloud is a picture and not a calculation.
 */
(() => {
'use strict';
const { clamp, lerp, smooth, mod, rng, orbit, cross, norm, dot, add, scale } = SFS.math;

/* ------------------------------------------------------- the hydrogen atom */

/* Lengths are in Bohr radii (0.529 angstroms), energies in electronvolts. */
const RYDBERG = 13.5983, BOHR = 0.529177, HC = 1239.842;
const ANGLES = 16;                            // real spherical harmonics up to l = 3

/* The ten shells. `frame` is half the height of the picture that suits each. */
const SHELLS = [
  { n: 1, l: 0, frame: 5.4, R: r => 2 * Math.exp(-r) },
  { n: 2, l: 0, frame: 14, R: r => 0.70710678 * (1 - r / 2) * Math.exp(-r / 2) },
  { n: 2, l: 1, frame: 13, R: r => 0.20412415 * r * Math.exp(-r / 2) },
  { n: 3, l: 0, frame: 28, R: r => 0.38490018 * (1 - 2 * r / 3 + 2 * r * r / 27) * Math.exp(-r / 3) },
  { n: 3, l: 1, frame: 27, R: r => 0.12096246 * r * (1 - r / 6) * Math.exp(-r / 3) },
  { n: 3, l: 2, frame: 24, R: r => 0.00901600 * r * r * Math.exp(-r / 3) },
  { n: 4, l: 0, frame: 47, R: r => 0.25 * (1 - 0.75 * r + r * r / 8 - r * r * r / 192) * Math.exp(-r / 4) },
  { n: 4, l: 1, frame: 46, R: r => 0.08068715 * r * (1 - r / 4 + r * r / 80) * Math.exp(-r / 4) },
  { n: 4, l: 2, frame: 43, R: r => 0.00698771 * r * r * (1 - r / 12) * Math.exp(-r / 4) },
  { n: 4, l: 3, frame: 38, R: r => 0.00022009 * r * r * r * Math.exp(-r / 4) },
];
let STATES = 0;
SHELLS.forEach((s, i) => { s.i = i; s.at = STATES; s.size = 2 * s.l + 1; s.E = -RYDBERG / (s.n * s.n); s.name = s.n + 'spdf'[s.l]; STATES += s.size; });
const shellNamed = name => SHELLS.find(s => s.name === name);
const linked = (a, b) => Math.abs(a.l - b.l) === 1 && a.n !== b.n;   // the selection rule

/* Real spherical harmonics for a unit vector, l = 0 to 3 one after another. */
const harmonics = (x, y, z, out) => {
  out[0] = 0.28209479;
  out[1] = 0.48860251 * x; out[2] = 0.48860251 * y; out[3] = 0.48860251 * z;
  out[4] = 1.09254843 * x * y; out[5] = 1.09254843 * y * z; out[6] = 0.31539157 * (3 * z * z - 1); out[7] = 1.09254843 * x * z; out[8] = 0.54627422 * (x * x - y * y);
  out[9] = 0.59004359 * y * (3 * x * x - y * y); out[10] = 2.89061144 * x * y * z; out[11] = 0.45704579 * y * (5 * z * z - 1); out[12] = 0.37317633 * z * (5 * z * z - 3);
  out[13] = 0.45704579 * x * (5 * z * z - 1); out[14] = 1.44530572 * z * (x * x - y * y); out[15] = 0.59004359 * x * (x * x - 3 * y * y);
  return out;
};
/* The same f shapes as cubics, in the order the shader wants its terms:
 * xxx yyy zzz, xxy yyz zzx, xxz yyx zzy, xyz. */
const CUBICS = [[0.59004359, { 3: 3, 1: -1 }], [2.89061144, { 9: 1 }], [0.45704579, { 8: 4, 3: -1, 1: -1 }], [0.37317633, { 2: 2, 6: -3, 4: -3 }], [0.45704579, { 5: 4, 0: -1, 7: -1 }], [1.44530572, { 6: 1, 4: -1 }], [0.59004359, { 0: 1, 7: -3 }]];

/* Dipole matrix elements: the angular part by Gauss quadrature on the sphere,
 * which is exact for these shapes, and the radial part by a fine sum. */
const TURN = new Float64Array(ANGLES * ANGLES * 3), REACH = SHELLS.map(() => new Float64Array(SHELLS.length));
{
  const nodes = [[0.1834346425, 0.3626837834], [0.5255324099, 0.3137066459], [0.7966664774, 0.2223810345], [0.9602898565, 0.1012285363]], Y = new Float64Array(ANGLES);
  for (const [node, weight] of nodes) for (const z of [node, -node]) for (let k = 0; k < 16; k++) {
    const s = Math.sqrt(1 - z * z), v = [s * Math.cos(k * Math.PI / 8), s * Math.sin(k * Math.PI / 8), z];
    harmonics(v[0], v[1], v[2], Y);
    for (let a = 0; a < ANGLES; a++) for (let b = 0; b < ANGLES; b++) for (let j = 0; j < 3; j++) TURN[(a * ANGLES + b) * 3 + j] += Y[a] * Y[b] * v[j] * weight * Math.PI / 8;
  }
  for (const a of SHELLS) for (const b of SHELLS) if (linked(a, b) && a.i < b.i) {
    let sum = 0;
    for (let r = 0.05; r < 110; r += 0.1) sum += a.R(r) * b.R(r) * r * r * r * 0.1;
    REACH[a.i][b.i] = REACH[b.i][a.i] = sum;
  }
}

/* Apply light with complex polarisation e = [re, im] to `from`, a state (re, im
 * lists of 30) that lies in shell a, and keep what lands in shell b. Returns
 * a normalised state and how strongly the light couples to it. */
function lit(from, a, b, e) {
  const re = new Float64Array(STATES), im = new Float64Array(STATES); let sum = 0;
  for (let i = 0; i < b.size; i++) {
    let x = 0, y = 0;
    for (let k = 0; k < a.size; k++) {
      const t = ((b.l * b.l + i) * ANGLES + a.l * a.l + k) * 3;
      const dr = TURN[t] * e[0][0] + TURN[t + 1] * e[0][1] + TURN[t + 2] * e[0][2], di = TURN[t] * e[1][0] + TURN[t + 1] * e[1][1] + TURN[t + 2] * e[1][2];
      const cr = from.re[a.at + k], ci = from.im[a.at + k];
      x += dr * cr - di * ci; y += dr * ci + di * cr;
    }
    re[b.at + i] = x; im[b.at + i] = y; sum += x * x + y * y;
  }
  const size = Math.sqrt(sum), k = size > 1e-9 ? 1 / size : 0;
  for (let i = 0; i < b.size; i++) { re[b.at + i] *= k; im[b.at + i] *= k; }
  return { re, im, size };
}

/* The polarisation that couples best: a few rounds of power iteration on the
 * 3 x 3 matrix of overlaps, from a random start. This is the light an atom in
 * this state gives out by itself. */
function ownLight(from, a, b, rand) {
  let e = [[rand.gauss(), rand.gauss(), rand.gauss()], [rand.gauss(), rand.gauss(), rand.gauss()]];
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(v => lit(from, a, b, [v, [0, 0, 0]]));
  for (let round = 0; round < 24; round++) {
    const to = lit(from, a, b, e), re = [0, 0, 0], im = [0, 0, 0];
    axes.forEach((x, j) => {
      for (let i = b.at; i < b.at + b.size; i++) { re[j] += x.size * (x.re[i] * to.re[i] + x.im[i] * to.im[i]); im[j] += x.size * (x.re[i] * to.im[i] - x.im[i] * to.re[i]); }
    });
    const s = Math.hypot(...re, ...im) || 1;
    e = [scale(re, 1 / s), scale(im, 1 / s)];
  }
  return e;
}

/* Quantiles of the distance from the core in each shell, for the sparks. */
const QUANTILES = 512;
const DISTANCES = SHELLS.map(s => {
  const q = new Float32Array(QUANTILES + 1), dr = 0.02; let sum = 0, k = 0;
  for (let r = dr / 2; r < 120 && k < QUANTILES; r += dr) {
    sum += (s.R(r) * r) ** 2 * dr;
    while (k < QUANTILES && sum >= (k + 0.5) / QUANTILES) q[k++] = r;
  }
  while (k <= QUANTILES) { q[k] = q[k - 1]; k++; }
  return q;
});

/* The electron: 30 complex coefficients and the clock that turns them. */
class Electron {
  constructor() { this.re = new Float64Array(STATES); this.im = new Float64Array(STATES); this.re[0] = 1; this.odds = new Float64Array(SHELLS.length); this.Y = new Float64Array(ANGLES); this.count(); }
  count() { SHELLS.forEach((s, j) => { let p = 0; for (let i = s.at; i < s.at + s.size; i++) p += this.re[i] ** 2 + this.im[i] ** 2; this.odds[j] = p; }); }
  copy() { return { re: this.re.slice(), im: this.im.slice() }; }

  /* Rotate between two states by an angle, the way resonant light does. */
  drive(a, b, angle) {
    const { re, im } = this, c = Math.cos(angle / 2), s = Math.sin(angle / 2); let xr = 0, xi = 0, yr = 0, yi = 0;
    for (let i = 0; i < STATES; i++) {
      xr += a.re[i] * re[i] + a.im[i] * im[i]; xi += a.re[i] * im[i] - a.im[i] * re[i];
      yr += b.re[i] * re[i] + b.im[i] * im[i]; yi += b.re[i] * im[i] - b.im[i] * re[i];
    }
    const dxr = c * xr + s * yi - xr, dxi = c * xi - s * yr - xi, dyr = c * yr + s * xi - yr, dyi = c * yi - s * xr - yi;
    let sum = 0;
    for (let i = 0; i < STATES; i++) {
      re[i] += a.re[i] * dxr - a.im[i] * dxi + b.re[i] * dyr - b.im[i] * dyi;
      im[i] += a.re[i] * dxi + a.im[i] * dxr + b.re[i] * dyi + b.im[i] * dyr;
      sum += re[i] * re[i] + im[i] * im[i];
    }
    for (let i = 0, k = 1 / Math.sqrt(sum); i < STATES; i++) { re[i] *= k; im[i] *= k; }
  }

  /* <psi| r |psi>, leaving out what does not radiate. */
  dipole() {
    const d = [0, 0, 0], on = SHELLS.filter(s => this.odds[s.i] > 1e-5);
    for (const a of on) for (const b of on) if (a.i < b.i && linked(a, b)) {
      for (let i = 0; i < a.size; i++) for (let k = 0; k < b.size; k++) {
        const p = a.at + i, q = b.at + k, t = ((a.l * a.l + i) * ANGLES + b.l * b.l + k) * 3;
        const w = 2 * REACH[a.i][b.i] * (this.re[p] * this.re[q] + this.im[p] * this.im[q]);
        d[0] += w * TURN[t]; d[1] += w * TURN[t + 1]; d[2] += w * TURN[t + 2];
      }
    }
    return d;
  }

  /* One position, drawn from |psi|^2. A shell is picked, then a distance from
   * its own distribution and a direction at random; that is kept as often as
   * |psi|^2 stands under a bound that is never crossed (Cauchy-Schwarz). */
  find(rand, out) {
    const { re, im, odds, Y } = this, on = SHELLS.filter(s => odds[s.i] > 1e-4);
    let total = 0; for (const s of on) total += s.size * odds[s.i];
    for (let tries = 0; tries < 200; tries++) {
      let pick = rand() * total, from = on[0];
      for (const s of on) { from = s; pick -= s.size * odds[s.i]; if (pick < 0) break; }
      const u = rand() * QUANTILES, k = Math.floor(u), q = DISTANCES[from.i], r = lerp(q[k], q[k + 1], u - k);
      const z = rand() * 2 - 1, f = rand() * 2 * Math.PI, s = Math.sqrt(1 - z * z), x = s * Math.cos(f), y = s * Math.sin(f);
      harmonics(x, y, z, Y);
      let a = 0, b = 0, bound = 0;
      for (const s of on) {
        const R = s.R(r); let p = 0, q = 0;
        for (let i = 0; i < s.size; i++) { p += re[s.at + i] * Y[s.l * s.l + i]; q += im[s.at + i] * Y[s.l * s.l + i]; }
        a += R * p; b += R * q; bound += R * R * odds[s.i] * s.size;
      }
      if (rand() * bound * on.length / (4 * Math.PI) < a * a + b * b) { out[0] = r * x; out[1] = r * y; out[2] = r * z; return true; }
    }
    return false;
  }
}

/* -------------------------------------------------------------- the vacuum */

/* A sheet of a complex massless field in its ground state, N x N and seamless.
 * Two real fields come out of each transform, one in each part. */
const SHEET = 128, FINEST = 25;
class Vacuum {
  constructor(rand) {
    this.waves = [];
    let power = 0;
    for (let y = -FINEST; y <= FINEST; y++) for (let x = -FINEST; x <= FINEST; x++) {
      const w = Math.hypot(x, y); if (w < 1 || w > FINEST) continue;
      const k = Math.sqrt(1 / (2 * w)) * Math.exp(-((w / FINEST) ** 4) * 1.5), a = [rand.gauss() * k, rand.gauss() * k, rand.gauss() * k, rand.gauss() * k];
      power += a[0] ** 2 + a[1] ** 2 + a[2] ** 2 + a[3] ** 2;
      this.waves.push({ row: mod(y, SHEET), at: mod(y, SHEET) * SHEET + mod(x, SHEET), w, a });
    }
    this.gain = Math.sqrt(2 / power);         // each of the two fields varies by 1
    this.rows = [...new Set(this.waves.map(v => v.row))];
    this.re = new Float32Array(SHEET * SHEET); this.im = new Float32Array(SHEET * SHEET); this.out = new Float32Array(SHEET * SHEET * 2);
    this.cos = new Float32Array(SHEET / 2); this.sin = new Float32Array(SHEET / 2); this.flip = new Uint8Array(SHEET);
    for (let i = 0; i < SHEET / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / SHEET); this.sin[i] = Math.sin(2 * Math.PI * i / SHEET); }
    for (let i = 0; i < SHEET; i++) { let v = 0; for (let b = 1, c = SHEET >> 1; b < SHEET; b <<= 1, c >>= 1) if (i & b) v |= c; this.flip[i] = v; }
  }
  /* One line of the transform, radix 2, in place. */
  line(at, stride) {
    const { re, im, cos, sin, flip } = this;
    for (let i = 0; i < SHEET; i++) { const j = flip[i]; if (j > i) { const p = at + i * stride, q = at + j * stride, a = re[p], b = im[p]; re[p] = re[q]; im[p] = im[q]; re[q] = a; im[q] = b; } }
    for (let half = 1; half < SHEET; half <<= 1) {
      const skip = SHEET / (half * 2);
      for (let k = 0; k < half; k++) {
        const c = cos[k * skip], s = sin[k * skip];
        for (let i = k; i < SHEET; i += half * 2) {
          const p = at + i * stride, q = p + half * stride, x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
          re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
        }
      }
    }
  }
  /* The field at a given time, exactly: every wave has just turned further. */
  at(time) {
    const { re, im, out, gain } = this;
    re.fill(0); im.fill(0);
    for (const v of this.waves) {
      const c = Math.cos(v.w * time) * gain, s = Math.sin(v.w * time) * gain, a = v.a;
      re[v.at] = (a[0] + a[2]) * c + (a[1] - a[3]) * s; im[v.at] = (a[1] + a[3]) * c + (a[2] - a[0]) * s;
    }
    for (const row of this.rows) this.line(row * SHEET, 1);
    for (let x = 0; x < SHEET; x++) this.line(x, SHEET);
    for (let i = 0; i < SHEET * SHEET; i++) { out[i * 2] = re[i]; out[i * 2 + 1] = im[i]; }
    return out;
  }
}

/* ------------------------------------------------------------------ shaders */

/* The cloud. On a ray p = o + t d the slope of every angular shape is a vector
 * polynomial in t, worked out once for each pixel, and the shape itself follows
 * from its slope (Euler: l A = p . grad A). So one exponential and a few sums
 * give psi and its gradient at every step, exact and sharp at any zoom. */
const CLOUD = `
uniform vec3 uEye, uRight, uUp, uFwd; uniform vec4 uLens;   // tangent, aspect, lift, frame size
uniform vec2 uS[4]; uniform vec3 uP[6]; uniform mat3 uD[4]; uniform vec3 uF[6]; uniform vec2 uFx; uniform float uBound;
uniform int uSteps; uniform float uSoft;             // 1 when small and far away: no membranes

vec3 slope(vec3 p, vec3 a, vec3 b, vec3 c, float e){ vec3 q = p * p;
  return 3. * a * q + 2. * p * (b * p.yzx + c * p.zxy) + (b * q).zxy + (c * q).yzx + e * p.yzx * p.zxy; }

// Thin shells of equal density, like membranes. This counts how many lie below
// a level: a staircase with soft steps.
float stairs(float u){ return floor(u) + smoothstep(.44, .56, fract(u)); }

void main(){
  vec2 p2 = (uv * 2. - 1.) * vec2(uLens.y, 1.) - vec2(0., uLens.z);
  vec3 dir = normalize(uFwd + (uRight * p2.x + uUp * p2.y) * uLens.x);
  float nearest = -dot(uEye, dir); vec3 at = uEye + dir * nearest;
  float b2 = dot(at, at), reach = uBound * uBound - b2;
  o = vec4(0.);
  if (reach <= 0. || uSteps == 0) return;
  reach = sqrt(reach);

  // The angular shapes on this ray. R is the real part and I the imaginary.
  vec4 sR = vec4(uS[0].x, uS[1].x, uS[2].x, uS[3].x), sI = vec4(uS[0].y, uS[1].y, uS[2].y, uS[3].y);
  mat3 pR = mat3(uP[0], uP[1], uP[2]), pI = mat3(uP[3], uP[4], uP[5]);
  vec3 r30 = uD[0] * at, r31 = uD[0] * dir, r40 = uD[1] * at, r41 = uD[1] * dir, i30 = uD[2] * at, i31 = uD[2] * dir, i40 = uD[3] * at, i41 = uD[3] * dir;
  vec3 fR0 = slope(at, uF[0], uF[1], uF[2], uFx.x), fR2 = slope(dir, uF[0], uF[1], uF[2], uFx.x), fR1 = slope(at + dir, uF[0], uF[1], uF[2], uFx.x) - fR0 - fR2;
  vec3 fI0 = slope(at, uF[3], uF[4], uF[5], uFx.y), fI2 = slope(dir, uF[3], uF[4], uF[5], uFx.y), fI1 = slope(at + dir, uF[3], uF[4], uF[5], uFx.y) - fI0 - fI2;

  // Steps are closer together near the core. From inside, start at the eye.
  float from = -1.;
  if (nearest < reach) { from = -nearest / reach; for (int i = 0; i < 4; i++) from -= (from * (.4 + .6 * from * from) + nearest / reach) / (.4 + 1.8 * from * from); from = max(from, -1.); }
  float grain = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(.06711056, .00583715))));
  float stride = (1. - from) / float(uSteps), size = 3. * log(uLens.w), before = 0., tBefore = 0.;
  vec3 key = normalize(uUp * .75 - uRight * .55 - uFwd * .35), glint = normalize(key - dir), nBefore = vec3(0.);
  vec3 light = vec3(0.); float clear = 1., fire = 0., steepBefore = 0.;
  for (int i = 0; i <= uSteps; i++) {
    float u = i == 0 ? from : min(from + (float(i) - grain) * stride, 1.), t = reach * u * (.4 + .6 * u * u), r = sqrt(b2 + t * t) + 1e-4;
    vec3 p = at + dir * t;

    // How each shell depends on distance, and the slope of that.
    float x = exp(-r / 12.), x2 = x * x, e4 = x2 * x, e3 = x2 * x2, e2 = e4 * e4, e1 = e2 * e2;
    vec4 s = vec4(2. * e1, .70710678 * (1. - .5 * r) * e2, .38490018 * (1. + r * (-.66666667 + .07407407 * r)) * e3, .25 * (1. + r * (-.75 + r * (.125 - .00520833 * r))) * e4);
    vec4 sr = vec4(-2. * e1, .70710678 * (-1. + .25 * r) * e2, .38490018 * (-1. + r * (.37037037 - .02469136 * r)) * e3, .25 * (-1. + r * (.4375 + r * (-.046875 + .00130208 * r))) * e4);
    vec3 g = vec3(.20412415 * e2, .12096246 * (1. - r / 6.) * e3, .08068715 * (1. + r * (-.25 + .0125 * r)) * e4);
    vec3 gr = vec3(-.10206207 * e2, .12096246 * (-.5 + r / 18.) * e3, .08068715 * (-.5 + r * (.0875 - .003125 * r)) * e4);
    vec2 h = vec2(.009016 * e3, .00698771 * (1. - r / 12.) * e4), hr = vec2(-.00300533 * e3, .00698771 * (-.33333333 + r / 48.) * e4);
    float k = .00022009 * e4;

    vec3 d3R = r30 + t * r31, d4R = r40 + t * r41, d3I = i30 + t * i31, d4I = i40 + t * i41;
    vec3 aR = pR * g, bR = h.x * d3R + h.y * d4R, cR = k * (fR0 + t * (fR1 + t * fR2)), aI = pI * g, bI = h.x * d3I + h.y * d4I, cI = k * (fI0 + t * (fI1 + t * fI2));
    vec2 psi = vec2(dot(s, sR) + dot(aR + bR + cR / 3., p), dot(s, sI) + dot(aI + bI + cI / 3., p));
    vec2 radial = vec2(dot(sr, sR) + dot(pR * gr + hr.x * d3R + hr.y * d4R - cR / 12., p), dot(sr, sI) + dot(pI * gr + hr.x * d3I + hr.y * d4I - cI / 12., p));
    float dense = dot(psi, psi), level = max(log(dense + 1e-20) + size, -12.);
    vec3 n = psi.x * (aR + 2. * bR + cR) + psi.y * (aI + 2. * bI + cI) + p * (dot(psi, radial) / r);
    float steep = length(n); n *= -1. / max(steep, 1e-12);   // outwards, from dense to thin
    steep *= 2. * uLens.w / (dense + 1e-20);  // near a node the membranes are too crowded to draw

    if (i > 0 && max(level, before) > -7.) {
      float mid = .5 * (level + before), dl = (t - tBefore) / uLens.w;
      // Membranes are thinner than a step, so what they add is integrated
      // exactly for a level that changes evenly from one sample to the next.
      float span = abs(level - before), wide = max(span / GLASS, .02), fine = max(span / SILK, .12);
      float skin = (stairs((mid + .2) / GLASS + .5 + .5 * wide) - stairs((mid + .2) / GLASS + .5 - .5 * wide)) / wide;
      float thread = (stairs(mid / SILK + .5 * fine) - stairs(mid / SILK - .5 * fine)) / fine;
      float crowd = max(steep, steepBefore), clean = 1. / (1. + crowd * crowd * .0016);
      float body = smoothstep(-6.5, 1., mid), smoke = exp(mix(1.1, .55, uSoft) * min(mid, 3.2) - .8);
      float cut = GLASS * floor((mid + .2) / GLASS + .5) - .2, where = clamp((cut - before) / (abs(level - before) < 1e-3 ? 1e-3 : level - before), 0., 1.);
      vec3 m = mix(nBefore, n, where); m /= max(length(m), 1e-3);
      float rim = 1. - abs(dot(m, dir)), lit = .5 + .5 * dot(m, key), shine = pow(max(dot(m, glint), 0.), 320.);
      rim *= rim; lit *= lit;
      // The crest of the wave is brighter, and leans to ice-white.
      float crest = .5 + .5 * psi.x / sqrt(dense + 1e-20); crest *= crest * crest;
      vec3 veil = mix(vec3(1., .085, .16), vec3(1., .64, .67), crest * rim) * clean * (skin * (.08 + 3.8 * rim * (.06 + 1.15 * lit)) + thread * (.03 + 1.3 * rim) * body * (.1 + lit) * (.2 + crest));
      float glow = clear * dl * (.45 + 1.1 * crest);
      light += (1. - .85 * uSoft) * glow * body * (veil + vec3(1., .44, .50) * skin * clean * shine * 1.2);
      fire += glow * smoke * (.35 + 1.9 * lit);
      clear *= exp(-(smoke * 1.1 + body * (skin * (.15 + 1.2 * rim) + .6 * thread * rim)) * dl);
    }
    before = level; tBefore = t; nBefore = n; steepBefore = steep;
  }
  // The smoke goes from deep rose through gold to a warm white as it thickens.
  vec3 heat = mix(vec3(.80, .020, .070), vec3(1., .10, .13), smoothstep(0., .5, fire));
  heat = mix(heat, vec3(1., .42, .22), smoothstep(.35, 1.4, fire)); heat = mix(heat, vec3(1., .84, .66), smoothstep(1.1, 3., fire));
  o = vec4(min(light + heat * fire, vec3(40.)), 1. - clear);
}`.replace(/GLASS/g, '3.0').replace(/SILK/g, '.42');

/* The vacuum, laid over itself at several sizes that grow as you dive. Each
 * size fades in as fine ripples and out as broad ones, for ever. */
const FOAM = `
uniform sampler2D uSheet; uniform vec4 uLens; uniform float uDepth, uFine; uniform vec2 uSway;
vec2 sheet(vec2 p){                          // cubic, so that no texels show
  p = p * ${SHEET}. - .5; vec2 i = floor(p), f = p - i, f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1. - 3. * f + 3. * f2 - f3) / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6., w3 = f3 / 6., w2 = 1. - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, h0 = (i - .5 + w1 / g0) / ${SHEET}., h1 = (i + 1.5 + w3 / g1) / ${SHEET}.;
  return g0.y * (g0.x * texture(uSheet, h0).rg + g1.x * texture(uSheet, vec2(h1.x, h0.y)).rg)
       + g1.y * (g0.x * texture(uSheet, vec2(h0.x, h1.y)).rg + g1.x * texture(uSheet, h1).rg);
}
void main(){
  vec2 p = (uv * 2. - 1.) * vec2(uLens.y, 1.) - vec2(0., uLens.z), sum = vec2(0.); float all = 0.;
  for (int i = 0; i < 4; i++) {
    float e = float(i) - fract(uDepth), id = float(i) + floor(uDepth), w = sin(PI * (e + 1.) / 4.);
    w *= w * mix(exp(-1.8 * max(e, 0.)), 1., uFine);   // broad and quiet while it is only the background
    vec2 q = rot(id * 2.4) * (p * exp2(e) * .24 + uSway * (.05 + .03 * float(i))) + hash21(id + 40.);
    sum += w * sheet(q); all += w * w;
  }
  o = vec4(sum / sqrt(all), 0., 1.);
}`;

/* Everything together: background, foam, cloud, ripples of light and core. */
const PICTURE = `
uniform sampler2D uCloud, uFoam, uSwing; uniform vec2 uCloudPx; uniform vec4 uUsed;
uniform vec4 uLens, uNeighbour; uniform vec3 uRight, uUp; uniform float uZoom, uHead, uDive, uFoamy, uCore, uPx, uSpeed, uNow;
uniform vec4 uPhoton[4]; uniform vec2 uTint[4]; uniform int uPhotons; uniform float uAglow;

// A hint of the colour of the light: infrared, red, blue-green, ultraviolet.
vec3 hue(float k){ return k < 1. ? mix(vec3(1., .34, .10), vec3(1., .10, .09), k) : k < 2. ? mix(vec3(1., .10, .09), vec3(.20, .66, 1.), k - 1.) : mix(vec3(.20, .66, 1.), vec3(.46, .70, 1.), k - 2.); }
vec4 soft(vec2 p){                           // smooths the half-size cloud as it grows it
  vec2 h = uCloudPx * .75; p = clamp(p * uUsed.xy, uCloudPx, uUsed.xy - uCloudPx);
  return .25 * (texture(uCloud, p + vec2(h.x, h.y * .33)) + texture(uCloud, p + vec2(-h.x, -h.y * .33)) + texture(uCloud, p + vec2(-h.x * .33, h.y)) + texture(uCloud, p + vec2(h.x * .33, -h.y))); }

void main(){
  vec2 p = (uv * 2. - 1.) * vec2(uLens.y, 1.) - vec2(0., uLens.z), q = p / uZoom;
  vec2 foam = texture(uFoam, min(uv * uUsed.zw, uUsed.zw - uCloudPx)).rg; float far = length(p);
  vec3 col = NIGHT * (1.1 + .16 * foam.x) + HYDROGEN * .0035 * exp(-far * 1.4) * (1. + .5 * foam.y);

  // The oxygen it is bound to, far out of focus.
  if (uNeighbour.w > 0.) {
    float d = length(p - uNeighbour.xy) / uNeighbour.z;
    col += uNeighbour.w * (OXYGEN * (.10 * (1. - smoothstep(.3, 1.35, d)) + .25 * exp(-d * d * 2.4)) + vec3(.4, 1., .95) * .05 * exp(-dot(p - uNeighbour.xy * 1.12, p - uNeighbour.xy * 1.12) / (uNeighbour.z * uNeighbour.z) * 9.));
  }

  // The cloud, shaken apart by the foam on the way in.
  vec4 c = soft(uv + uDive * .028 * foam / vec2(uLens.y, 1.));
  float shake = uDive * 1.3;
  c *= exp(shake * foam.x - .5 * shake * shake);
  c.rgb = mix(c.rgb, HYDROGEN * 1.5 * max(c.r, max(c.g, c.b)), .8 * uDive);
  col = col * (1. - min(c.a, 1.)) + min(c.rgb, 40.) * (1. - uFoamy) * (1. - .5 * uDive);

  // Light on its way out: the field of the swinging charge, as it was when it
  // left, in the plane through the core that faces us.
  float r = length(q), open = 1. - .92 * min(c.a, 1.); vec2 n = q / max(r, 1e-4);
  if (uAglow > 0. && r < uSpeed * SWING_SECONDS * .98) {
    vec4 swing = texture(uSwing, vec2(uHead - r / uSpeed / SWING_SECONDS, .5));
    vec3 way = uRight * n.x + uUp * n.y; swing.xyz -= way * dot(way, swing.xyz);
    float wave = min(dot(swing.xyz, swing.xyz), 1.5), lap = mix(.12, .062, swing.w / 3.), line = .5 + .5 * cos(TAU * (r - uSpeed * uNow) / lap);
    line *= line; line *= line;
    col += hue(swing.w) * open * wave * (.05 + line) * .28 * smoothstep(.12, .5, r) / (.45 + r * r);
  }

  // Light on its way in.
  for (int i = 0; i < uPhotons; i++) {
    vec4 f = uPhoton[i]; vec2 v = q - f.xy; float s = length(v), lag = s - f.z, late = (lag + .16) / .13;
    if (abs(late) > 3. || f.w <= 0.) continue;
    float line = .5 + .5 * cos(TAU * lag / uTint[i].y); line *= line * line;
    float beam = mix(pow(sat(.5 - .5 * dot(v, f.xy) / max(s * length(f.xy), 1e-4)), 9.), 1., exp(-s * s * 14.));
    col += hue(uTint[i].x) * f.w * line * exp(-late * late) * beam * .8 / (.35 + s);
  }

  // The vacuum takes over: the strength of the field, soft grains of rose with
  // dark threads between them where the field passes through nothing.
  if (uFoamy > 0.) {
    vec2 behind = texture(uFoam, (uv * .42 + .29) * uUsed.zw).rg;   // more of it further off, larger and softer
    float grain = min(.5 * dot(foam, foam), 6.), haze = min(.5 * dot(behind, behind), 6.);
    vec3 deep = vec3(.016, .0025, .008) + vec3(.55, .016, .060) * .11 * haze + HYDROGEN * .115 * grain * (.45 + .55 * haze) + vec3(1., .30, .34) * .020 * grain * grain * haze;
    col = mix(col, min(deep, 3.), uFoamy);
  }

  // One proton.
  float core = uPx / max(far, uPx * .35);
  col += uCore * (vec3(1., .90, .82) * 4. * core * core * core + vec3(1., .34, .32) * .16 * exp(-far * far * 420.));
  o = vec4(clamp(col, 0., 60.), 1.);
}`;

const SPARK_VS = `
layout(location=0) in vec4 aSpark; uniform mat4 uVP; uniform float uNow, uSize, uAmount, uScale; out vec4 tint;
void main(){
  float age = uNow - aSpark.w, on = step(0., age) * step(age, 3.2);
  gl_Position = uVP * vec4(aSpark.xyz, 1.); gl_Position.y += uScale * gl_Position.w;
  float flash = exp(-age * 9.), glow = exp(-age * 1.3) * (1. - smoothstep(2.2, 3.2, age));
  tint = vec4(mix(vec3(1., .26, .30), vec3(1., .86, .74), flash * .8 + .2 * glow), 1.) * (1.5 * flash + .42 * glow) * uAmount * on;
  gl_PointSize = uSize * (1. + 1.2 * flash);
  if (on == 0.) gl_Position = vec4(9., 9., 9., 1.);
}`;
const SPARK_FS = `in vec4 tint; void main(){ vec2 p = gl_PointCoord * 2. - 1.; float r = dot(p, p); if (r > 1.) discard; o = vec4(tint.rgb * exp(-r * 3.) * (1. - r), 0.); }`;

/* ---------------------------------------------------------------- the show */

const SWINGS = 256, RATE = 60;                // the memory of the dipole moment, samples and samples a second
const SPARKS = 2600, PHOTONS = 4;
const C_IN = 1.25, C_OUT = 0.52;              // the speed of light on screen, half-heights a second
const BEAT = 2.1;                             // seconds that one swing should take

/* Each chapter starts and ends in the ground state. pol is the polarisation:
 * u and v lie across the chapter's axis, a lies along it, + goes round it.
 * half stops half-way, in a mix of both levels; the next photon completes it.
 * lean is how far the chapter's axis leans towards the viewer, 0 to 1. */
const CHAPTERS = [
  [{ lean: 0.6, to: '2p', pol: 'u', half: true, hold: 5 }, { hold: 0.6 }, { to: '3d', pol: 'v', hold: 6 }, { to: '4f', pol: 'a', hold: 8 }, { to: '3d', hold: 5 }],
  [{ lean: 0.88, to: '2p', pol: '+', hold: 5 }, { to: '3d', pol: '+', half: true, hold: 9 }, { hold: 3 }, { to: '4f', pol: 'a', hold: 8 }],
  [{ lean: 0.35, to: '3p', pol: 'a', hold: 5 }, { to: '4d', pol: 'u', hold: 8 }, { to: '2p', hold: 3 }],
  [{ lean: 0.5, to: '2p', pol: 'a', hold: 2 }, { to: '3d', pol: 'a', hold: 6 }, { to: '4f', pol: 'a', hold: 8 }],
  [{ lean: 0.7, to: '4p', pol: 'a', hold: 7 }, { to: '2s', hold: 6 }, { to: '3p', pol: 'u', half: true, hold: 7 }, { hold: 1 }],
  [{ lean: 0.93, to: '2p', pol: '+', hold: 1 }, { to: '3d', pol: '+', hold: 5 }, { to: '4f', pol: '+', hold: 8 }, { to: '3d', hold: 4 }],
];

const colourOf = nm => nm > 780 ? 'infrared' : nm > 600 ? 'red' : nm > 400 ? 'blue-green' : 'ultraviolet';
const hueOf = nm => nm > 780 ? 0 : nm > 600 ? 1 : nm > 400 ? 2 : 3;
const gapOf = (a, b) => Math.abs(a.E - b.E);
const lightOf = (a, b) => HC / gapOf(a, b);
const pitchOf = (a, b) => clamp(Math.log(gapOf(a, b) / 0.6) / Math.log(13 / 0.6));

/* The atom sits a little high, to leave room for the words, and further off on
 * a narrow screen. */
const liftOf = aspect => aspect < 1 ? 0.16 : 0.05, roomOf = aspect => Math.max(1.1, 0.96 / aspect);

SFS.scene({
  id: 'atom', order: 8,
  span: 30,
  bloom: 0.12,
  orbit: { yaw: 0.5, pitch: 0.28, minPitch: -1.4, maxPitch: 1.4, drift: 0.05 },
  controls: [
    { type: 'slider', id: 'energy', label: 'Energy level', min: 1, max: 4, step: 1, value: 1, format: v => String(v), on(v) { SFS.byId.atom.climb(Math.round(v)); } },
    { type: 'button', id: 'photon', label: 'Send in a photon', on() { const s = SFS.byId.atom, a = s.rand() * 2 * Math.PI; s.shine([0.85 * Math.cos(a), 0.85 * Math.sin(a)]); } },
  ],

  async init(G) {
    const chunks = ['common', 'hash'];
    this.pCloud = G.screen('atom cloud', CLOUD);
    this.pFoam = G.screen('atom foam', FOAM, { chunks });
    this.pPicture = G.screen('atom picture', PICTURE.replace(/SWING_SECONDS/g, (SWINGS / RATE).toFixed(4)));
    this.pSparks = G.shader('atom sparks', SPARK_VS, SPARK_FS);
    await SFS.breathe();

    this.rand = rng(1913);
    this.electron = new Electron();
    this.vacuum = new Vacuum(rng(1927));
    this.sheet = G.texture(SHEET, SHEET, { fmt: 'rg16f', wrap: 'repeat', data: this.vacuum.at(0) });
    this.swings = new Float32Array(SWINGS * 4);
    this.swing = G.texture(SWINGS, 1, { fmt: 'rgba16f', wrap: ['repeat', 'clamp'], data: this.swings });
    this.sparks = new Float32Array(SPARKS * 4).fill(-99);
    this.sparkMesh = G.mesh({ mode: 'points', attribs: { aSpark: { data: this.sparks, size: 4, dynamic: true } } });
    this.uniforms = { s: new Float32Array(8), p: new Float32Array(18), d: new Float32Array(36), f: new Float32Array(18), fx: new Float32Array(2) };

    this.now = 0; this.head = 0; this.spent = 0; this.quiver = 0; this.foamed = -1; this.nextSpark = 0; this.owed = 0;
    this.shell = SHELLS[0];                   // where the electron is, or was before the current jump
    this.pulse = null;                        // the jump under way
    this.photons = [];                        // light on its way in
    this.clock = 0.2; this.frame = SHELLS[0].frame; this.radiance = 0; this.aglow = 0;
    this.shown = { lift: 0, size: 1 };        // where the picture put the atom, for the finger
    this.chapter = 0; this.script = []; this.lean = 0.6; this.wait = 2.2; this.goal = 0; this.homing = false; this.taps = 0;
  },

  /* Back to the ground state, then up through the first chapter. */
  cue() { this.chapter = 0; this.script = []; this.goal = 0; this.homing = true; this.wait = Math.min(this.wait, 0.2); },

  /* ------------------------------------------------------ jumps and photons */

  /* The camera's axes at this moment, so that light can be aimed on screen. */
  axes() {
    const cam = orbit({ yaw: this.orbit.yaw, pitch: this.orbit.pitch });
    return { right: cam.right, up: cam.up, back: scale(cam.fwd, -1) };
  },

  /* Turn a letter from the script into a polarisation and a direction of travel. */
  aim(pol) {
    const { right: u, up, back } = this.axes(), a = norm(add(scale(up, Math.sqrt(1 - this.lean ** 2)), scale(back, this.lean))), v = cross(a, u), none = [0, 0, 0];
    const k = this.rand() < 0.5 ? 1 : -1;
    if (pol === '+') return { e: [scale(u, 0.7071), scale(v, 0.7071)], k: scale(a, k) };
    return pol === 'u' ? { e: [u, none], k: scale(a, k) } : pol === 'v' ? { e: [v, none], k: scale(u, k) } : { e: [a, none], k: scale(u, k) };
  },

  /* Send light in from a point on the screen (from the core, in
   * half-heights at z = 0). */
  launch(from, plan) {
    const far = Math.hypot(from[0], from[1]), hi = plan.b.E > plan.a.E ? plan.b : plan.a, lo = hi === plan.b ? plan.a : plan.b;
    if (this.photons.length >= PHOTONS) this.photons.shift();
    this.photons.push({ x: from[0], y: from[1], far, speed: Math.max(C_IN, far / 1.3), age: 0, plan, hue: hueOf(lightOf(lo, hi)) });
  },

  /* Begin to move from shell a to shell b, or half-way there. */
  jump({ a, b, e, half }) {
    const from = this.electron.copy(), up = b.E > a.E; let to = lit(from, a, b, e);
    if (to.size < 0.12) { e = ownLight(from, a, b, this.rand); to = lit(from, a, b, e); }   // dark to this light: turn the light
    // Light that goes round is steady; light in a line comes and goes, with a higher peak.
    const line = Math.hypot(dot(e[0], e[0]) - dot(e[1], e[1]), 2 * dot(e[0], e[1])), peak = Math.sqrt((1 + line) / 2);
    this.pulse = { a, b, from, to, up, angle: 0, stop: half ? Math.PI / 2 : Math.PI, held: false, fast: 1, swing: 1 / (REACH[a.i][b.i] * to.size * peak) };
    SFS.sound('chime', { v: up ? 0.35 : 0.5, x: 0, pitch: pitchOf(a, b) });
  },

  /* Choose where a falling electron goes: the odds go as the cube of the energy
   * times the square of the dipole moment. Nothing leads down from 2s. */
  fallFrom(a) {
    const ways = SHELLS.filter(b => b.E < a.E && linked(a, b)).map(b => ({ b, w: gapOf(a, b) ** 3 * Math.max(a.l, b.l) * REACH[a.i][b.i] ** 2 }));
    let pick = this.rand() * ways.reduce((s, w) => s + w.w, 0);
    for (const w of ways) { pick -= w.w; if (pick <= 0) return w.b; }
    return null;
  },

  fall(b) {
    const a = this.shell;
    this.jump({ a, b, e: ownLight(this.electron.copy(), a, b, this.rand) });
  },

  /* A photon from the finger or from the button, from a point given like that. */
  shine(p) {
    // Where the electron will be once everything already on its way has arrived.
    const queued = this.photons.filter(f => !f.used).pop(), a = queued ? queued.plan.b : this.pulse ? this.pulse.b : this.shell;
    const { right, up, back } = this.axes(), far = Math.hypot(p[0], p[1]), none = [0, 0, 0];
    const k = far > 0.12 ? add(scale(right, -p[0] / far), scale(up, -p[1] / far)) : scale(back, -1), side = far > 0.12 ? norm(cross(back, k)) : right, other = cross(k, side);
    this.goal = 0; this.script = []; this.homing = false; this.wait = 9;
    if (this.pulse && this.pulse.held && !queued) { this.launch(p, { a: this.pulse.a, b: a, finish: true }); return; }
    // Straight up by one level and one step of l is best, then anything allowed.
    const ways = SHELLS.filter(b => linked(a, b) && b.E > a.E).sort((x, y) => (x.n - y.n) || (y.l - x.l)), down = SHELLS.filter(b => linked(a, b) && b.E < a.E).sort((x, y) => y.E - x.E);
    const list = ways.length ? ways : down, b = list[this.taps % 3 === 2 ? 1 % list.length : 0];
    const lights = [[side, none], [scale(side, 0.7071), scale(other, 0.7071)], [other, none]], e = lights[this.taps % 3];
    this.taps++;
    this.launch(p, { a, b, e });
  },

  busy() { return this.pulse && !this.pulse.held; },

  /* The slider: find the way with the fewest photons to a level. */
  climb(level) { this.goal = level; this.script = []; this.homing = false; this.wait = Math.min(this.wait, 0.05); },
  towards(a, level) {
    let ring = SHELLS.filter(b => linked(a, b)).sort((x, y) => y.l - x.l).map(b => ({ b, first: b }));
    for (let hops = 0; hops < 4; hops++) {
      const hit = ring.find(w => w.b.n === level); if (hit) return hit.first;
      ring = ring.flatMap(w => SHELLS.filter(b => linked(w.b, b)).map(b => ({ b, first: w.first })));
    }
    return null;
  },

  /* What happens next, when nothing is happening. */
  decide(z) {
    const a = this.shell, away = z < -0.3 || this.homing;
    const absorb = (b, pol, half) => {
      const { e, k } = this.aim(pol), { right, up } = this.axes(), x = -dot(k, right), y = -dot(k, up), s = 1.5 / (Math.hypot(x, y) || 1);
      this.launch([x * s, y * s], { a, b, e, half });
    };
    if (this.pulse) {                         // resting in a mix: relax back, or finish
      if (away) { this.pulse.back = true; this.pulse.held = false; return; }
      const s = this.rand() * 2 * Math.PI;
      this.launch([1.5 * Math.cos(s), 1.5 * Math.sin(s)], { a, b: this.pulse.b, finish: true });
      this.wait = this.goal ? 0.2 : (this.script.shift() || { hold: 2 }).hold;
      return;
    }
    if (away || this.goal) {
      const level = away ? 1 : this.goal;
      if (a.n === level) { this.wait = this.goal ? 12 : z < -0.3 ? 3 : 1.2; this.goal = 0; if (z >= -0.3) this.homing = false; return; }
      const b = this.towards(a, level); this.wait = 0.15;
      if (b.E < a.E) this.fall(b); else absorb(b, a.l === 0 ? 'a' : 'u');
      return;
    }
    if (!this.script.length && a.n === 1) this.script = CHAPTERS[this.chapter++ % CHAPTERS.length].slice();
    const act = this.script.shift() || { hold: a.n === 2 ? 1.5 : 3 }; if (act.lean) this.lean = act.lean;
    const b = act.to ? shellNamed(act.to) : this.fallFrom(a);
    this.wait = act.hold;
    if (!b || !linked(a, b)) { this.wait = 0.5; absorb(shellNamed('3p'), 'u'); }   // 2s has to go up to come down
    else if (b.E < a.E) this.fall(b);
    else absorb(b, act.pol, act.half);
  },

  /* ------------------------------------------------------------ the physics */

  /* One sixtieth of a second. */
  tick(h) {
    const q = this.electron, p = this.pulse;
    // Gear the clock to the swing under way, or to the wave of a state at rest.
    const pace = 2 * Math.PI / (p ? BEAT * gapOf(p.a, p.b) : 2.2 * BEAT * -this.shell.E);
    this.clock *= Math.exp(Math.log(pace / this.clock) * (1 - Math.exp(-h * 2.5)));
    const spin = s => { for (const w of SHELLS) { const f = -w.E * this.clock * h, c = Math.cos(f), d = Math.sin(f); for (let i = w.at; i < w.at + w.size; i++) { const x = s.re[i]; s.re[i] = x * c - s.im[i] * d; s.im[i] = x * d + s.im[i] * c; } } };
    spin(q);
    if (p) {
      spin(p.from); spin(p.to);
      if (!p.held) {
        const left = (p.back ? p.angle : p.stop - p.angle);
        // Driven by light from outside: a smooth pulse. Left to itself: slowed by its own light.
        const drive = p.up && !p.back ? 2.6 * Math.min(1, 0.12 + p.angle * 1.5, 0.12 + left * 1.5) : 2.5 * (Math.sin(p.angle) + 0.06);
        const turn = Math.min(left, drive * p.fast * h) * (p.back ? -1 : 1);
        q.drive(p.from, p.to, turn); p.angle += turn;
        if (left <= Math.abs(turn) + 1e-9) {
          if (p.back) { this.pulse = null; } else if (p.stop < Math.PI) p.held = true; else { this.shell = p.b; this.pulse = null; }
        }
      }
    }
    q.count();
    // Remember how the charge was swinging, for the light that is on its way out.
    const strong = !p ? 0 : p.held ? 0.62 : p.up && !p.back ? 0.35 : 1;
    this.radiance += (strong - this.radiance) * (1 - Math.exp(-h * 5));
    const d = q.dipole(), k = p ? this.radiance * p.swing : 0;
    this.head = (this.head + 1) % SWINGS;
    this.aglow = this.radiance > 0.004 ? SWINGS / RATE : Math.max(0, this.aglow - h);
    this.swings.set([d[0] * k, d[1] * k, d[2] * k, p ? hueOf(lightOf(p.a, p.b)) : this.swings[mod(this.head - 1, SWINGS) * 4 + 3]], this.head * 4);
  },

  step(dt, { z, q, calm }) {
    const pace = calm ? 0.5 : 1;
    this.now += dt; this.spent += dt;
    for (const f of this.photons) f.age += dt;
    if (this.busy() && (this.homing || z < -0.3)) this.pulse.fast = Math.max(this.pulse.fast, 2);
    const first = this.photons.find(f => !f.used);
    if (first && first.speed * first.age > first.far - 0.12) {
      // It has arrived. If the atom is busy, hurry that up first.
      if (this.busy()) this.pulse.fast = 5;
      else {
        first.used = true;                    // if its colour no longer fits, it just passes through
        if (first.plan.finish) { if (this.pulse) { this.pulse.stop = Math.PI; this.pulse.held = false; } }
        else if (first.plan.a === this.shell && !this.pulse) this.jump(first.plan);
      }
    }
    this.photons = this.photons.filter(f => !(f.used && f.speed * f.age > f.far + 1.2));
    if (!this.busy() && !this.photons.some(f => !f.used)) { this.wait -= dt; if (this.wait <= 0) this.decide(z); }
    while (this.spent > 1 / RATE) { this.spent -= 1 / RATE; this.tick(pace / RATE); }

    // The camera backs off as the atom grows.
    const odds = this.electron.odds; let sum = 0, all = 0;
    SHELLS.forEach((s, i) => { const w = Math.sqrt(odds[i]); sum += w * s.frame * s.frame; all += w; });
    this.frame = Math.exp(lerp(Math.log(this.frame), Math.log(sum / all) / 2, 1 - Math.exp(-dt * 2.6)));

    this.owed += dt * pace * [260, 480, 700][q];
    const spot = [0, 0, 0];
    for (; this.owed > 1; this.owed--) {
      if (!this.electron.find(this.rand, spot)) continue;
      this.sparks.set([spot[0], spot[1], spot[2], this.now - this.rand() * dt], this.nextSpark * 4);
      this.nextSpark = (this.nextSpark + 1) % SPARKS;
    }
    // Keep the clock small enough for the graphics card, at a moment when nothing depends on it.
    if (this.now > 900 && !this.aglow) { this.now -= 900; for (let i = 0; i < SPARKS; i++) this.sparks[i * 4 + 3] -= 900; }

    this.quiver += dt * (calm ? 0.1 : 0.22);
    this.controls[0].value = this.goal || (this.pulse ? this.pulse.b : this.shell).n;
  },

  /* ------------------------------------------------------------ the picture */

  /* Rewrite the coefficients as numbers, vectors, matrices and cubics. */
  shapes() {
    const { re, im } = this.electron, U = this.uniforms;
    U.d.fill(0); U.f.fill(0); U.fx.fill(0);
    for (let part = 0; part < 2; part++) {
      const c = part ? im : re;
      for (const s of SHELLS) {
        const at = s.at;
        if (s.l === 0) U.s[(s.n - 1) * 2 + part] = c[at] * 0.28209479;
        else if (s.l === 1) for (let j = 0; j < 3; j++) U.p[(part * 3 + s.n - 2) * 3 + j] = c[at + j] * 0.48860251;
        else if (s.l === 2) {
          const m = (part * 2 + s.n - 3) * 9, xy = 0.54627422 * c[at], yz = 0.54627422 * c[at + 1], zz = 0.31539157 * c[at + 2], xz = 0.54627422 * c[at + 3], xx = 0.54627422 * c[at + 4];
          U.d.set([xx - zz, xy, xz, xy, -xx - zz, yz, xz, yz, 2 * zz], m);
        } else CUBICS.forEach(([k, terms], j) => {
          for (const t in terms) { const v = k * terms[t] * c[at + j]; if (t === '9') U.fx[part] += v; else U.f[part * 9 + +t] += v; }
        });
      }
    }
    return U;
  },

  /* How far out there is anything left to see. */
  edge() {
    const odds = this.electron.odds, on = SHELLS.filter(s => odds[s.i] > 1e-6), f = this.frame, step = f / 24, least = Math.exp(-7) / f ** 3 * 4 * Math.PI;
    let r = f * 1.6;
    for (; r > step; r -= step) { let bound = 0; for (const s of on) bound += s.R(r) ** 2 * odds[s.i] * s.size; if (bound * on.length > least) break; }
    return r + step;
  },

  render(view) {
    const G = SFS.gl, { z, zoom, aspect, q } = view, far = Math.abs(z);
    // Leave room for the words, except while travelling: then the core has to be in the middle.
    const lift = liftOf(aspect) * (1 - smooth(0.02, 0.32, far)), room = roomOf(aspect), tan = 0.42;
    const cam = orbit({ yaw: view.yaw, pitch: view.pitch, dist: this.frame * room / tan / zoom, aspect, fov: 2 * Math.atan(tan) });
    const lens = [tan, aspect, lift, this.frame], dive = smooth(0.08, 0.5, z), foamy = smooth(0.28, 0.56, z);

    this.shown = { lift, size: zoom / room };

    // The cloud and the foam are drawn at about half size, but nearer to full
    // size when the atom is small. They use a corner of a full-size target.
    if (!this.cloud || this.cloud.w !== view.w || this.cloud.h !== view.h) {
      if (this.cloud) { this.cloud.dispose(); this.foam.dispose(); }
      this.cloud = G.target(view.w, view.h); this.foam = G.target(view.w, view.h, { fmt: 'rg16f' });
    }
    const size = lerp([0.32, 0.48, 0.58][q] * (1 - 0.15 * smooth(0.02, 0.3, z)), 1, smooth(-0.1, -0.4, z)), w = Math.ceil(view.w * size), h = Math.ceil(view.h * size);
    const thin = lerp(0.25, [0.3, 0.42, 0.5][q], smooth(0, 0.12, z)), fw = Math.ceil(view.w * thin), fh = Math.ceil(view.h * thin);

    if (this.quiver - this.foamed > (z > 0 ? 0 : 0.015)) { this.foamed = this.quiver; this.sheet.update(this.vacuum.at(this.quiver)); }
    this.swing.update(this.swings);
    this.sparkMesh.update('aSpark', this.sparks);

    G.pass(this.pFoam, { fb: this.foam.fb, w: fw, h: fh }, { uSheet: this.sheet, uLens: lens, uDepth: Math.log2(zoom) + 6, uFine: smooth(0, 0.12, z), uSway: [view.yaw, -view.pitch] });
    const U = this.shapes();
    G.pass(this.pCloud, { fb: this.cloud.fb, w, h }, {
      uEye: cam.eye, uRight: cam.right, uUp: cam.up, uFwd: cam.fwd, uLens: lens, uBound: this.edge(),
      uS: U.s, uP: U.p, uD: U.d, uF: U.f, uFx: U.fx, uSteps: foamy >= 1 ? 0 : [22, 36, 56][q], uSoft: smooth(-0.05, -0.45, z),
    });

    const light = new Float32Array(16), tint = new Float32Array(8);
    this.photons.forEach((f, i) => {
      const front = f.speed * f.age, on = smooth(0, 0.06, f.age) * smooth(f.far + 0.5, f.far - 0.05, front - 0.16);
      light.set([f.x, f.y, front, on], i * 4); tint.set([f.hue, 0.16 - 0.025 * f.hue], i * 2);
    });
    // The molecule that we came from: straight above, on its way out of the frame.
    const leave = smooth(-0.62, -0.2, z), up = 2.25 * zoom * (1 + 0.9 * leave);
    G.pass(this.pPicture, view.target, {
      uCloud: this.cloud, uCloudPx: [1 / view.w, 1 / view.h], uUsed: [w / view.w, h / view.h, fw / view.w, fh / view.h], uFoam: this.foam, uSwing: this.swing, uHead: (this.head + 0.5 + this.spent * RATE) / SWINGS, uSpeed: C_OUT, uNow: this.now,
      uLens: lens, uNeighbour: [-0.35 * zoom * (1 + 3 * leave), up, 2.4 * zoom, 1 - smooth(-0.4, -0.2, z)], uRight: cam.right, uUp: cam.up, uZoom: this.shown.size,
      uDive: dive, uFoamy: foamy, uCore: (1 - smooth(0.25, 0.5, z)) * smooth(-0.75, -0.3, z), uPx: 3.2 / view.h, uPhoton: light, uTint: tint, uPhotons: this.photons.length, uAglow: this.aglow,
    });
    const amount = (1 - 0.75 * foamy) * smooth(-0.45, -0.1, z);
    if (amount > 0) this.sparkMesh.draw(this.pSparks, view.target, { uVP: cam.VP, uNow: this.now, uScale: lift, uSize: Math.max(2.2, view.h / 300), uAmount: amount * 0.7 }, { state: { blend: 'add' } });
  },

  /* ------------------------------------------------------- touch and words */

  pointer(e) {
    if (e.type !== 'tap') return false;
    const { lift, size } = this.shown;
    this.shine([e.x * e.aspect / size, (e.y - lift) / size]);
    return true;
  },

  labels(view) {
    const a = 1 - smooth(0.1, 0.25, Math.abs(view.z)), lift = liftOf(view.aspect) * (1 - smooth(0.02, 0.32, Math.abs(view.z)));
    return a > 0 ? [{ x: 0.012 / view.aspect, y: lift, text: 'the core, one proton', a: a * 0.85 }] : [];
  },

  readout() {
    const p = this.pulse, s = this.shell;
    if (p) {
      const lo = p.up ? p.a : p.b, hi = p.up ? p.b : p.a, nm = lightOf(lo, hi), light = `${colourOf(nm)} light at ${Math.round(nm).toLocaleString('en')} nm`;
      if (p.held) return `In levels ${lo.n} and ${hi.n} at once, so the cloud swings`;
      return p.up && !p.back ? `Taking in ${light}, going up to level ${hi.n}` : `Electron in level ${hi.n}, giving out ${light}`;
    }
    if (s.n === 1) return 'Level 1, as calm as it gets';
    if (s.name === '2s') return 'Level 2, with no quick way down';
    const size = (3 * s.n * s.n - s.l * (s.l + 1)) * BOHR;
    return `Level ${s.n}, about ${(size / 10).toFixed(1)} millionths of a mm wide`;
  },
  /* How many metres the whole picture spans at zoom 1. */
  wide() { const { w, h } = SFS.engine; return 2 * this.frame * roomOf(w / h) * (w / h) * BOHR * 1e-10; },
});
})();
