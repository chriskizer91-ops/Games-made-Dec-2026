/* Scene 6: one snow crystal, growing as it falls.
 *
 * WHAT IS SIMULATED. Growth from water vapour on a hexagonal lattice, by the
 * rules of Janko Gravner and David Griffeath, "Modeling snow crystal growth II"
 * (Physica D, 2008). Every cell holds a flag (ice or not), quasi-liquid mass
 * b, ice mass c and vapour d. In each step vapour spreads to the neighbours and
 * bounces off the ice; at the rim part of it freezes (kappa); a rim cell joins
 * the crystal when enough has gathered (beta, or alpha where the air near it is
 * depleted below theta), always if four neighbours are ice; and a little melts
 * back (mu, gamma). Nobody draws the branches: they appear because a tip that
 * sticks out reaches fresher air, grows faster, and sticks out further.
 *
 * The lattice is 1,024 cells across, but only one 30-degree wedge is computed.
 * The other eleven are its mirror images, which is exact for these rules when
 * the air is the same all round the crystal.
 *
 * THE AIR. Temperature and moisture follow a random path made from the seed.
 * They are turned into the numbers of the model by a table that follows the
 * diagram Ukichiro Nakaya measured in the 1930s: plates near -2 and -10 to -12
 * and below -20 degrees, stars and ferns near -15 when it is moist, plain plates
 * when it is dry. Changing the air changes how the next part grows, so the
 * ribs and side branches are a record of the way down.
 *
 * WHAT IS SIMPLIFIED. The table was tuned by eye, not derived, and warmer than
 * -2 degrees it stays as it is there. All the rules act in a single pass, so the
 * test for depleted air looks at the air just before the step. The model is
 * flat: near -5 degrees real crystals grow into needles and hollow columns,
 * which it cannot do, so there it makes small thick plates, thinner in the
 * middle, or short stout arms. Fresh vapour is supplied a set distance outside
 * the crystal, a stand-in for the wind of its fall, and the path is tied to the
 * size the crystal has reached rather than to the clock. The pace on screen is a
 * time lapse of uneven speed; the time in the readout comes from rough measured
 * growth speeds. Relief, bevels and thickness are exaggerated, the finest rings
 * follow the edge as it stood earlier but their strength is chosen for looks,
 * and the fine hexagon texture close up is drawn, not grown.
 */
(() => {
'use strict';

const { clamp, lerp, smooth, rng, perspective, orbit, project } = SFS.math;

const L = 512;                      // radius of the lattice in cells
const SW = L + 8, SH = L / 2 + 8;   // the wedge as a texture: cell (i, j) lies i steps along the arm and j steps at 60 degrees
const PAD = 16;                     // spare texels round the relief map, so that its smaller mip levels still meet at the seams
const MW = L + 2 * PAD, MH = Math.ceil(L * 0.4330127) + 2 * PAD;
const TICK = 8;                     // steps for which the air stays the same
const BLOCK = 8;                    // ticks between looks at the size of the crystal
const BESIDE = 24;                  // cells from the arm at which side branches are counted
const FULL = 450;                   // cells from the centre to the tip of a big star
const MM = 1.5 / FULL;              // millimetres per cell
const SIXTH = Math.PI / 3;
const FOV = 0.55, TAN = Math.tan(FOV / 2);
const LINGER = 40;                  // seconds a finished crystal hangs there
const LEAVE = 5;                    // seconds it takes to drift away

/* ------------------------------------------------- air -> growth habit */

const T_KNOTS = [-30, -22, -15, -10, -5, -2], M_KNOTS = [0, 0.35, 0.7, 1];
/* One row per temperature, one entry per moisture: beta, alpha, theta, kappa, mu, gamma, vapour density.
 * Outside the table the nearest entry holds. */
const HABITS = [
  [[2.6, .05, .03, .02, .03, 2e-5, .62], [2.7, .08, .034, .012, .03, 2e-5, .78], [2.5, .02, .02, .012, .026, 2e-5, .86], [2.4, .01, .012, .01, .03, 1e-5, .90]],
  [[2.5, .05, .05, .004, .032, 1e-5, .70], [2.6, .08, .036, .006, .028, 1.5e-5, .85], [2.1, .06, .0034, .022, .058, 2e-5, .86], [2.4, .01, .009, .007, .03, 3e-6, .89]],
  [[1.8, .07, .0154, .003, .091, 1e-5, .67], [2.2, .01, .008, .007, .045, 3e-6, .86], [1.7, .04, .0034, .0015, .06, 1.5e-5, .78], [1.29, .04, .05, .0025, .066, 2e-6, .71]],
  [[2.5, .05, .06, .003, .030, 1e-5, .70], [2.7, .08, .034, .006, .027, 1.5e-5, .86], [1.7, .3, .0047, .009, .11, 3e-4, .84], [2.2, .01, .0085, .007, .04, 2e-6, .88]],
  [[2.4, .1, .07, .05, .033, 1e-5, .75], [2.4, .1, .07, .05, .031, 1e-5, .80], [2.4, .1, .065, .05, .031, 1e-5, .83], [2.4, .1, .06, .045, .03, 1e-5, .87]],
  [[1.35, .107, .0207, .0006, .21, 3e-6, .60], [1.4, .12, .02, .0008, .21, 3e-6, .68], [1.4, .36, .0022, .0015, .24, 6e-6, .81], [1.7, .3, .0045, .006, .12, 1e-4, .86]],
];
const place = (knots, x) => {
  let i = 0;
  while (i < knots.length - 2 && x > knots[i + 1]) i++;
  return [i, clamp((x - knots[i]) / (knots[i + 1] - knots[i]))];
};
function habit(T, M) {
  const [i, f] = place(T_KNOTS, T), [j, g] = place(M_KNOTS, M), out = [];
  for (let k = 0; k < 7; k++) {
    const log = k > 0 && k < 6; // the rates span decades: blend their logarithms
    const at = (a, b) => log ? Math.log(HABITS[a][b][k]) : HABITS[a][b][k];
    const x = lerp(lerp(at(i, j), at(i, j + 1), g), lerp(at(i + 1, j), at(i + 1, j + 1), g), f);
    out.push(log ? Math.exp(x) : x);
  }
  return out;
}

/* The way down, made from the seed: [size, temperature, moisture] knots, with
 * the size from 0 to 1. It starts dry, which gives a plate to branch from, and
 * then swings between moist and dry air, and the air warms on the way down.
 * One flake in eight stays rather dry. Flakes kept before the warming was added
 * have no `way` in their recipe, and still grow as they did then. */
const WAY = 2;
function fallPath(seed, way) {
  const r = rng(seed), dry = r() < 0.12;
  const warms = way >= 2, knots = [[0, warms ? r.range(-21, -17) : r.range(-19, -10), r.range(.08, .22)]];
  let u = r.range(.10, .24), wet = true;
  knots.push([u * .8, warms ? r.range(-20, -16) : r.range(-19, -10), r.range(.1, .25)]);
  while (u < 1.1) {
    const swing = r() + r() + r() - 1.5, T = clamp(warms ? -15 + 8 * (u - .5) + swing * 5 : -15 + swing * 9, -28, -8.5), M = dry ? r.range(.25, .55) : wet ? r.range(.6, 1) : r.range(.2, .5);
    knots.push([u + .03, T, M]);
    u += wet ? r.range(.1, .32) : r.range(.05, .13);
    wet = wet ? r() < .25 : r() < .95;
  }
  return { knots, gust: [r.range(100, 140), r.range(0, 6.28), r.range(40, 60), r.range(0, 6.28)], goal: dry ? r.range(.68, .8) : r.range(.93, 1) };
}
function airAt({ knots, gust }, u) {
  let i = 0;
  while (i < knots.length - 2 && u > knots[i + 1][0]) i++;
  const a = knots[i], b = knots[i + 1], s = smooth(a[0], b[0], u);
  const gusts = lerp(.03, .10, smooth(.1, .35, u)) * (Math.sin(u * gust[0] + gust[1]) + .7 * Math.sin(u * gust[2] + gust[3]));
  return [lerp(a[1], b[1], s), clamp(lerp(a[2], b[2], s) + gusts)];
}
/* Roughly how fast an arm gets longer in real air, in micrometres per second. */
const realSpeed = ([T, M]) => .25 + .7 * M + 1.5 * M * M * Math.exp(-(((T + 15) / 4.5) ** 2));

/* ------------------------------------------------------------- shaders */

/* The part of the wedge that is in use is a triangle. */
const STEP_VS = `
uniform float uWrite;
void main(){
  vec2 p = gl_VertexID == 0 ? vec2(-1., -.5) : gl_VertexID == 1 ? vec2(uWrite + 1., -.5) : vec2(uWrite * .5, uWrite * .5 + .5);
  gl_Position = vec4(p / vec2(${SW}., ${SH}.) * 2. - 1., 0., 1.);
}`;

/* One step of growth. Free cell: vapour, quasi-liquid, ice so far, 0.
 * Ice: -1, the size of the crystal when it froze, its mass, 0. */
const STEP_FS = `
uniform sampler2D uS;
uniform float uRead, uFresh, uScale, uSize; // beyond uRead cells the air is fresh
uniform vec4 uGrow; uniform vec2 uMelt;     // beta, alpha, theta, kappa; mu, gamma
vec4 cell(ivec2 c){
  if (c.y < 0) c = ivec2(c.x + c.y, -c.y);  // mirror at the arm
  if (c.y > c.x) c = c.yx;                  // mirror between two arms
  return float(c.x + c.y) >= uRead ? vec4(uFresh, 0., 0., 0.) : texelFetch(uS, c, 0);
}
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = cell(c);
  if (s.x < 0.) { o = s; return; }
  float n = 0., sum = s.x, d;
  #define LOOK(i, j) d = cell(c + ivec2(i, j)).x; if (d < 0.) { n += 1.; sum += s.x; } else sum += d;
  LOOK(1, 0) LOOK(-1, 0) LOOK(0, 1) LOOK(0, -1) LOOK(1, -1) LOOK(-1, 1)
  d = sum / 7. * uScale;
  float b = s.y, m = s.z;
  if (n > .5) {
    b += (1. - uGrow.w) * d; m += uGrow.w * d; d = 0.;
    bool joins = n < 2.5 ? b >= uGrow.x : n < 3.5 ? b >= 1. || (sum < uGrow.z && b >= uGrow.y) : true;
    if (joins) { o = vec4(-1., uSize, b + m, 0.); return; }
    vec2 melt = vec2(b, m) * uMelt;
    b -= melt.x; m -= melt.y; d = melt.x + melt.y;
  }
  o = vec4(d, b, m, 0.);
}`;

/* The wedge resampled to square texels: a smooth height with its slope, and
 * when each place froze with its slope. A round kernel over the 19 nearest
 * cells keeps the lattice from showing. */
const RELIEF_FS = `
uniform sampler2D uS; uniform float uRead, uBeta, uReach;
const ivec2 NEAR[19] = ivec2[19](ivec2(0,0), ivec2(1,0), ivec2(-1,0), ivec2(0,1), ivec2(0,-1), ivec2(1,-1), ivec2(-1,1),
  ivec2(2,0), ivec2(-2,0), ivec2(0,2), ivec2(0,-2), ivec2(2,-2), ivec2(-2,2), ivec2(1,1), ivec2(-1,-1), ivec2(2,-1), ivec2(-2,1), ivec2(1,-2), ivec2(-1,2));
const float REACH2 = 3.6;
vec4 cell(ivec2 c){
  for (int i = 0; i < 4; i++) {
    if (c.y < 0) c = ivec2(c.x + c.y, -c.y);
    if (c.y > c.x) c = c.yx;
  }
  return float(c.x + c.y) >= uRead ? vec4(0.) : texelFetch(uS, c, 0);
}
void main(){
  vec2 p = gl_FragCoord.xy - ${PAD}.;
  o = o1 = vec4(0.);
  if (p.y * .866 - p.x * .5 > ${PAD}. || p.x + p.y * .577 > uReach + 4.) return; // outside the wedge, or empty air
  vec2 q = vec2(p.x - p.y * .57735027, p.y * 1.15470054);
  vec3 h = vec3(q, -q.x - q.y), r = floor(h + .5), e = abs(r - h);
  if (e.x > e.y && e.x > e.z) r.x = -r.y - r.z; else if (e.y > e.z) r.y = -r.x - r.z;
  float W = 0., H = 0., C = 0., A = 0., T = 0.; vec2 dW = vec2(0.), dH = dW, dA = dW, dT = dW;
  for (int i = 0; i < 19; i++) {
    ivec2 c = ivec2(r.xy) + NEAR[i];
    vec2 d = p - vec2(float(c.x) + .5 * float(c.y), .8660254 * float(c.y));
    float t = 1. - dot(d, d) / REACH2;
    if (t <= 0.) continue;
    float w = t * t * t; vec2 g = -6. / REACH2 * t * t * d;
    vec4 s = cell(c);
    float ice = s.x < 0. ? 1. : 0., v = ice * log2(1. + min(s.z, 200.));
    W += w; dW += g; H += w * v; dH += g * v;
    A += w * ice; dA += g * ice; T += w * ice * s.y; dT += g * ice * s.y;
    C += w * max(ice, .42 * clamp(s.y / uBeta, 0., 1.)); // a rim cell that is filling up lets the edge creep, not jump
  }
  H /= W; dH = (dH - H * dW) / W;
  float age = A > 1e-4 ? T / A : 0.; vec2 dAge = A > 1e-4 ? (dT - age * dA) / A : vec2(0.);
  o = vec4(H, dH, C / W);
  o1 = vec4(age / ${FULL}., clamp(dAge, -4., 4.), dot(dH, dH));
}`;

const BACK_FS = `
uniform float uAspect, uTime, uWarm;
float pool(vec2 p, vec2 at, float k){ p -= at; return exp(-dot(p, p) * k); }
void main(){
  vec2 p = (uv * 2. - 1.) * vec2(max(uAspect, 1.), max(1. / uAspect, 1.));
  float haze = fbm(p * 1.1 + vec2(uTime * .013, -uTime * .031), 4);
  vec3 c = NIGHT * 1.3 + vec3(.0022, .0115, .0205) * pool(p, vec2(-.9, .85), .45) * (.2 + 1.4 * haze);
  c += vec3(.0085, .0032, .0055) * pool(p, vec2(1.25, -.7), .7) * (.5 + haze);
  c += vec3(.052, .021, .005) * uWarm * pool(p, vec2(.25, -.4 - 1.1 * max(1. / uAspect, 1.)), .75);
  o = vec4(c, 1.);
}`;

/* Other flakes, far behind and out of focus. */
const BOKEH_VS = `
uniform float uTime, uDist, uTan, uAspect, uWarm;
out vec2 vQ; flat out vec3 vCol, vShape;
void main(){
  float id = float(gl_InstanceID);
  vec3 h = hash31(id + 3.7), k = hash31(id * 1.7 + 91.3);
  float depth = mix(1.2, 9., h.z * h.z), far = uDist + depth, wide = (7.8 + depth) * uTan * 1.15;
  float x = (h.x * 2. - 1.) * wide * 1.7 + sin(uTime * (.1 + .2 * k.x) + k.y * TAU) * .22;
  float y = (fract(h.y + uTime * (.010 + .012 * k.z)) * 2. - 1.) * wide; // it falls faster than they do
  float haze = .070 * depth / far * (.55 + .9 * k.y), size = .045 * (.4 + k.x) / far;
  float r = (haze + size) / uTan;
  float twinkle = pow(.5 + .5 * sin(uTime * (.5 + 1.3 * k.y) + k.x * 50.), 9.);
  float light = min((.010 + .06 * twinkle + .06 * pow(k.z, 8.)) / (r * r * 42. + .08) * .5, .5) * smoothstep(1., .8, abs(y) / wide);
  vec3 tint = h.x + h.y * .3 < .75 ? mix(vec3(.62, .93, 1.), OXYGEN, .22) : mix(vec3(1., .8, .8), HYDROGEN, .18);
  vCol = mix(tint, vec3(1., .62, .26), uWarm * step(.45, k.y)) * light;
  vShape = vec3(size / (haze + size), uTime * (k.x - .5) * .5 + k.y * TAU, k.z);
  vQ = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  gl_Position = vec4((vec2(x, y) / (far * uTan) + vQ * r) / vec2(uAspect, 1.), 0., 1.);
}`;
const BOKEH_FS = `
in vec2 vQ; flat in vec3 vCol, vShape;
void main(){
  float r = length(vQ), a = atan(vQ.y, vQ.x) + vShape.y;
  float edge = .70 + .16 * vShape.x * cos(a * 6.), soft = .18 + .12 * vShape.x;
  float disc = smoothstep(edge + soft, edge - soft, r);
  o = vec4(vCol * disc * (.8 + .4 * smoothstep(edge - .5, edge, r)), 0.);
}`;

/* The backdrop at full size, with a breath of frost where a finger touched. */
const COPY_FS = `
uniform sampler2D uBack; uniform vec4 uTouch[4]; uniform int uTouches; uniform float uAspect;
void main(){
  vec3 c = texture(uBack, uv).rgb;
  vec2 p = (uv * 2. - 1.) * vec2(uAspect, 1.);
  for (int i = 0; i < uTouches; i++) {
    float t = uTouch[i].z, r = length(p - uTouch[i].xy * vec2(uAspect, 1.));
    float ring = (r - .55 * (1. - exp(-t * 1.6))) * 16.;
    c += vec3(.35, .85, .95) * exp(-t * 2.2) * (.10 * exp(-r * r * 22.) + .07 * exp(-ring * ring)) * uTouch[i].w;
  }
  o = vec4(c, 1.);
}`;

const ICE_VS = `
uniform mat4 uP; uniform mat3 uTurn; uniform vec3 uAt; uniform float uHalf;
out vec2 vP;
void main(){
  vP = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * uHalf;
  gl_Position = uP * vec4(uTurn * vec3(vP, 0.) + uAt, 1.);
}`;

/* Clear ice, lit from the side. The view ray is refracted at the upper face and
 * again at the lower one; what it then meets is dark unless it was bent. */
const ICE_FS = `
in vec2 vP; // where the view ray meets the middle plane of the crystal
uniform sampler2D uForm, uPast, uBack;
uniform mat3 uTurn; uniform vec3 uEye; uniform vec2 uView;
uniform float uBlur, uShow, uTime, uSize, uClose; uniform vec4 uRipple[4]; uniform int uQ, uRipples;
const mat2 F60 = mat2(-.5, .8660254, .8660254, .5), F30 = mat2(.5, .8660254, .8660254, -.5);
const vec2 SIZE = vec2(${MW}., ${MH}.);
const vec3 COOL = vec3(.40, .90, 1.00), WARM = vec3(1.00, .36, .42);
const vec3 DEEP = vec3(.10, .56, .72);
const vec3 LAMP = vec3(-.50, .52, .692), LAMP2 = vec3(.66, -.40, .636);
const vec2 FROM = vec2(-.83, .56);   // the side the cool light comes from
const float THICK = .011;

/* Fold a point of the crystal into the wedge that was computed. */
vec2 wedge(vec2 p, out mat2 back){
  back = mat2(p.x < 0. ? -1. : 1., 0., 0., p.y < 0. ? -1. : 1.);
  p = abs(p);
  if (p.y > 1.7320508 * p.x) { p = F60 * p; back = back * F60; }
  if (p.y > .57735027 * p.x) { p = F30 * p; back = back * F30; }
  return p * ${FULL}. + ${PAD}.;
}
/* Cubic B-spline: no texel shows, however close we come. */
vec4 smoothTex(sampler2D t, vec2 x, float level){
  float k = exp2(level); vec2 size = SIZE / k;
  x = x / k - .5; vec2 f = fract(x); x -= f;
  vec2 f2 = f * f, f3 = f2 * f, a = 1. - f;
  vec2 w0 = a * a * a / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6., w3 = f3 / 6., w2 = 1. - w0 - w1 - w3;
  vec2 s0 = w0 + w1, s1 = w2 + w3, p0 = (x - .5 + w1 / s0) / size, p1 = (x + 1.5 + w3 / s1) / size;
  return s0.y * (s0.x * textureLod(t, vec2(p0.x, p0.y), level) + s1.x * textureLod(t, vec2(p1.x, p0.y), level))
       + s1.y * (s0.x * textureLod(t, vec2(p0.x, p1.y), level) + s1.x * textureLod(t, vec2(p1.x, p1.y), level));
}
vec4 look(sampler2D t, vec2 p, float lod, bool fine){
  mat2 back; vec2 x = wedge(p, back);
  vec4 s = uBlur > 0. ? mix(smoothTex(t, x, floor(lod)), smoothTex(t, x, floor(lod) + 1.), fract(lod))
    : fine ? smoothTex(t, x, floor(lod)) : textureLod(t, x / SIZE, lod);
  s.yz = back * s.yz;
  return s;
}
/* A crisp edge one pixel wide close up, plain coverage from far away. */
float cut(float cover, float w, float lod){ return mix(smoothstep(.5 - w, .5 + w, cover), cover, smoothstep(0., 1.6, lod)); }

/* Dark field: cool light from the upper left, rose from the lower right.
 * across is 0 on the cool side of the crystal and 1 on the other. */
vec3 sideLight(vec2 bend, float across){
  float s = length(bend) + 1e-4, az = dot(bend / s, FROM);
  float ring = smoothstep(.06, .62, s), cool = smoothstep(-.35, 1., az), warm = smoothstep(-.2, 1., -az);
  return ring * (mix(COOL, vec3(1.), .5 * ring * cool) * 9. * cool * cool * cool * mix(1., .25, across) + WARM * 4. * warm * warm * warm * mix(.08, 1., across) + COOL * .16);
}
/* Lamps on our side, seen mirrored in the faces. */
float lobe(vec3 d, vec3 l, float k){ return exp((dot(d, l) - 1.) * k); }
vec3 lamps(vec3 d){
  return COOL * (22. * lobe(d, LAMP, 46.) + .5 * lobe(d, vec3(-.45, .6, .66), 3.5))
       + WARM * (12. * lobe(d, LAMP2, 46.) + .3 * lobe(d, vec3(.6, -.45, .66), 4.));
}
/* Growth steps: slope of the fine terraces laid down where the edge once stood. */
float terrace(float a, float every, float width){
  float i = floor(a / every); vec2 h = hash21(i + every * 7.);
  float x = (a - (i + .25 + .5 * h.x) * every) / width;
  return (.25 + h.y * h.y) * (h.x > .5 ? 1. : -1.) * exp(-x * x);
}
/* Shallow hexagonal pits one unit across, corners up and rows level, which is
 * how the molecules in the next scene lie. Returns the slope of the wall. */
vec2 pit(vec2 p, float wall){
  const vec2 s = vec2(1., 1.7320508);
  vec2 a = mod(p, s) - s * .5, b = mod(p - s * .5, s) - s * .5, g = dot(a, a) < dot(b, b) ? a : b;
  a = abs(g); float side = dot(a, vec2(.5, .8660254)), r = max(a.x, side);
  vec2 n = (a.x > side ? vec2(1., 0.) : vec2(.5, .8660254)) * vec2(g.x < 0. ? -1. : 1., g.y < 0. ? -1. : 1.);
  return n * smoothstep(.5 - wall, .5 - wall * .4, r) * smoothstep(.5, .5 - wall * .3, r);
}
void main(){
  vec3 V = normalize(vec3(vP, 0.) - uEye);
  vec2 slant = V.xy / V.z;
  float px = length(vec2(dFdx(vP.x), dFdy(vP.y))) * .7071 * ${FULL}.; // cells per pixel
  float lod = log2(max(px, 1e-3)); lod = uBlur > 0. ? max(lod, 0.) + uBlur : lod;
  float l0 = max(lod, 0.);
  bool fine = lod < .3 && uQ > 0;

  // The upper face, then the flank below it: together they give the slab its thickness.
  float h0 = uQ > 0 ? look(uForm, vP + slant * THICK * 1.2, l0, false).x : 1.2;
  vec2 p = vP + slant * THICK * h0;
  vec4 form = look(uForm, p, l0, fine), past = look(uPast, p, l0, fine), side = form;
  float w = clamp(px * .16, .02, .5), top = cut(form.w, w, lod), all = top;
  int layers = uBlur > 0. ? 1 : uQ > 1 ? 6 : uQ > 0 ? 3 : 1;
  for (int i = 1; i <= layers; i++) {
    vec4 s = look(uForm, vP + slant * THICK * (1. - 2. * float(i) / float(layers)), l0, false);
    float a = cut(s.w, w, lod);
    if (a > all) { all = a; side = s; }
  }
  all = min(all, 1.);
  if (all * uShow < .003) discard;

  // Slope of the upper face: relief, a broad bevel, growth steps, and pits close up.
  float age = past.x * ${FULL}.;
  vec2 outward = past.yz / (length(past.yz) + .25), cells = p * ${FULL}.;
  float steep = length(form.yz);
  // Flanks of ridges come down in steps, seen once there is room for them on the screen.
  float flight = lod < 0. ? terrace(form.x, .075, .014) * smoothstep(2.5, 7., .075 / (steep * px + 1e-3)) * smoothstep(.004, .03, steep) : 0.;
  vec2 slope = form.yz * (1. + 1.7 * flight) + look(uForm, p, max(l0, 2.), fine).yz * .8;
  float step1 = terrace(age, 11., 1.1), step2 = 0.;
  slope -= outward * .035 * (1. - smoothstep(-.6, .6, lod)) * step1;
  if (lod < -1.2) {
    step2 = terrace(age, 2.7, .28) * (1. - smoothstep(-2.4, -1.2, lod));
    slope -= outward * .035 * step2;
  }
  float etch = 0.;
  if (uClose > 0.) {
    float patchy = noise(cells * .045 + 3.);
    vec2 wall = pit(cells / 6., .16) * uClose * smoothstep(.30, .70, patchy) + pit(cells / 1.5, .2) * .6 * uClose * uClose * smoothstep(.75, .4, patchy);
    slope += wall * .035; etch = length(wall);
  }
  float glow = 0.;
  for (int i = 0; i < uRipples; i++) {
    vec2 d = p - uRipple[i].xy; float r = length(d) + 1e-3, x = (r - uRipple[i].z * .6) * 13.;
    float wave = exp(-x * x - uRipple[i].z * 1.0) * uRipple[i].w;
    slope -= d / r * wave * x * .10; glow += wave;
  }
  slope *= 7. / (1. + 3.8 * length(slope));
  vec2 slopeB = look(uForm, p - slant * THICK * h0 * 1.6, max(l0, .8), false).yz;
  slopeB *= 6. / (1. + 4.5 * length(slopeB));

  vec3 n = normalize(vec3(-slope, 1.)), nb = normalize(vec3(slopeB, 1.));
  vec3 inside = refract(V, n, 1. / 1.31), leaves = refract(inside, nb, 1.31);
  if (dot(leaves, leaves) < .1) leaves = reflect(inside, -nb); // total reflection
  vec2 bend = (uTurn * leaves).xy - (uTurn * V).xy, seen = (uTurn * vec3(p, 0.)).xy / uSize;
  float across = smoothstep(-.8, .9, -dot(seen, FROM));
  vec3 col = texture(uBack, clamp(gl_FragCoord.xy / uView + bend * .12, 0., 1.)).rgb;
  // Ice splits colour a little: red, green and blue leave at slightly different angles.
  col += vec3(sideLight(bend * .96, across).r, sideLight(bend, across).g, sideLight(bend * 1.04, across).b);
  // Relief too small for a pixel still scatters light.
  float rough = clamp((past.w - dot(form.yz, form.yz)) * 9., 0., 1.) * smoothstep(0., 1.5, lod);
  col += rough * (COOL * mix(1.6, .4, across) + WARM * .5 * across);
  col *= exp(-form.x * vec3(.42, .07, .02) * .6);

  // The lamps are near, so their reflection slides across the crystal as it turns.
  float F = .02 + .98 * pow(1. - clamp(dot(-V, n), 0., 1.), 5.);
  col = mix(col, lamps(normalize(uTurn * reflect(V, n) + vec3(seen * .55, 0.))), min(F, .9));
  // Thin places tint what they mirror, like a soap film.
  float film = .5 + .5 * cos(form.x * 21. + dot(p, vec2(2., 3.)));
  col += mix(DEEP * .050, WARM * .030, across) * (.45 + .85 * film) * form.x;

  // Tiny facets, each tipped its own way, flash as the crystal turns.
  vec2 g = cells / 9., id = floor(g);
  vec3 h = hash33(vec3(id, 5.)), tip = hash33(vec3(id, 9.)) - .5;
  float dotR = length((g - id - .2 - .6 * h.xy) * 9.) / max(.30, px * .9);
  vec3 m = uTurn * reflect(V, normalize(vec3(-slope * .25 + tip.xy * .9, 1.)));
  col += mix(vec3(1.), COOL, .3) * (1. + 50. * pow(h.z, 6.)) * (.12 + smoothstep(.03, .15, steep)) * max(lobe(m, LAMP, 240.), .7 * lobe(m, LAMP2, 240.)) * exp(-dotR * dotR - max(uBlur, 0.) * 3.);

  col += COOL * etch * .10;

  // Light from a touch, and close up a slow gleam that runs outwards along the steps.
  float run = (past.x - fract(uTime * .045) * 1.2) * 26., gleam = exp(-run * run) * uClose;
  col += (COOL * 1.1 + .25) * (glow * (.55 + 5. * steep + .8 * abs(step1)) + gleam * (.03 + .2 * etch + .5 * abs(step1) + .3 * abs(step2)));

  col *= 1. + .9 * smoothstep(1., 3.2, log2(max(px, 1e-3))); // a small far crystal glitters
  vec2 flank = (uTurn * normalize(vec3(-side.yz + 1e-5, .05))).xy;
  col = mix(sideLight(flank * .8, across) * .8 + COOL * .08, col, top / max(all, 1e-3));
  // Out of focus only a soft glow is left, brightest where the relief was steep.
  vec3 soft = texture(uBack, clamp(gl_FragCoord.xy / uView, 0., 1.)).rgb + mix(COOL + .05, WARM + .20, across * across) * (.035 + .85 * sqrt(sat(past.w * 5.)));
  col = mix(col, soft, smoothstep(.3, 1.8, uBlur));
  o = vec4(min(col, vec3(40.)) * all, all) * uShow;
}`;

/* Seen straight on, white to ice on nothing: for keepsakes and small flakes. */
const PORTRAIT_FS = `
uniform sampler2D uForm; uniform float uHalf, uLod;
vec4 form(vec2 p){
  const mat2 F60 = mat2(-.5, .8660254, .8660254, .5), F30 = mat2(.5, .8660254, .8660254, -.5);
  mat2 back = mat2(p.x < 0. ? -1. : 1., 0., 0., p.y < 0. ? -1. : 1.);
  p = abs(p);
  if (p.y > 1.7320508 * p.x) { p = F60 * p; back = back * F60; }
  if (p.y > .57735027 * p.x) { p = F30 * p; back = back * F30; }
  vec4 s = textureLod(uForm, (p * ${FULL}. + ${PAD}.) / vec2(${MW}., ${MH}.), uLod);
  s.yz = back * s.yz;
  return s;
}
void main(){
  vec4 s = form((uv * 2. - 1.) * uHalf);
  vec2 k = s.yz * 5. / (1. + 3. * length(s.yz));
  float light = sat(.20 + .8 * dot(k, vec2(.7, -.7)) + .75 * length(k)), w = .34;
  vec3 c = mix(vec3(.46, .74, .88), vec3(1.), light);
  o = vec4(c, mix(smoothstep(.5 - w, .5 + w, s.w), s.w, sat(uLod)) * mix(.42, 1., light));
}`;

/* --------------------------------------------------------------- scene */

SFS.scene({
  id: 'snowflake', order: 6, span: 30, exposure: 1, bloom: 0.13, vignette: 1,
  orbit: { yaw: 0.34, pitch: -0.28, minPitch: -1.1, maxPitch: 1.1, drift: 0 },
  controls: [
    { type: 'pad', id: 'air', label: 'The air it is falling through', x: { label: 'Temperature', min: -30, max: 0 }, y: { label: 'Moisture', min: 0, max: 1 }, value: [-15, 0.5] },
    { type: 'button', id: 'fresh', label: 'Start a new flake' },
  ],
  breadth: 0, // how much the picture spans, in metres
  stage: null, staged: 0, // where the title page wants the flake on a phone: { on, rise, room }
  seed: 12, // the first flake; every later one gets its seed from the one before

  async init(G) {
    const gl = G.gl;
    this.G = G;
    this.stepP = G.shader('snow step', STEP_VS, STEP_FS);
    this.reliefP = G.screen('snow relief', RELIEF_FS, { outputs: 2 });
    this.backP = G.screen('snow back', BACK_FS, { chunks: ['common', 'hash', 'noise'] });
    this.copyP = G.screen('snow copy', COPY_FS);
    this.bokehP = G.shader('snow bokeh', BOKEH_VS, BOKEH_FS, { chunks: ['common', 'hash'] });
    this.iceP = G.shader('snow ice', ICE_VS, ICE_FS, { chunks: ['common', 'hash', 'noise'] });
    this.portraitP = G.screen('snow portrait', PORTRAIT_FS);

    this.cells = G.pair(SW, SH, { fmt: 'rgba32f', filter: 'nearest' });
    this.map = this.newMap(); this.oldMap = this.newMap();
    this.rows = new Float32Array(SW * 4 * 2);
    this.pbo = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, this.rows.byteLength, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

    this.touches = Array.from({ length: 4 }, () => ({ x: 0, y: 0, px: 0, py: 0, t: 99, v: 0 }));
    this.spin = 0.12; this.turns = 0; this.sinceChime = 0; this.frame = 0;
    const [air, fresh] = this.controls;
    air.on = v => this.takeAir(v);
    fresh.on = () => this.reseed();

    // Grow the first one for a moment, so that there is something to see at once.
    this.begin(this.seed);
    this.flakeAge = 2;
    const until = performance.now() + 2500;
    while (this.size < 0.24 && this.tick < 1700 && performance.now() < until) { this.grow(TICK * BLOCK * 4); await SFS.breathe(); }
    this.relief();
  },

  /* Two half-float textures with mip levels: relief, and when it froze. */
  newMap() {
    const G = this.G, gl = G.gl, map = G.target(MW, MH, { count: 2 });
    for (const { tex } of map.texs) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    return map;
  },

  /* ---- the life of a flake ---- */

  begin(seed, replay = null, way = WAY) {
    this.seed = seed >>> 0; this.way = way;
    this.path = fallPath(this.seed, way);
    this.goal = this.path.goal;
    this.air = airAt(this.path, 0);
    this.replay = replay;   // a recorded list of changes to the air, to be made again
    this.taken = [];        // changes made by the person: [tick, temperature, moisture]
    this.hold = null;       // the air the person has chosen, once they take hold
    this.rho = habit(...this.air)[6]; this.beta = 2;
    this.tick = 0; this.reach = 3; this.slow = 3; this.size = 3 / FULL;
    this.extent = 44; this.asked = false; this.branches = 0;
    this.minutes = 0; this.flakeAge = 0; this.restAge = 0; this.done = false; this.owed = 0;
    this.history = [];
    const cells = new Float32Array(SW * SH * 4);
    for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) {
      const k = (j * SW + i) * 4;
      if (i + j <= 3) { cells[k] = -1; cells[k + 2] = 1; } else cells[k] = this.rho;
    }
    this.cells.read.texs[0].update(cells);
  },

  /* Let the present flake drift away and start another. */
  reseed(seed, replay = null, way = WAY) {
    if (seed === undefined) seed = Math.floor(rng(this.seed + 77)() * 1e9);
    this.relief();
    [this.map, this.oldMap] = [this.oldMap, this.map];
    this.leaving = { t: 0, size: this.size, goal: this.goal, reach: this.reach, side: this.leaving && this.leaving.side > 0 ? -1 : 1 };
    this.begin(seed, replay, way);
    this.relief();
  },
  cue() { this.reseed(); },
  recipe() { return { seed: this.seed, way: this.way, path: this.taken.map(k => k.slice()) }; },
  regrow({ seed, path, way = 1 }) { this.reseed(seed, path && path.length ? path : null, way); },
  progress() { return this.done ? 1 : clamp(this.size / this.goal); },

  takeAir([T, M]) {
    if (this.done) return;
    this.replay = null;
    this.hold = this.controls[0].value = [T, M];
    const last = this.taken[this.taken.length - 1], knot = [this.tick, +T.toFixed(2), +M.toFixed(3)];
    if (last && last[0] === this.tick) this.taken.pop();
    if (this.taken.length < 600) this.taken.push(knot); // keeps a recipe small enough to store
  },

  /* ---- growth ---- */

  grow(steps) {
    const G = this.G, gl = G.gl, P = this.stepP;
    for (let done = 0; done < steps; done += TICK) {
      if (this.tick % BLOCK === 0) this.measure();
      if (this.reach >= this.goal * FULL) return;
      const before = this.slow;
      this.slow += (this.reach - this.slow) * .012;
      this.size = this.slow / FULL;

      while (this.replay && this.taken.length < this.replay.length && this.replay[this.taken.length][0] <= this.tick) {
        const knot = this.replay[this.taken.length];
        this.hold = [knot[1], knot[2]]; this.taken.push(knot);
      }
      const want = this.hold || airAt(this.path, this.size), ease = this.hold ? .03 : .3;
      this.air = [lerp(this.air[0], want[0], ease), lerp(this.air[1], want[1], ease)];
      this.minutes += (this.slow - before) * MM * 1000 / realSpeed(this.air) / 60;
      this.history[Math.floor(this.size * 64)] = this.air;

      const [beta, alpha, theta, kappa, mu, gamma, rho] = habit(...this.air);
      const write = Math.min(L, Math.max(this.extent, Math.ceil(this.reach * 1.5 + 40)));
      this.forget(this.cells.write);
      G.drawIds(P, this.cells.write, {
        uS: this.cells.read, uRead: this.extent, uWrite: write, uFresh: this.rho, uScale: rho / this.rho,
        uSize: this.slow, uGrow: [beta, alpha, theta, kappa], uMelt: [mu, gamma],
      }, { mode: 'triangles', count: 3 });
      this.cells.swap();
      this.rho = rho; this.beta = beta; this.extent = write;
      // The rest of the tick differs only in which texture is read.
      P.set({ uRead: write, uFresh: rho, uScale: 1 });
      for (let i = 1; i < TICK; i++) {
        this.forget(this.cells.write);
        P.set({ uS: this.cells.read });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.cells.swap();
      }
      this.tick++;
    }
  },

  /* Every step redraws all it needs, so a phone need not fetch the old cells first. */
  forget(target) {
    const gl = this.G.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
  },

  /* Choose the number of steps so that the crystal grows at an even pace on
   * screen, within what this machine can do. Slow habits still take longer. */
  advance(dt, q) {
    const perStep = Math.max((this.reach - this.slow) * .012 / TICK, .002);
    const pace = FULL * this.goal * (this.replay ? .045 : .019) * (1 - .8 * smooth(.86, 1, this.progress()));
    const most = Math.min([2000, 4000, 6000][q], [30e6, 70e6, 140e6][q] / (this.extent * this.extent / 4 + 3000));
    this.owed += dt * (this.size < .16 ? most : Math.min(most, pace / perStep));
    const steps = Math.floor(this.owed / TICK) * TICK;
    this.owed -= steps;
    this.grow(steps);
    this.done = this.reach >= this.goal * FULL || this.flakeAge > 170;
    if (this.done) SFS.sound('chime', { v: .3, pitch: .85, x: 0 });
    if (this.done || (steps && this.frame % [3, 2, 1][q] === 0)) this.relief();
    if (this.branched) {
      this.branched = false;
      if (this.sinceChime > 2.4) { this.sinceChime = 0; SFS.sound('chime', { v: .22, pitch: clamp((this.air[0] + 28) / 24), x: 0 }); }
    }
    if (!this.hold || this.replay) this.controls[0].value = this.air.slice();
  },

  /* Read back two rows of cells, along the arm and a little beside it: how far
   * the arm has come, and how many side branches stand on it. The answer to
   * each question is collected one block later, at a fixed tick, so that the
   * graphics card need not wait and a flake grows the same way every time. */
  measure() {
    const gl = this.G.gl, rows = this.rows;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    if (this.asked) {
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, rows);
      let i = 0;
      while (i < L && rows[i * 4] < 0) i++;
      this.reach = Math.max(3, i - 1);
      let count = 0;
      for (let k = BESIDE + 1; k < this.reach; k++) if (rows[(SW + k) * 4] < 0 && rows[(SW + k - 1) * 4] >= 0) count++;
      if (count > this.branches) this.branched = true;
      this.branches = count;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cells.read.fb);
    gl.readPixels(0, 0, SW, 1, gl.RGBA, gl.FLOAT, 0);
    gl.readPixels(0, BESIDE, SW, 1, gl.RGBA, gl.FLOAT, SW * 16);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.asked = true;
  },

  relief() {
    const G = this.G, gl = G.gl;
    G.pass(this.reliefP, this.map, { uS: this.cells.read, uRead: this.extent, uBeta: this.beta, uReach: this.reach });
    for (const { tex } of this.map.texs) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.generateMipmap(gl.TEXTURE_2D); }
  },

  step(dt, { time, z, q, calm }) {
    if (this.stage) this.staged += ((this.stage.on ? 1 : 0) - this.staged) * (1 - Math.exp(-dt * 2));
    this.frame++; this.flakeAge += dt; this.sinceChime += dt;
    for (const t of this.touches) t.t += dt;
    if (this.leaving && (this.leaving.t += dt) > LEAVE) this.leaving = null;

    // A new flake waits for the old one to clear the stage.
    if (!this.done && this.flakeAge > 1.2) this.advance(dt, q);
    if (this.done) this.restAge += dt;
    if (z > .25) this.restAge = Math.min(this.restAge, LINGER - 8); // still there when the visitor comes back out
    if (this.restAge > LINGER) this.reseed();

    // The picture's width follows the crystal, gently when a new one starts.
    const { w, h } = SFS.engine, breadth = 2 * (w / h) * this.size / this.fills(this.size, this.goal, w / h) * FULL * MM / 1000;
    this.breadth = this.breadth ? this.breadth * Math.pow(breadth / this.breadth, 1 - Math.exp(-dt * 2)) : breadth;

    // It turns slowly in its own plane and sways, and comes back after a drag.
    this.spin += dt * (calm ? .004 : .014) * (1 - smooth(.02, .2, z));
    // Six-fold symmetry: a dive never has to undo more than half a sixth of a turn.
    if (z < .02) this.turns = Math.round(this.spin / SIXTH);
    const o = this.orbit;
    o.yaw = clamp(o.yaw, -1.5, 1.5);
    if (!o.held) {
      const k = 1 - Math.exp(-dt * .9), sway = calm ? .3 : 1;
      o.yaw += (.40 * Math.sin(time * .19 + 1.1) * sway - o.yaw) * k;
      o.pitch += (-.10 + .30 * Math.sin(time * .143 - .75) * sway - o.pitch) * k;
    }
  },

  /* ---- drawing ---- */

  /* How much of the half height a flake fills. A young crystal is shown larger
   * than life, so that it is worth looking at. */
  fills(size, goal, aspect) {
    const wide = Math.min(1, aspect * 1.15);
    return .76 * Math.pow(clamp(size / goal, .01, 1), .55) * lerp(wide, Math.min(wide, this.stage ? this.stage.room : 1), this.staged);
  },
  /* How many metres the whole picture spans at zoom 1. */
  wide() { return this.breadth || 5e-3; },

  /* How a flake lies: rotation (crystal to eye), and the place of its centre. */
  pose(view, size, goal, leaving) {
    const { z, zoom, time, aspect } = view, ease = 1 - smooth(0, .5, z), far = smooth(0, -.6, z);
    const limit = a => 1.15 * Math.tanh(a / 1.15);
    const yaw = limit(view.yaw * (1 + .5 * far) + .45 * far * Math.sin(time * .43)) * ease;
    const pitch = limit(view.pitch * (1 + .5 * far) + .40 * far * Math.sin(time * .37 + 2)) * ease;
    const t = leaving ? leaving.t : 0;
    const V = orbit({ yaw: yaw + t * .10, pitch: pitch - t * .13, dist: 1 }).V;
    const s = (this.spin - this.turns * SIXTH) * ease, c = Math.cos(s), n = Math.sin(s);
    const X = [V[0], V[1], V[2]], Y = [V[4], V[5], V[6]];
    const turn = new Float32Array([0, 1, 2].map(i => X[i] * c + Y[i] * n).concat([0, 1, 2].map(i => Y[i] * c - X[i] * n), [V[8], V[9], V[10]]));
    const near = size / this.fills(size, goal, aspect) / TAN / zoom, dist = near * (1 + t * t * .09);
    const rise = lerp(aspect < 1 ? .16 : .02, this.stage ? this.stage.rise : 0, this.staged) * (1 - smooth(0, .35, Math.abs(z)));
    const at = leaving
      ? [near * TAN * leaving.side * .08 * t * t, near * TAN * (rise - .19 * t * t), -dist]
      : [0, near * TAN * rise, -dist];
    const eye = [0, 1, 2].map(i => -(turn[i * 3] * at[0] + turn[i * 3 + 1] * at[1] + turn[i * 3 + 2] * at[2]));
    return { turn, at, eye, P: perspective(FOV, aspect, dist * .02, dist * 40) };
  },

  render(view) {
    const G = this.G, { w, h, aspect, target, z, zoom, time, q } = view;
    const share = clamp(Math.floor(Math.min(w, h) / 150), 1, q ? 3 : 4); // all of the backdrop is soft, so it can be small
    const bw = Math.ceil(w / share), bh = Math.ceil(h / share);
    if (!this.back || this.back.w !== bw || this.back.h !== bh) { if (this.back) this.back.dispose(); this.back = G.target(bw, bh); }
    const uWarm = smooth(.05, -.6, z), live = this.touches.filter(t => t.t < 4), n = live.length;
    const uTouch = new Float32Array(16), uRipple = new Float32Array(16);
    live.forEach((t, i) => { uTouch.set([t.x, t.y, t.t, t.v], i * 4); uRipple.set([t.px, t.py, t.t, t.v], i * 4); });
    G.pass(this.backP, this.back, { uAspect: aspect, uTime: time, uWarm });
    G.drawIds(this.bokehP, this.back, { uTime: time, uDist: 1 / zoom, uTan: TAN, uAspect: aspect, uWarm }, { mode: 'strip', count: 4, instances: 110, state: { blend: 'add' } });
    G.pass(this.copyP, target, { uBack: this.back, uTouch, uTouches: n, uAspect: aspect });

    const old = this.leaving, common = { uBack: this.back, uView: [w, h], uTime: time, uQ: q, uClose: smooth(.2, .55, z) };
    const draw = (map, pose, extra) => G.drawIds(this.iceP, target, Object.assign({
      uP: pose.P, uTurn: pose.turn, uAt: pose.at, uEye: pose.eye, uForm: map.texs[0], uPast: map.texs[1],
    }, common, extra), { mode: 'strip', count: 4, state: { blend: 'premul' } });
    if (old) {
      draw(this.oldMap, this.pose(view, old.size, old.goal, old), {
        uSize: old.size, uHalf: old.reach / FULL * 1.04 + .03, uRipples: 0,
        uBlur: old.t * 1.1 + .01, uShow: 1 - smooth(LEAVE * .35, LEAVE, old.t),
      });
    }
    this.lies = this.pose(view, this.size, this.goal, null);
    this.aspect = aspect;
    draw(this.map, this.lies, {
      uSize: this.size, uHalf: this.reach / FULL * 1.04 + .03, uBlur: 0, uShow: smooth(1.2, 2.3, this.flakeAge),
      uRipple, uRipples: n,
    });
  },

  /* The same crystal, hung in the picture of the scene before this one, so that
   * there is only ever one flake while the two are mixed. */
  guest(view, back, show) {
    const z = view.z - 1, { yaw, pitch } = this.orbit, pose = this.pose(Object.assign({}, view, { z, zoom: Math.pow(this.span, z), yaw, pitch, time: this.age }), this.size, this.goal, null);
    this.G.drawIds(this.iceP, view.target, {
      uP: pose.P, uTurn: pose.turn, uAt: pose.at, uEye: pose.eye, uForm: this.map.texs[0], uPast: this.map.texs[1],
      uBack: back, uView: [view.w, view.h], uTime: this.age, uQ: view.q, uClose: 0,
      uSize: this.size, uHalf: this.reach / FULL * 1.04 + .03, uBlur: 0, uShow: show * smooth(1.2, 2.3, this.flakeAge), uRipple: new Float32Array(16), uRipples: 0,
    }, { mode: 'strip', count: 4, state: { blend: 'premul' } });
  },

  /* A screen point carried onto the plane of the crystal. */
  onIce(x, y) {
    const { turn, eye } = this.lies, d = [x * TAN * this.aspect, y * TAN, -1];
    const r = [0, 1, 2].map(i => turn[i * 3] * d[0] + turn[i * 3 + 1] * d[1] + turn[i * 3 + 2] * d[2]);
    const t = -eye[2] / r[2];
    return [eye[0] + r[0] * t, eye[1] + r[1] * t];
  },

  pointer(e) {
    if (e.type !== 'tap' || !this.lies) return false;
    const [px, py] = this.onIce(e.x, e.y), slot = this.touches.reduce((a, b) => b.t > a.t ? b : a);
    Object.assign(slot, { x: e.x, y: e.y, px, py, t: 0, v: 1 });
    // The touch also tips it a little, away from the finger.
    this.orbit.vy = (this.orbit.vy || 0) - clamp(e.x * e.aspect, -1, 1) * 1.1;
    this.orbit.vp = (this.orbit.vp || 0) - e.y * 1.1;
    const near = clamp(1 - Math.hypot(px, py) / Math.max(this.size, .05));
    SFS.sound('chime', { v: .35 + .3 * near, pitch: clamp(.25 + .6 * near), x: clamp(e.x, -1, 1) });
    return true;
  },

  /* The crystal seen straight on, as a canvas with a clear background. */
  portrait(size = 256) {
    const G = this.G, n = Math.round(clamp(size, 16, 1024)), uHalf = Math.max(this.reach, 20) / FULL * 1.05;
    const shot = G.target(n, n, { fmt: 'rgba8' });
    G.pass(this.portraitP, shot, { uForm: this.map.texs[0], uHalf, uLod: Math.max(0, Math.log2(2 * uHalf * FULL / n)) });
    const px = G.read(shot), canvas = document.createElement('canvas');
    shot.dispose();
    canvas.width = canvas.height = n;
    const c = canvas.getContext('2d'), image = c.createImageData(n, n), row = n * 4;
    for (let y = 0; y < n; y++) image.data.set(px.subarray((n - 1 - y) * row, (n - y) * row), y * row);
    c.putImageData(image, 0, 0);
    return canvas;
  },

  /* Point out the ring that grew in the coldest (or warmest) air. */
  labels(view) {
    if (!this.done || !this.lies) return [];
    const rings = Object.entries(this.history).map(([k, air]) => [(+k + .5) / 64, air[0]]).filter(r => r[0] > this.goal * .25 && r[0] < this.goal * .8);
    if (!rings.length) return [];
    const mean = rings.reduce((s, r) => s + r[1], 0) / rings.length;
    const best = rings.reduce((a, b) => Math.abs(b[1] - mean) > Math.abs(a[1] - mean) ? b : a);
    if (Math.abs(best[1] - mean) < 1.5) return [];
    const { turn, at, P } = this.lies, x = best[0] * (view.aspect < 1 ? -.5 : .5), y = best[0] * .8660254; // on an arm that points up
    const p = project(P, [0, 1, 2].map(i => turn[i] * x + turn[3 + i] * y + at[i]));
    const a = smooth(.25, .1, Math.abs(view.z)) * smooth(1, 3, this.restAge) * smooth(LINGER, LINGER - 3, this.restAge);
    return [{ x: p.x, y: p.y, text: best[1] < mean ? 'grew when it was colder' : 'grew when it was warmer', a }];
  },

  readout() {
    const T = (Math.round(this.air[0] * 10) / 10 || 0).toFixed(1).replace('-', '\u2212'), mm = 2 * this.size * FULL * MM, minutes = Math.max(1, Math.round(this.minutes));
    return `${T} °C, crystal ${mm.toFixed(mm < .1 ? 2 : 1)} mm wide after ${minutes} minute${minutes > 1 ? 's' : ''}`;
  },
});

})();
