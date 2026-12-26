/* A star explodes.
 *
 * WHAT IS SIMULATED. The gas is a real compressible fluid. The Euler equations
 * (mass, momentum and energy, gamma = 5/3) are solved in three dimensions on a
 * grid of 64, 80 or 96 cells a side, on the graphics card. The method is a
 * finite-volume one: each step sweeps the three directions in turn, rebuilds
 * the gas at every cell face from limited slopes (MUSCL-Hancock) and works out
 * what flows through the face with the HLLC Riemann solver, falling back to
 * plain HLL next to strong shocks, where HLLC grows false spikes. So the outer
 * shock, the reverse shock, the Rayleigh-Taylor fingers between them and the
 * shredding of dense clouds all come out of the equations; nobody drew them.
 *
 * The grid grows with the blast until it fills the picture, so the young
 * remnant is as finely resolved as the old one. Its growth follows the analytic
 * blast radius of Truelove & McKee (1999); the gas is free to do otherwise.
 *
 * The gas carries labels with it: how much of it is oxygen from the star, and
 * where it began. The fine threads are a noise pattern looked up at the place
 * where each piece of gas *began*, so the real flow has stretched and folded
 * them. Each thread is a thin glowing sheet, seen brightest edge on, which is
 * also why the threads of real remnants shine.
 *
 * UNITS. 10 solar masses thrown out with 10^44 joules (10^51 erg) into gas of
 * some 140 atoms per cubic centimetre. One unit of length is 6 light-years, one
 * of time 562 years.
 *
 * WHAT IS SIMPLIFIED. The gas cools about a hundred times faster than it really
 * would, so that its shells come out thin on a grid this coarse, and stops at
 * 150,000 degrees. Brightness and colour follow density, temperature and the
 * oxygen label by simple rules, not by atomic physics. Most of what the star
 * throws out is labelled oxygen here; a real one throws out more hydrogen and
 * helium than oxygen. The show runs through the first centuries faster than the
 * later ones. There are no magnetic fields. The dense clump at the focal point
 * is held together by a fixed pull that stands in for its own gravity, and as
 * its heart is smaller than a few grid cells, that heart (dust, bright rim,
 * warm glow) is drawn, not simulated. So are the star and the flash.
 */
(() => {
'use strict';
const { clamp, lerp, smooth } = SFS.math;

const GRID = [64, 80, 96];            // cells a side, by quality tier
const TILES = 12;                     // slices of the grid in one row of the atlas
const NOISE_N = 64, LACE_N = 96;
const FOCUS = [0.2, 0.03, 0.24];      // the clump that becomes the next scene
const YEARS = 562;                    // years in one unit of time

// The main blast: ejected mass, energy, and the size and age it starts with.
const MAIN = { mass: 0.343, energy: 0.168, size: 0.175, age: 0.145 };
const EXTRA = { mass: 0.1, energy: 0.06, size: 0.1 };
const SMALLEST = 0.26;                // half-width of the grid when the blast begins

// The show, in seconds.
const SWELL = 1.5, BOOM = 2.5, FADE = 72, CYCLE = 79, LEAVE = 0.7;
const PACE = 40;                      // most steps of the gas in one second

/* Radius of the outer shock at time t for a blast into even gas
 * (Truelove & McKee 1999, uniform ejecta). */
const shock = t => 0.7 * (t < 0.495 ? 2.01 * t * (1 + 1.72 * t ** 1.5) ** (-2 / 3) : (1.42 * t - 0.254) ** 0.4);

/* ---------------------------------------------------------------- shaders */

/* The 3D grid lies in 2D textures, slice beside slice. Three of them hold
 *   A: density, velocity xyz
 *   B: pressure, oxygen share, reached by a blast?, shock nearby?
 *   C: where the gas began xyz, unused */
const ATLAS = `
uniform int uN;
const int TX = ${TILES};
const float AMBIENT_P = 2e-4;
ivec2 cell(ivec3 c){ c = clamp(c, ivec3(0), ivec3(uN - 1)); return c.xy + uN * ivec2(c.z % TX, c.z / TX); }
ivec3 here(){ ivec2 p = ivec2(gl_FragCoord.xy), t = p / uN; return ivec3(p - t * uN, t.x + t.y * TX); }
vec3 centre(ivec3 c){ return (vec3(c) + .5) * 2. / float(uN) - 1.; }
// The label for where gas began is pushed outwards a little, so that gas from
// near the middle, which spreads the most, still has pattern to show.
vec3 origin(vec3 r){ return r * (1. + .6 / max(length(r), .05)); }
`;

const SWEEP = ATLAS + `
uniform sampler2D uS[3]; uniform sampler3D uAmb;
uniform vec3 uAxis, uFocus;
uniform float uK;      // time step / cell size
uniform float uShrink; // old grid scale / new grid scale
uniform float uAdot;   // speed of the grid's edge
uniform float uFastest, uScale, uDt, uCool; uniform bool uLast;
const float G = 5. / 3.;
struct Gas { vec4 a, b, c; };

vec4 getB(ivec3 i){ return texelFetch(uS[1], cell(i), 0); }
Gas get(ivec3 i, vec4 b){
  ivec2 p = cell(i); Gas g = Gas(texelFetch(uS[0], p, 0), b, texelFetch(uS[2], p, 0));
  g.a.x = max(g.a.x, .004); g.b.x = max(g.b.x, 4e-6); return g;
}
// Limited slopes: minmod is the safest, monotonised central the sharpest.
float minmod(float a, float b){ return .5 * (sign(a) + sign(b)) * min(abs(a), abs(b)); }
vec4 central(vec4 a, vec4 b){ return .5 * (sign(a) + sign(b)) * min(min(2. * abs(a), 2. * abs(b)), .5 * abs(a + b)); }

// The gas at the two faces of cell m, half a step ahead in time.
void faces(Gas l, Gas m, Gas r, float w, out Gas lo, out Gas hi){
  vec4 da = central(m.a - l.a, r.a - m.a), db = central(m.b - l.b, r.b - m.b), dc = central(m.c - l.c, r.c - m.c);
  da.x = minmod(m.a.x - l.a.x, r.a.x - m.a.x); db.x = minmod(m.b.x - l.b.x, r.b.x - m.b.x);
  float u = dot(m.a.yzw, uAxis) - w, du = dot(da.yzw, uAxis), k = .5 * uK;
  vec4 ta = u * da, tb = u * db;
  ta.x += m.a.x * du; ta.yzw += uAxis * db.x / m.a.x; tb.x += G * m.b.x * du;
  vec4 a = m.a - k * ta, b = m.b - k * tb, c = m.c - k * u * dc;
  lo = Gas(a - .5 * da, b - .5 * db, c - .5 * dc); hi = Gas(a + .5 * da, b + .5 * db, c + .5 * dc);
  lo.a.x = max(lo.a.x, .3 * m.a.x); hi.a.x = max(hi.a.x, .3 * m.a.x);
  lo.b.x = max(lo.b.x, .3 * m.b.x); hi.b.x = max(hi.b.x, .3 * m.b.x);
}

// What passes through a face that itself moves at speed w: mass and momentum,
// energy, and the labels, which simply ride with the mass.
void flux(Gas L, Gas R, float w, out vec4 Fm, out float Fe, out vec4 Fb, out vec4 Fc){
  vec3 vl = L.a.yzw - w * uAxis, vr = R.a.yzw - w * uAxis;
  float ul = dot(vl, uAxis), ur = dot(vr, uAxis), pl = L.b.x, pr = R.b.x, rl = L.a.x, rr = R.a.x;
  float cl = sqrt(G * pl / rl), cr = sqrt(G * pr / rr), sl = min(ul - cl, ur - cr), sr = max(ul + cl, ur + cr);
  float ml = rl * (sl - ul), mr = rr * (sr - ur), sm = (pr - pl + ul * ml - ur * mr) / min(ml - mr, -1e-9);
  bool left = sm >= 0.;
  vec3 v = left ? vl : vr; float u = left ? ul : ur, p = left ? pl : pr, r = left ? rl : rr, s = left ? sl : sr;
  float e = p / (G - 1.) + .5 * r * dot(v, v);
  Fm = vec4(r * u, r * u * v + p * uAxis); Fe = u * (e + p);
  if (left ? sl < 0. : sr > 0.){
    float k = r * (s - u) / (s - sm);
    Fm += s * (vec4(k, k * (v + (sm - u) * uAxis)) - vec4(r, r * v));
    Fe += s * (k * (e / r + (sm - u) * (sm + p / (r * (s - u)))) - e);
  }
  float smoothness = smoothstep(.45, .15, max(L.b.w, R.b.w));
  if (smoothness < 1. && sl < 0. && sr > 0.){
    float el = pl / (G - 1.) + .5 * rl * dot(vl, vl), er = pr / (G - 1.) + .5 * rr * dot(vr, vr), n = 1. / (sr - sl);
    vec4 Ul = vec4(rl, rl * vl), Ur = vec4(rr, rr * vr);
    Fm = mix(n * (sr * (ul * Ul + vec4(0., pl * uAxis)) - sl * (ur * Ur + vec4(0., pr * uAxis)) + sl * sr * (Ur - Ul)), Fm, smoothness);
    Fe = mix(n * (sr * ul * (el + pl) - sl * ur * (er + pr) + sl * sr * (er - el)), Fe, smoothness);
  }
  Fe += w * dot(Fm.yzw, uAxis) + .5 * w * w * Fm.x; Fm.yzw += w * uAxis * Fm.x;
  Fb = Fm.x * (Fm.x > 0. ? L.b : R.b); Fc = Fm.x * (Fm.x > 0. ? L.c : R.c);
}

void main(){
  ivec3 i = here(), d = ivec3(uAxis); if (i.z >= uN) discard;
  float h = 2. / float(uN), x = dot(vec3(i), uAxis) * h - 1.;
  vec4 b0 = getB(i - 2 * d), b1 = getB(i - d), b2 = getB(i), b3 = getB(i + d), b4 = getB(i + 2 * d);
  // At first most of the grid holds gas that nothing has reached. It stays as it was.
  vec4 most = max(max(b0, b1), max(b2, max(b3, b4)));
  if (most.z == 0. && most.x < 1.1 * AMBIENT_P){
    vec3 R = centre(i) * uScale;
    o = vec4(texture(uAmb, R * .5 + .5).x, 0., 0., 0.); o1 = vec4(AMBIENT_P, 0., 0., 0.); o2 = vec4(origin(R), 0.);
    return;
  }
  Gas g0 = get(i - 2 * d, b0), g1 = get(i - d, b1), g = get(i, b2), g3 = get(i + d, b3), g4 = get(i + 2 * d, b4), lo1, hi1, lo2, hi2, lo3, hi3;
  faces(g0, g1, g, uAdot * (x - .5 * h), lo1, hi1);
  faces(g1, g, g3, uAdot * (x + .5 * h), lo2, hi2);
  faces(g, g3, g4, uAdot * (x + 1.5 * h), lo3, hi3);
  vec4 Fm0, Fm1, Fb0, Fb1, Fc0, Fc1; float Fe0, Fe1;
  flux(hi1, lo2, uAdot * x, Fm0, Fe0, Fb0, Fc0);
  flux(hi2, lo3, uAdot * (x + h), Fm1, Fe1, Fb1, Fc1);

  float r = g.a.x;
  vec4 U = (vec4(r, r * g.a.yzw) - uK * (Fm1 - Fm0)) * uShrink;
  float E = (g.b.x / (G - 1.) + .5 * r * dot(g.a.yzw, g.a.yzw) - uK * (Fe1 - Fe0)) * uShrink;
  vec4 B = (r * g.b - uK * (Fb1 - Fb0)) * uShrink, C = (r * g.c - uK * (Fc1 - Fc0)) * uShrink;
  r = max(U.x, .004); B /= r; C /= r;
  vec3 v = U.yzw / r;
  float p = max((G - 1.) * (E - .5 * r * dot(v, v)), max(r * 1e-5, 4e-6));
  B.w = max(.7 * B.w, max(abs(g3.b.x - g.b.x), abs(g.b.x - g1.b.x)) / (g.b.x + min(g1.b.x, g3.b.x)));

  if (uLast){
    vec3 R = centre(i) * uScale;
    float T = p / r, loss = uCool * r * sqrt(T) * smoothstep(.0004, .002, T) / (1. + 40. * T);
    if (T > 2e-4) p = r * max(T - min(loss * uDt, .35 * T), 2e-4);
    // The clump holds itself together.
    vec3 pull = uFocus - R; float q = dot(pull, pull);
    v += uDt * 24. * pull * exp(-q / .012);
    v *= 1. - min(.9, uDt * 6. * exp(-q / .003));
    B.z = max(B.z, smoothstep(20., 60., p / AMBIENT_P));
    if (B.z < .02){ r = texture(uAmb, R * .5 + .5).x; v = vec3(0.); p = AMBIENT_P; B = vec4(0.); C = vec4(origin(R), 0.); }
  }
  // Nothing may outrun the time step.
  float c = sqrt(G * p / r), c1 = min(c, uFastest * .8); p *= c1 * c1 / (c * c);
  v *= min(1., uFastest * 1.4 / max(length(v), 1e-6));
  B.x = p;
  o = vec4(min(r, 900.), v); o1 = B; o2 = C;
}`;

/* Put a ball of ejecta into the gas, faster towards its edge, as clumpy as real
 * ejecta are and with its oxygen in plumes. */
const INJECT = ATLAS + `
uniform sampler2D uS[3]; uniform sampler3D uAmb, uNoise; uniform vec4 uBall; uniform float uScale, uDensity, uSpeed, uSeed; uniform bool uFresh;
void main(){
  ivec3 i = here(); if (i.z >= uN) discard;
  vec3 R = centre(i) * uScale; ivec2 p = ivec2(gl_FragCoord.xy);
  o = uFresh ? vec4(texture(uAmb, R * .5 + .5).x, 0., 0., 0.) : texelFetch(uS[0], p, 0);
  o1 = uFresh ? vec4(AMBIENT_P, 0., 0., 0.) : texelFetch(uS[1], p, 0);
  o2 = uFresh ? vec4(origin(R), 0.) : texelFetch(uS[2], p, 0);
  vec3 D = R - uBall.xyz; float l = length(D), k = l / uBall.w, in_ = smoothstep(1.06, .94, k);
  if (in_ <= 0.) return;
  vec3 dir = D / max(l, 1e-5);
  vec4 n = texture(uNoise, dir * .62 + D / uBall.w * .16 + uSeed), n2 = texture(uNoise, D / uBall.w * .55 + uSeed * 1.7);
  float rho = uDensity * exp(1.1 * n.x + .55 * n2.x);
  o = mix(o, vec4(rho, dir * uSpeed * k * (1. + .22 * n.y)), in_);
  o1 = mix(o1, vec4(rho * .002, smoothstep(-.75, -.15, n.z + .5 * n2.y), 1., 0.), in_);
  // A later blast folds the pattern that is already there, so there is no seam.
  o2 = uFresh ? mix(o2, vec4(dir * (.6 + uBall.w) * k, 0.), in_) : o2 + in_ * vec4(dir * 1.2 * k * (1. - k), 0.);
}`;

/* Copy the gas onto a larger grid. */
const REGRID = ATLAS + `
uniform sampler2D uS[3]; uniform sampler3D uAmb; uniform float uOld, uScale;
void main(){
  ivec3 i = here(); if (i.z >= uN) discard;
  vec3 R = centre(i) * uScale, x = R / uOld;
  o = vec4(texture(uAmb, R * .5 + .5).x, 0., 0., 0.); o1 = vec4(AMBIENT_P, 0., 0., 0.); o2 = vec4(origin(R), 0.);
  if (max(abs(x.x), max(abs(x.y), abs(x.z))) >= 1.) return;
  vec3 p = (x * .5 + .5) * float(uN) - .5, f = fract(p); ivec3 b = ivec3(floor(p));
  o = o1 = o2 = vec4(0.);
  for (int n = 0; n < 8; n++){
    ivec3 c = ivec3(n & 1, (n >> 1) & 1, n >> 2); vec3 w = mix(1. - f, f, vec3(c)); float k = w.x * w.y * w.z; ivec2 q = cell(b + c);
    o += k * texelFetch(uS[0], q, 0); o1 += k * texelFetch(uS[1], q, 0); o2 += k * texelFetch(uS[2], q, 0);
  }
}`;

/* Four smooth noises that repeat, one in each channel. */
const NOISE = `
uniform float uK;
float smoothNoise(vec3 p, float period, float seed){
  vec3 i = floor(p), f = fract(p), u = f*f*f*(f*(f*6.-15.)+10.); float v[8];
  for (int k = 0; k < 8; k++){ vec3 c = vec3(k & 1, (k >> 1) & 1, k >> 2); v[k] = dot(hash33(mod(i + c, period) + seed) * 2. - 1., f - c); }
  return mix(mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y), mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z);
}
void main(){
  vec3 p = vec3(uv, uK); vec4 n;
  for (int c = 0; c < 4; c++){ float s = 13.7 * float(c + 1); n[c] = 1.5 * smoothNoise(p * 4., 4., s) + .7 * smoothNoise(p * 8. + .37, 8., s + 91.); }
  o = n;
}`;

/* The same with finer noise folded into it: one lookup gives four octaves. */
const LACE = `
uniform float uK; uniform sampler3D uNoise;
void main(){ vec3 p = vec3(uv, uK); vec4 a = texture(uNoise, p); o = a + .38 * texture(uNoise, p * 3. + .11 * a.yzw); }`;

/* The gas around the star before it explodes: density, glow, hue. */
const AMBIENT = `
uniform float uK, uLumps, uSeed; uniform sampler3D uNoise; uniform vec3 uFocus;
void main(){
  vec3 R = vec3(uv, uK) * 2. - 1.; float l = length(R), f = length(R - uFocus) / .055;
  vec4 a = texture(uNoise, R * .23 + uSeed), b = texture(uNoise, R * .47 + a.yzw * .06 + uSeed * 2.3), c = texture(uNoise, R * 1.1 + b.yzw * .05 + uSeed * 3.1);
  float rho = exp(uLumps * (1.9 * (a.x * 1.1 + .36 - 1.28 * abs(b.x) + .17 - .8 * abs(c.x)) - uLumps * .35));
  // denser on one side, so that the blast breaks out on the other
  rho *= exp(uLumps * 1.1 * dot(R, normalize(vec3(-.7, -.5, .1) + sin(uSeed * vec3(5., 7., 3.)) * .6)));
  // the star's wind has swept a hollow around it
  rho *= mix(.35, 1., smoothstep(.16, .2, l)) + .9 * exp(-pow((l - .2) / .03, 2.));
  // threads of dense cloud run where two noises are both near zero
  vec4 k = texture(uNoise, R * .36 + a.zxy * .05 + uSeed * 5.1); float knot = .5 + .5 * c.w;
  rho += uLumps * 22. * knot * smoothstep(0., .055, .036 * (.5 + knot) - k.x * k.x - k.y * k.y) * smoothstep(.2, .34, l);
  rho += 45. * exp(-f * f);
  o = vec4(rho, smoothstep(-.7, .9, a.w + .5 * b.z), smoothstep(-.1, .7, b.w + .3 * c.w), 1.);
}`;

/* Turn the gas into light: one slice of the two volumes that the eye looks
 * through. uMix blends the last two states, so that motion is smooth however
 * seldom the gas is advanced. */
const LOOK = ATLAS + `
uniform sampler2D uThen[3], uNow[3]; uniform int uZ; uniform float uMix, uThin;
void main(){
  ivec3 i = ivec3(ivec2(gl_FragCoord.xy), uZ); ivec2 p = cell(i);
  vec4 a = mix(texelFetch(uThen[0], p, 0), texelFetch(uNow[0], p, 0), uMix);
  vec4 b = mix(texelFetch(uThen[1], p, 0), texelFetch(uNow[1], p, 0), uMix);
  vec4 c = mix(texelFetch(uThen[2], p, 0), texelFetch(uNow[2], p, 0), uMix);
  float rho = a.x, T = b.x / rho, ox = b.y, warm = smoothstep(3e-4, 4e-3, T);
  float hydrogen = 1.25 * rho / (1. + rho / 7.) * smoothstep(.3, 3., rho) / (1. + T / .02) * (1. - ox);
  // Fresh ejecta glow teal; so does swept-up gas while it is still hot.
  float oxygen = uThin * pow(rho, .75) * smoothstep(.015, .5, rho * uThin) / (1. + T / .15) * smoothstep(.03, .5, ox) + .5 * warm * hydrogen;
  float hot = .5 * rho * smoothstep(2., 9., rho) * smoothstep(.004, .03, T);
  // How far apart neighbouring gas began: much, where it is squeezed thin.
  vec3 dx = texelFetch(uNow[2], cell(i + ivec3(1, 0, 0)), 0).xyz - c.xyz, dy = texelFetch(uNow[2], cell(i + ivec3(0, 1, 0)), 0).xyz - c.xyz, dz = texelFetch(uNow[2], cell(i + ivec3(0, 0, 1)), 0).xyz - c.xyz;
  o = vec4(c.xyz, exp(-16. * max(dot(dx, dx), max(dot(dy, dy), dot(dz, dz)))));
  // The last number is how surely a blast has been here (0 to 1), and beyond
  // that how much of the gas is ejected oxygen (1 to 2).
  o1 = vec4(vec3(oxygen, hydrogen * (1. - .7 * warm), hot) * b.z, b.z + ox);
}`;

const EYE = `
uniform vec3 uEye, uFwd, uRight, uUp; uniform vec2 uTan;
vec3 ray(){ vec2 p = uv * 2. - 1.; return normalize(uFwd + uRight * p.x * uTan.x + uUp * p.y * uTan.y); }
`;

const VIEW = EYE + `
uniform sampler3D uMap, uGlow, uAmb, uLace; uniform vec3 uFocus; uniform vec2 uEcho;
uniform float uScale, uGain, uAround, uStar, uFine, uSpread, uStep, uWarm, uTurn, uPressed;
uniform float uPixel; // how much wider a pixel gets with distance
uniform float uCells; // grid cells in one unit of length

vec4 look(sampler3D s, vec3 p){ return textureLod(s, p, 0.); } // no gradients inside loops

/* A thin sheet that glows where phi = 0. This is its brightness averaged along
 * the way from one sample to the next, worked out exactly for an even change of
 * phi, so that a few dozen samples show sheets far thinner than their spacing. */
float rise(float x){ return x / sqrt(1. + x * x); }
float sheet(float a, float b, float w){
  float d = b - a, m = .5 * (a + b) / w;
  return abs(d) < .02 * w ? inversesqrt((1. + m * m) * (1. + m * m) * (1. + m * m)) : w * (rise(b / w) - rise(a / w)) / d;
}
float asinh1(float x){ return sign(x) * log(abs(x) + sqrt(x * x + 1.)); }
float sinh1(float x){ return .5 * (exp(x) - exp(-x)); }

/* The heart of the clump: colour and what it lets through. */
const float HEART = .062;
vec4 heart(vec3 rd){
  vec3 q = (uEye - uFocus) / HEART; float b = dot(q, rd), d = b * b - dot(q, q) + 3.2;
  if (d <= 0. || b > 0.) return vec4(0., 0., 0., 1.);
  d = sqrt(d); const int N = 24; float ds = 2. * d / float(N), T = 1., last = 0.; vec3 col = vec3(0.), star = normalize(-uFocus);
  const mat3 tilt = mat3(.88, .32, -.35, -.40, .89, -.19, .25, .31, .92);
  for (int i = 0; i < N; i++){
    vec3 l = q + rd * (ds * (float(i) + .5) - b - d), m = tilt * l; float r2 = dot(l, l);
    m.xz = rot(uTurn + 1.5 * log(length(m.xz) + .3)) * m.xz; // wound up, like all that turns
    vec4 n = look(uLace, m * vec3(.20, .42, .20) + .31), n2 = look(uLace, m * vec3(1.1, 1.9, 1.1) + n.xyz * .05);
    float depth = 1. - length(m * vec3(1., 1.6, 1.)) + .5 * n.x + .14 * n2.x, dust = smoothstep(0., .6, depth) * mix(.3, 1., uPressed);
    float side = .5 + .5 * dot(normalize(l), star), facing = max(-dot(normalize(l), rd), 0.); // the side towards us would hide the inside
    float rim = (1. - .8 * facing) * sheet(i == 0 ? depth : last, depth, .05) * smoothstep(-.5, .5, n2.z + n.w); last = depth;
    float mist = depth < 0. ? exp(depth * 3.) : 0.;
    vec3 j = mix(.2, 1., uPressed) * (mix(HYDROGEN, OXYGEN, smoothstep(-.4, .5, n.y)) * rim * (.5 + 4. * side * side) + OXYGEN * mist * .12 * (.2 + side));
    j += uWarm * vec3(1., .40, .09) * (.13 / (r2 + .05) * dust * smoothstep(-.2, .6, n2.y + .6 * n.z) + 6. * exp(-r2 * 70.));
    col += T * j * ds; T *= exp(-dust * (4. + 13. * dust * smoothstep(-.5, .6, n2.x + n.w)) * smoothstep(-.03, .12, r2) * ds);
  }
  float edge = smoothstep(0., .8, d);
  return vec4(col * edge, mix(1., T, edge));
}

void main(){
  vec3 rd = ray();
  float b = dot(uEye, rd), d = b * b - dot(uEye, uEye) + 1.;
  o = vec4(0., 0., 0., 1.);
  if (d <= 0.) return;
  // Gas right in front of the eye is left out: it would only be a blur.
  float tf = dot(uFocus - uEye, rd), t0 = max(-b - sqrt(d), .08 * tf), t1 = sqrt(d) - b; if (t1 <= t0) return;
  // The samples lie on fixed surfaces around the focal point, closest there.
  float k0 = ceil(asinh1((t0 - tf) / uSpread) / uStep), k1 = asinh1((t1 - tf) / uSpread) / uStep;
  vec4 seed = heart(rd), glow0 = vec4(0.), phi0 = vec4(0.);
  vec3 col = vec3(0.); vec2 gas = vec2(0.);
  float T = 1., last = t0, cloud0 = -3., wisp0 = 0., bubble0 = 0.; bool passed = false, known0 = false;
  for (float k = k0; k < k1 && T > .02; k++){
    float t = tf + uSpread * sinh1(k * uStep), ds = t - last; last = t;
    if (!passed && k > 0.){ passed = true; col += T * seed.rgb * uGain; T *= seed.a; }
    vec3 r = uEye + rd * t, x = r / uScale; float R = length(r), fade = smoothstep(1., .84, R) * smoothstep(.08, .7, t / tf);
    vec4 glow = vec4(0.), phi = vec4(0.); bool known = false;
    if (max(abs(x.x), max(abs(x.y), abs(x.z))) < 1.){
      vec3 X = x * .5 + .5; glow = look(uGlow, X);
      if (glow.x + glow.y + glow0.x + glow0.y > .06){
        vec4 g = look(uMap, X), n = look(uLace, g.xyz * .9);
        // Where the pattern is squeezed too thin to follow, use it four times larger.
        if (g.w < .8) n = mix(look(uLace, g.xyz * .23 + .4), n, g.w / .8);
        phi = vec4(n.x, n.y, glow.w * 2. - 2.84 + .25 * n.z, min(glow.w, 1.) * 2. - 1.);
        if (uFine > .05 && t < 1.8 * tf) phi.xyz += uFine * look(uLace, g.xyz * 7. + n.zxy * .1).xyz * vec3(.12, .12, .08);
        known = true; if (!known0) phi0 = phi;
        vec4 A = .5 * (glow + glow0) * smoothstep(.7, 1.7, length(r - uFocus) / HEART);
        float w = mix(.036, .018, uFine), torn1 = smoothstep(-.2, .7, n.z), torn2 = smoothstep(-.2, .7, n.w);
        // A sheet thinner than a pixel is drawn a pixel wide and as much fainter,
        // or it would break up into beads.
        float steep = sqrt(-log(max(g.w, 1e-6)) / 16.) * uCells * mix(.9, 3., g.w), wide = length(vec2(w, uPixel * t * steep)), dim = w / wide;
        float sure = smoothstep(0., .3, g.w); // thinner still: show the average
        float s1 = mix(1.5 * w, dim * sheet(phi0.x, phi.x, wide), sure) * torn1, s2 = mix(1.5 * w, dim * sheet(phi0.y, phi.y, wide), sure) * torn2;
        float skin = sheet(phi0.z, phi.z, .10) * torn2, front = sheet(phi0.w, phi.w, .16);
        float v = T * ds * fade;
        gas += v * vec2(A.x * (.008 + 5. * s1 + 2.2 * skin), A.y * (.006 + 5. * s2 + (.8 + 1.3 * torn2) * (1. - .7 * uFine) * front));
        col += v * uGain * vec3(1., .64, .26) * (A.z * 9. * (s1 * torn2 + s2 * torn1) + 14. * (A.x + A.y) * s1 * s2);
        T *= exp(-.18 * (A.x + A.y) * ds * fade);
      }
    }
    // Gas that no blast has reached: dark threads, and by starlight a bubble.
    if (glow.w < .97 && uAround > 0. && (uStar > 0. || mod(k, 2.) < 1.)){
      vec4 am = look(uAmb, r * .5 + .5), n = look(uLace, r * 1.1);
      float step_ = uStar > 0. ? ds : 2. * ds, v = (1. - clamp(glow.w, 0., 1.)) * fade * uAround * step_;
      float q = am.x > 1.4 ? am.x + n.x * 2.5 : am.x, cloud = q - 4., light = .01 + uStar * .03 / (.04 + R * R) + uEcho.y * exp(-pow((R - uEcho.x) / .13, 2.));
      float wisp = n.y, bubble = R - .21 - .055 * n.z - .012 * n.x;
      vec3 j = mix(HYDROGEN, OXYGEN, am.z) * (am.y * (.08 + 3.6 * sheet(wisp0, wisp, .06)) + 1.8 * sheet(cloud0, cloud, .6)) * light;
      if (uStar > 0.) j += uStar * (mix(HYDROGEN, OXYGEN, smoothstep(-.3, .5, n.w)) * sheet(bubble0, bubble, .0035) * smoothstep(-.5, .4, n.w - n.y) * 2.8 + OXYGEN * .05 * smoothstep(.03, -.03, bubble));
      cloud0 = cloud; wisp0 = wisp; bubble0 = bubble;
      col += T * j * v; T *= exp(-7. * smoothstep(2.5, 11., q) * v);
    }
    phi0 = phi; glow0 = glow; known0 = known;
  }
  // Where one of the two colours leads, let it lead: their sum is a dull grey.
  gas = min(gas * sqrt(gas) * 1.9, 40.); // a little more contrast than the eye would see
  float share = gas.x / (gas.x + gas.y + 1e-4);
  gas *= mix(vec2(.62), vec2(1.12), smoothstep(vec2(.15), vec2(.6), vec2(share, 1. - share)));
  o = vec4(min(col + uGain * (OXYGEN * gas.x + HYDROGEN * gas.y), 60.), T);
}`;

/* The picture of the gas fills only a part of its texture. */
const PICTURE = `
uniform sampler2D uGas; uniform vec2 uPart;
vec4 gasAt(vec2 p){ return texture(uGas, clamp(p * uPart, vec2(0.), uPart - .5 / vec2(textureSize(uGas, 0)))); }
`;

/* Background, gas and the brilliant points on top, at full size. */
const FINISH = EYE + PICTURE + `
uniform sampler3D uLace; uniform float uAspect; uniform vec4 uLight[5]; uniform vec3 uTint[5];
void main(){
  vec3 rd = ray(); vec4 gas = gasAt(uv);
  vec4 n = texture(uLace, rd * .19 + .3), m = texture(uLace, rd * .47 + n.yzw * .06);
  float haze = smoothstep(-.7, 1.1, n.x + .5 * m.y);
  vec3 c = NIGHT * (.7 + .7 * haze) + mix(vec3(.013, .0035, .006), vec3(.0015, .010, .012), smoothstep(-.4, .5, n.z + .4 * m.x)) * haze * haze * (.5 + .8 * smoothstep(.1, -.3, abs(m.z) - .25));
  c += starfield(rd, 1.2) * (.45 + .5 * haze);
  // a few nearer stars with a soft glow
  vec3 p = rd * 17., i = floor(p), h = hash33(i + 5.);
  if (h.x > .955){ float r = length(fract(p) - .5 - (h.yzx - .5) * .4); c += mix(vec3(1., .74, .5), vec3(.6, .78, 1.), h.z) * (1.6 * exp(-r * r * 2600.) + .035 * exp(-r * 16.)) * (.3 + h.y); }
  c = c * gas.a + gas.rgb;
  for (int k = 0; k < 5; k++){
    vec4 L = uLight[k]; if (L.w <= 0.) continue; // screen place, size, power
    vec2 q = abs((uv * 2. - 1. - L.xy) * vec2(uAspect, 1.)) / L.z; float r2 = dot(q, q);
    float spikes = exp(-q.x * 9. - q.y * .55) + exp(-q.y * 9. - q.x * .55);
    c += uTint[k] * L.w * (14. * gas.a * exp(-r2 * 7.) + .35 * (.2 + .8 * gas.a) / ((1. + r2 * 3.) * (1. + r2 * .12)) + .8 * spikes) * (.3 + .7 * gasAt(L.xy * .5 + .5).a);
  }
  o = vec4(min(c, 60.), 1.);
}`;

/* A very small copy of the picture, to find out where the colours are:
 * teal in red, rose in green. */
const PROBE = PICTURE + `
uniform vec2 uCell;
void main(){
  vec3 c = vec3(0.); for (int i = 0; i < 9; i++) c += gasAt(uv + (vec2(i % 3, i / 3) - 1.) * .33 * uCell).rgb;
  c /= 9.; o = vec4(sat(2. * (c.g - 1.5 * c.r)), sat(1.2 * (c.r - 2. * c.g)), 0., 1.);
}`;
const PROBE_W = 24, PROBE_H = 16;

/* ------------------------------------------------------------------ scene */

const scene = SFS.scene({
  id: 'remnant', order: 2, span: 30, exposure: 1, bloom: 0.13,
  orbit: { yaw: 0.55, pitch: 0.22, drift: 0.03 },
  controls: [
    { type: 'button', id: 'burst', label: 'Set off a star', on: () => scene.restart(1) },
    { type: 'slider', id: 'lumps', label: 'How lumpy the gas is', min: 0, max: 1, step: 0.01, value: 0.6, format: v => Math.round(v * 100) + '%', on: v => { scene.lumps = v; } },
  ],
  lumps: 0.6, seed: 1, clock: 0, seenAt: { z: 0, zoom: 1 },

  async init(G) {
    this.G = G;
    const three = { outputs: 3 };
    this.P = {
      sweep: G.screen('remnant sweep', SWEEP, three), inject: G.screen('remnant inject', INJECT, three), regrid: G.screen('remnant regrid', REGRID, three),
      noise: G.screen('remnant noise', NOISE, { chunks: ['common', 'hash'] }), lace: G.screen('remnant lace', LACE), ambient: G.screen('remnant ambient', AMBIENT),
      look: G.screen('remnant look', LOOK, { outputs: 2 }), view: G.screen('remnant view', VIEW),
      finish: G.screen('remnant finish', FINISH, { chunks: ['common', 'hash', 'stars'] }), probe: G.screen('remnant probe', PROBE),
    };
    await SFS.breathe();
    this.noise = this.volume(NOISE_N, 1, 'repeat'); this.lace = this.volume(LACE_N, 1, 'repeat');
    this.fill(this.noise, this.P.noise, {}, k => ({ uK: (k + 0.5) / NOISE_N }));
    this.fill(this.lace, this.P.lace, { uNoise: this.noise }, k => ({ uK: (k + 0.5) / LACE_N }));
    this.probe = { target: G.target(PROBE_W, PROBE_H, { fmt: 'rgba8' }), buffer: G.gl.createBuffer(), sync: null, wait: 0, data: new Uint8Array(PROBE_W * PROBE_H * 4) };
    this.tags = [{ text: 'oxygen', channel: 0 }, { text: 'hydrogen', channel: 1 }].map(t => Object.assign(t, { x: 0, y: 0, a: 0, found: false }));
    await SFS.breathe();
    this.setUp();
  },

  /* A 3D texture (or several) that can be drawn into, slice by slice. */
  volume(n, count, wrap = 'clamp') {
    const G = this.G, gl = G.gl, texs = [], slices = [];
    for (let i = 0; i < count; i++) texs.push(G.texture3D(n, n, n, { fmt: 'rgba16f', wrap }));
    for (let k = 0; k < n; k++) {
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      texs.forEach((t, i) => gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, t.tex, 0, k));
      gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
      slices.push({ fb, w: n, h: n });
    }
    return { texs, slices, tex: texs[0].tex, target: gl.TEXTURE_3D, dispose() { texs.forEach(t => gl.deleteTexture(t.tex)); slices.forEach(s => gl.deleteFramebuffer(s.fb)); } };
  },
  fill(volume, program, shared, each) {
    volume.slices.forEach((s, k) => this.G.pass(program, s, k ? each(k) : Object.assign(each(k), shared)));
  },

  /* Fresh gas around a fresh star. The grid takes the size of the current tier. */
  setUp() {
    const G = this.G, n = GRID[SFS.engine.q];
    if (n !== this.n) {
      if (this.n) { this.gas.forEach(t => t.dispose()); this.around.dispose(); this.shown.dispose(); }
      this.n = n; this.rows = Math.ceil(n / TILES);
      // the state before, the state now, and two to work in
      this.gas = [0, 1, 2, 3].map(() => G.target(n * TILES, n * this.rows, { count: 3, filter: 'nearest' }));
      this.around = this.volume(n, 1); this.shown = this.volume(n, 2);
    }
    this.fill(this.around, this.P.ambient, { uNoise: this.noise, uLumps: this.lumps, uSeed: this.seed * 0.37, uFocus: FOCUS }, k => ({ uK: (k + 0.5) / n }));
    this.madeWith = this.lumps; this.lit = false; this.novae = []; this.leaving = 0;
  },
  renew(clock) { this.seed++; this.setUp(); this.clock = clock; },

  enter() { if (this.lit || this.clock > SWELL) this.renew(0); else this.clock = 0; },
  cue() { this.restart(0.6); },
  /* Begin the show again, `at` seconds in. If gas is glowing it fades first. A
   * star that is still on its way to the blast may simply carry on. */
  restart(at) {
    if (!this.lit && !this.leaving && this.clock < BOOM && this.madeWith === this.lumps) { this.clock = Math.max(this.clock, at); return; }
    this.returnTo = at; this.leaving = this.leaving || LEAVE;
  },

  /* ------------------------------------------------------------- the gas */

  blast(at, { mass, energy, size }, main) {
    const G = this.G, g = this.gas, fresh = !this.lit;
    const swap = () => { [g[1], g[2]] = [g[2], g[1]]; };
    if (fresh) this.now = { t: MAIN.age, scale: main ? SMALLEST : 1 };
    const room = Math.min(1, Math.max(...at.map(Math.abs)) + size * 1.5);
    if (this.now.scale < room) {
      G.pass(this.P.regrid, g[2], { uS: g[1].texs, uN: this.n, uAmb: this.around, uOld: this.now.scale, uScale: room }); swap();
      this.now.scale = room;
    }
    G.pass(this.P.inject, g[2], { uS: g[1].texs, uN: this.n, uAmb: this.around, uNoise: this.noise, uBall: [...at, size], uScale: this.now.scale, uFresh: +fresh, uDensity: mass / (4.19 * size ** 3), uSpeed: Math.sqrt(10 / 3 * energy / mass), uSeed: this.seed * 0.7 + this.novae.length * 0.21 }); swap();
    this.now = { t: main ? MAIN.age : this.now.t, scale: this.now.scale };
    this.then = this.now; this.past = g[1]; this.part = 1; this.lit = true;
    this.flash(at, main); this.plan();
  },
  flash(at, main) { this.novae.unshift({ at, main, born: this.clock }); this.novae.length = Math.min(this.novae.length, 3); },

  /* Seconds since the last star that a finger set off, or a long time. */
  sinceExtra() { const n = this.novae[0]; return n && !n.main ? this.clock - n.born : 99; },

  /* Choose the next time step: as long as the fastest gas allows. */
  plan() {
    const { t, scale } = this.now, speed = (shock(t + 1e-3) - shock(t)) / 1e-3, h = 2 / this.n;
    const fastest = Math.max(1.3 * speed, 1.3 * Math.exp(-this.sinceExtra() / 2)) + 0.35, dt = 0.65 * scale * h / fastest;
    const wider = Math.min(1, Math.max(scale, shock(t + dt) / 0.72));
    this.next = { t: t + dt, scale: wider, dt }; this.done = 0; this.flip = !this.flip;
  },
  /* A small piece of the next step: one row of the atlas in one of three
   * sweeps. The pieces are spread over the frames until the step is due. */
  piece() {
    const G = this.G, gl = G.gl, g = this.gas, n = this.n, i = Math.floor(this.done / this.rows), row = this.done % this.rows;
    const axis = this.flip ? 2 - i : i, [from, to] = [[1, 2], [2, 3], [3, 2]][i], { dt, scale, t } = this.next, old = this.now.scale;
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, row * n, n * TILES, n);
    G.pass(this.P.sweep, g[to], {
      uS: g[from].texs, uAmb: this.around, uN: n, uAxis: [+(axis === 0), +(axis === 1), +(axis === 2)], uFocus: FOCUS, uK: dt * n / (2 * old), uShrink: old / scale,
      uAdot: (scale - old) / dt, uFastest: 2 * old / (n * dt), uScale: scale, uDt: dt, uCool: lerp(0.12, 0.7, smooth(0.6, 1.5, t)), uLast: +(i === 2),
    });
    gl.disable(gl.SCISSOR_TEST);
    this.done++;
  },
  /* Let the gas flow for dt seconds of the show. Time runs fast at first and
   * ever slower as the remnant grows old, and never needs more than PACE steps
   * of the gas in a second. */
  flow(dt) {
    const all = 3 * this.rows, g = this.gas, age = Math.max(0, this.clock - BOOM);
    let left = dt * Math.min(0.85 / (5 + age) + 0.13 * Math.exp(-this.sinceExtra() / 1.5), PACE * this.next.dt);
    for (let steps = 0; steps < 4; steps++) {
      const span = this.now.t - this.then.t, go = span > 0 ? Math.min(1 - this.part, left / span) : 0;
      this.part += go; left -= go * span;
      if (span > 0) while (this.done < all && this.done < this.part * all) this.piece();
      if (this.part < 0.9999) return;
      while (this.done < all) this.piece();
      [g[0], g[1], g[2]] = [g[1], g[2], g[0]]; this.past = g[0];
      this.then = this.now; this.now = this.next; this.part = 0; this.plan();
    }
  },

  /* ------------------------------------------------------------ the show */

  step(dt) {
    const before = this.clock; this.clock += dt;
    if (this.leaving) {
      if (!this.lit) this.clock = before;     // nothing has gone off yet, and this star will not
      this.leaving -= dt; if (this.leaving <= 0) this.renew(this.returnTo);
    }
    else if (before < BOOM && this.clock >= BOOM) { this.blast([0, 0, 0], MAIN, true); SFS.sound('thump', { v: 1 }); }
    else if (this.clock > CYCLE) this.renew(0);
    else if (this.lit && this.now.t > 2.9) this.clock = Math.max(this.clock, FADE);
    if (this.lit) this.flow(dt);
    this.follow(dt);
  },

  /* The star itself, by turns a blue giant, a swollen one, a cinder, a new one. */
  star() {
    const c = this.clock, blue = [0.62, 0.78, 1], coming = Math.max(this.leaving ? 1 - this.leaving / LEAVE : 0, smooth(FADE + 2, CYCLE - 1, c));
    if (coming > 0 || c < SWELL) return { power: 0.8 * (c < SWELL && !this.leaving ? 1 : coming), size: 0.03, tint: blue };
    if (c > BOOM) return { power: 0.10 * smooth(BOOM + 1, BOOM + 4, c), size: 0.009, tint: blue };
    const swell = smooth(SWELL, 2.2, c), fall = smooth(2.25, 2.48, c);
    return { power: (0.8 - 0.35 * swell) * (1 - 0.9 * fall), size: 0.03 * (1 + 0.8 * swell) * (1 - 0.85 * fall), tint: [lerp(0.62, 1, swell), lerp(0.78, 0.62, swell), lerp(1, 0.4, swell)] };
  },

  camera(view) {
    const f = smooth(0, 0.4, view.z), dist = Math.max(2.7, 0.97 / (0.4228 * view.aspect)) / view.zoom;
    // Off the focal point the picture sits a little high, clear of the words.
    const cam = SFS.math.orbit({ yaw: view.yaw, pitch: view.pitch, dist, aspect: view.aspect, fov: 0.8, at: [FOCUS[0] * f, lerp(-0.09, FOCUS[1], f), FOCUS[2] * f] });
    return Object.assign(cam, { dist });
  },

  render(view) {
    this.seenAt = { z: view.z, zoom: view.zoom };
    const G = this.G, { z, calm, q } = view, c = this.clock, cam = this.camera(view), star = this.star();
    // The gas is drawn smaller than the picture and spread out smoothly at the
    // end, though never so small that a little screen loses the fine threads.
    // Close up, where it covers the whole screen, a little smaller still.
    const res = clamp(Math.sqrt([70e3, 100e3, 160e3][q] / (view.w * view.h)), [0.36, 0.43, 0.52][q], 1), w = Math.round(view.w * res), h = Math.round(view.h * res);
    if (!this.small || this.small.w !== w || this.small.h !== h) { if (this.small) this.small.dispose(); this.small = G.target(w, h); }
    const less = lerp(1, 0.86, smooth(0, 0.35, z)), part = { fb: this.small.fb, w: Math.round(w * less), h: Math.round(h * less) };
    this.used = [part.w / w, part.h / h];
    if (this.lit) this.fill(this.shown, this.P.look, { uThen: this.past.texs, uNow: this.gas[1].texs, uN: this.n, uMix: this.part, uThin: lerp(1.7, 3.6, smooth(0.6, 1.8, this.now.t)) }, k => ({ uZ: k }));

    const eye = { uEye: cam.eye, uFwd: cam.fwd, uRight: cam.right, uUp: cam.up, uTan: [cam.tanHalf * view.aspect, cam.tanHalf], uLace: this.lace };
    const gain = (this.leaving ? this.leaving / LEAVE : 1) * (1 - smooth(FADE, CYCLE - 1, c)), since = c - BOOM, scale = this.lit ? lerp(this.then.scale, this.now.scale, this.part) : 1e-6;
    // Samples along a ray: evenly spread from afar, gathered at the focal point when close.
    const spread = lerp(3, 0.2, smooth(0.05, 0.5, z)), samples = [28, 34, 46][q];
    const reach = Math.asinh(Math.min(cam.dist, 1) / spread) + Math.asinh(0.95 / spread);
    G.pass(this.P.view, part, Object.assign({
      uMap: this.shown.texs[0], uGlow: this.shown.texs[1], uAmb: this.around, uFocus: FOCUS,
      uScale: scale, uGain: 1.15 * gain,
      uAround: gain * (this.lit ? 1 : smooth(0, 0.6, c)), uStar: c < BOOM ? star.power : 0,
      uEcho: since > 0 ? [1.4 * since, (calm ? 0.2 : 0.6) * Math.exp(-since * 2.2)] : [0, 0],
      uSpread: spread, uStep: reach / samples, uPixel: 2 * cam.tanHalf / part.h, uCells: this.n / 2 / scale, uFine: smooth(0, 0.35, z),
      uTurn: c * 0.07, uWarm: smooth(3, 9, since) * lerp(1, 2.6, smooth(20, 50, since)), uPressed: since > 0 ? smooth(0.28, 0.42, shock(this.now.t)) : 0,
    }, eye));

    const lights = [], tints = [], add = (at, size, power, tint) => {
      const p = SFS.math.project(cam.VP, at);
      if (p.w > 0 && power > 0.003 && lights.length < 20) { lights.push(p.x, p.y, Math.max(size / (cam.tanHalf * p.w), 0.012), power); tints.push(...tint); }
    };
    add([0, 0, 0], star.size, star.power, star.tint);
    for (const n of this.novae) {
      const t = c - n.born, k = Math.exp(-t * 2.2);
      add(n.at, (0.07 + 0.10 * (1 - Math.exp(-t * 6))) * (n.main ? 1 : 0.6 / Math.sqrt(Math.max(1, view.zoom))), calm ? 0.8 * k : 2.5 * k + 6 * Math.exp(-t * 10), [1, 0.74 + 0.21 * k, 0.48 + 0.52 * k]);
    }
    while (lights.length < 20) { lights.push(0, 0, 1, 0); tints.push(0, 0, 0); }
    G.pass(this.P.finish, view.target, Object.assign({ uGas: this.small, uPart: this.used, uAspect: view.aspect, uLight: lights, uTint: tints }, eye));
    this.findColours();
  },

  /* ------------------------------------------------------ hands and words */

  pointer(e) {
    if (e.type !== 'tap') return false;
    // the point under the finger, as deep in the picture as its middle
    const { at, right, up, tanHalf, dist } = this.camera({ ...this.seenAt, yaw: this.orbit.yaw, pitch: this.orbit.pitch, aspect: e.aspect }), x = e.x * tanHalf * e.aspect * dist, y = e.y * tanHalf * dist;
    let p = [0, 1, 2].map(i => at[i] + right[i] * x + up[i] * y);
    p = SFS.math.scale(p, Math.min(1, 0.8 / Math.hypot(...p)));
    if (!this.leaving && this.clock < FADE) this.blast(p, EXTRA, false);
    else this.flash(p, false);
    SFS.sound('thump', { v: 0.7, x: e.x });
    return true;
  },

  /* Ask the graphics card now and then where the picture is teal and where it
   * is rose. The answer comes some frames later, so that nothing has to wait. */
  findColours() {
    const { G, probe } = this, gl = G.gl;
    if (probe.sync) {
      const state = gl.clientWaitSync(probe.sync, 0, 0);
      if (state !== gl.ALREADY_SIGNALED && state !== gl.CONDITION_SATISFIED) return;
      gl.deleteSync(probe.sync); probe.sync = null; probe.wait = 12;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, probe.buffer); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, probe.data); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      this.tags.forEach(t => this.aim(t));
    } else if (--probe.wait < 0 && this.lit) {
      G.pass(this.P.probe, probe.target, { uGas: this.small, uPart: this.used, uCell: [1 / PROBE_W, 1 / PROBE_H] });
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, probe.buffer); gl.bufferData(gl.PIXEL_PACK_BUFFER, probe.data.length, gl.STREAM_READ);
      gl.readPixels(0, 0, PROBE_W, PROBE_H, gl.RGBA, gl.UNSIGNED_BYTE, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      probe.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    }
  },
  /* Point a label at the strongest patch of its colour, near where it was. */
  aim(tag) {
    let best = 0.12;
    tag.found = false;
    for (let j = 5; j < PROBE_H - 1; j++) for (let i = 2; i < PROBE_W - 5; i++) {
      const x = (i + 0.5) / PROBE_W * 2 - 1, y = (j + 0.5) / PROBE_H * 2 - 1, other = this.tags[1 - tag.channel];
      if (Math.hypot(x, y) < 0.22 || (other.a > 0 && Math.hypot(x - other.toX, y - other.toY) < 0.3)) continue;
      const near = tag.a > 0 ? 0.6 + 0.8 * Math.exp(-14 * ((x - tag.toX) ** 2 + (y - tag.toY) ** 2)) : 1, score = this.probe.data[(j * PROBE_W + i) * 4 + tag.channel] / 255 * near;
      if (score > best) { best = score; tag.found = true; tag.nextX = x; tag.nextY = y; }
    }
    if (tag.found && (tag.a < 0.03 || Math.hypot(tag.nextX - tag.toX, tag.nextY - tag.toY) < 0.25)) { tag.toX = tag.nextX; tag.toY = tag.nextY; if (tag.a < 0.03) { tag.x = tag.toX; tag.y = tag.toY; } }
    else tag.found = false;
  },
  follow(dt) {
    const show = this.lit && !this.leaving && this.clock > BOOM + 4 && this.clock < FADE;
    for (const t of this.tags) {
      t.a = clamp(t.a + (show && t.found ? dt : -dt) / 0.8);
      const k = 1 - Math.exp(-dt * 2); t.x += ((t.toX ?? 0) - t.x) * k; t.y += ((t.toY ?? 0) - t.y) * k;
    }
  },
  labels(view) {
    const near = 1 - smooth(0.15, 0.25, Math.abs(view.z));
    return this.tags.filter(t => t.a * near > 0.01).map(t => ({ x: t.x, y: t.y, text: t.text, a: t.a * near }));
  },
  /* Tests only: wait for the graphics card, so that its work is timed fairly. */
  settle() { this.G.gl.finish(); },
  readout() {
    if (this.clock < BOOM) return 'A giant star near its end';
    const years = Math.round(lerp(this.then.t, this.now.t, this.part) * YEARS / 10) * 10;
    return `${years.toLocaleString('en-US')} years after the blast`;
  },
});
})();
