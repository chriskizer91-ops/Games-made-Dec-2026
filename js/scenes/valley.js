/* Snowflake from scratch, scene 5: a mountain valley on a snowy night.
 *
 * What is simulated, and how:
 *   The land. Once, at the start, in a worker: a roughly shaped valley (5 km
 *   square, 10 m cells) is lifted and worn down for 41 steps by the stream
 *   power law (rivers cut at a rate of drained area ^ 0.5 times slope), with
 *   loose rock slumping to its angle of repose, then scored by tens of
 *   thousands of single raindrops that pick up and drop soil. The river's bends
 *   are grown by a meander model. Trees follow slope, height and wetness.
 *   The snow. A 512 x 512 map of snow depth, stepped all the time: snow falls,
 *   slides off slopes steeper than it can hold, and is carried by the wind in
 *   proportion to a power of the wind speed above a threshold, which scours
 *   windward ridges and fills the lee behind them; new snow settles with age.
 *   The air. Up to twelve thousand flakes, each with its own position and
 *   velocity, dragged along by a wind made of a steady part, gusts, curl noise
 *   and a lift or sink where the ground slopes.
 * What is simplified: the snow map runs some 500 times faster than the air, so
 * that a night's fall takes minutes. The composition (line of the valley,
 * where peaks rise, the village) is chosen by hand and the erosion works on it.
 * The wind is not a flow solver: it only follows the slope below it. Clouds,
 * mist and aurora are moving noise, not weather. Distant flakes are drawn far
 * larger than life, or they could not be seen. The aurora's main light really
 * does come from oxygen; it is drawn in this project's oxygen teal instead of
 * its true yellow-green.
 */
(() => {
'use strict';

const M = SFS.math, { clamp, lerp, smooth } = M;
const MOON = M.norm([-.80, .44, -.41]);           // towards the moon
const LAND = 5120, INK = 2048, GLOW = 360;        // metres covered by the land, ink and lamplight maps
const MAXLAMP = 512, MAXPUFF = 640, FLAKES = [128, 96], HERO_FLAKES = 14;

/* ------------------------------------------------------------ the land
 *
 * Runs once, in a worker, in two seconds or so. A rough valley is
 * lifted and worn down by rain until ridges, gullies and side streams have
 * found their own places; then the river is left to meander on the flood
 * plain, and forest, lane and village are placed by simple rules on what the
 * water has made. Metres everywhere; x to the right, z towards the viewer,
 * the village green at the origin. */
function carveValley(self) {
  self.onmessage = e => {
    const { seed, drops, moon } = e.data, L = 5120;
    const clamp = (x, a, b) => x < a ? a : x > b ? b : x, mix = (a, b, t) => a + (b - a) * t;
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    let s = seed >>> 0;
    const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const lattice = Float32Array.from({ length: 4096 }, rnd), lat = (i, j) => lattice[(Math.imul(i, 73) + Math.imul(j, 1549)) & 4095];
    const noise = (x, y) => {
      const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g);
      return mix(mix(lat(i, j), lat(i + 1, j), f), mix(lat(i, j + 1), lat(i + 1, j + 1), f), g);
    };
    const fbm = (x, y, o) => { let a = .5, v = 0, n = 0; for (let k = 0; k < o; k++) { v += a * noise(x, y); n += a; a *= .5; const t = x * 1.6 - y * 1.2 + 7.3; y = x * 1.2 + y * 1.6 + 3.1; x = t; } return v / n; };

    /* The rough shape is composed by hand: the line of the valley, and how
     * strongly each massif is being lifted [x, z, radius, rate]. */
    const line0 = z => 25 + 80 * Math.sin((z + 120) / 190) * smooth(-900, -150, z) - 620 * smooth(-250, -1700, z) + 40 * Math.sin(z / 330) + 90 * smooth(250, 1400, z);
    const VX = 45, VZ = 108, line = z => line0(z + VZ) - VX;
    const massifs = [[60, -1980, 430, 3], [-520, -2350, 420, 2.2], [-700, -1150, 420, 1.5], [660, -1150, 380, 1.5], [-760, -480, 380, .85], [800, -330, 380, .8], [-900, 350, 480, .7], [950, 550, 480, .7],
      [1100, -1900, 600, 1.7], [-1500, -1700, 600, 1.4], [1900, -900, 600, 1.1], [-1900, -500, 600, 1], [2000, 500, 600, .8], [-2000, 900, 600, .8], [900, 1900, 600, .7], [-900, 1900, 600, .7]];
    let N = 256, dx = L / N, h = new Float32Array(N * N), lift = new Float32Array(N * N);
    const at = i => (i + .5) * dx - L / 2;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = at(i) + VX, z = at(j) + VZ, wx = x + (fbm(x / 500 + 9, z / 500, 3) - .5) * 420, wz = z + (fbm(x / 500, z / 500 + 20, 3) - .5) * 420;
      const d = Math.abs(x - line0(z)), floor = 18 + 95 * noise(z / 210, x > line0(z) ? 3.3 : 8.6) * smooth(-1600, -400, z) + 60 * smooth(-600, 0, z), wall = Math.max(0, d - floor);
      let mass = 0; for (const [a, b, r, k] of massifs) mass += k * Math.exp(-1.5 * Math.hypot(wx - a, wz - b) / r);
      lift[j * N + i] = smooth(0, 300, wall) * (.14 + mass);
      h[j * N + i] = (z > -700 ? -.012 * z : 8.4 + (-700 - z) * .07) + 150 * smooth(0, 700, wall) * (.3 + mass) + 50 * fbm(x / 260, z / 260, 5) * smooth(40, 300, d) - 14 * Math.exp(-d * d / 900);
    }

    /* Where does rain go? Flood the map from its outlet upwards (Barnes'
     * priority flood, with a bucket queue), so that every hollow fills to its
     * brim and has a way out, then send each cell's water down its steepest
     * neighbour. area = square metres drained through each cell. */
    const NB = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
    const drain = (down, order, area) => {
      const n = N * N, B = 4096, head = new Int32Array(B).fill(-1), next = new Int32Array(n), seen = new Uint8Array(n), f = Float32Array.from(h);
      let lo = 1e9, hi = -1e9; for (const v of h) { if (v < lo) lo = v; if (v > hi) hi = v; }
      const k = (B - 2) / (hi - lo + 1); let cur = 0, c = 0;
      const push = i => { const b = Math.max(cur, ((f[i] - lo) * k) | 0); next[i] = head[b]; head[b] = i; };
      for (let i = 0; i < N; i++) if (Math.abs(at(i) - line(L / 2)) < 160) { const o = n - N + i; seen[o] = 1; down[o] = o; push(o); }
      while (cur < B) {
        const i = head[cur]; if (i < 0) { cur++; continue; }
        head[cur] = next[i]; order[c++] = i;
        const x = i % N, y = (i / N) | 0;
        for (const [a, b] of NB) {
          if (x + a < 0 || y + b < 0 || x + a >= N || y + b >= N) continue;
          const q = i + b * N + a; if (seen[q]) continue;
          seen[q] = 1; down[q] = i; if (f[q] < f[i] + .001) f[q] = f[i] + .001; push(q);
        }
      }
      for (let i = 0; i < n; i++) {
        if (down[i] === i) continue;
        const x = i % N, y = (i / N) | 0; let best = 0;
        for (const [a, b] of NB) if (x + a >= 0 && y + b >= 0 && x + a < N && y + b < N) { const q = i + b * N + a, sl = (f[i] - f[q]) * (a && b ? .7071 : 1); if (sl > best) { best = sl; down[i] = q; } }
      }
      area.fill(dx * dx);
      for (let c = n - 1; c >= 0; c--) { const i = order[c]; if (down[i] !== i) area[down[i]] += area[i]; }
    };
    /* Loose rock comes to rest at its angle of repose. */
    const slump = (steepest, times) => {
      for (let t = 0; t < times; t++) for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) for (let q = 0; q < 4; q++) {
        const i = y * N + x, j = i + [1, N, N + 1, N - 1][q], most = steepest * dx * (q > 1 ? 1.4142 : 1), d = h[i] - h[j];
        if (d > most) { const m = (d - most) * .22; h[i] -= m; h[j] += m; } else if (d < -most) { const m = (-d - most) * .22; h[i] += m; h[j] -= m; }
      }
    };
    /* Stream power law: rivers cut at a rate sqrt(area) * slope. Solved
     * implicitly from the outlet up (Braun & Willett 2013), so big steps are safe. */
    const erode = (steps, dt) => {
      const n = N * N, down = new Int32Array(n), order = new Int32Array(n), area = new Float32Array(n);
      for (let t = 0; t < steps; t++) {
        drain(down, order, area);
        for (let c = 0; c < n; c++) {
          const i = order[c], r = down[i]; if (r === i) continue;
          const gap = Math.abs(i - r), F = dt * Math.sqrt(area[i]) / (gap === 1 || gap === N ? dx : dx * 1.4142), raised = h[i] + dt * 40 * lift[i];
          h[i] = Math.min(raised, (raised + F * h[r]) / (1 + F));
        }
        slump(.95, 1);
      }
      return { down, area };
    };
    erode(34, .4);

    /* Twice as fine, with some new roughness for the water to work on. */
    const coarse = h, coarseLift = lift; N = 512; dx = L / N; h = new Float32Array(N * N); lift = new Float32Array(N * N);
    const sample = (A, n, x, y) => { x = clamp(x, 0, n - 1.001); y = clamp(y, 0, n - 1.001); const i = x | 0, j = y | 0, u = x - i, k = j * n + i; return mix(mix(A[k], A[k + 1], u), mix(A[k + n], A[k + n + 1], u), y - j); };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i; lift[k] = sample(coarseLift, 256, i / 2 - .25, j / 2 - .25);
      h[k] = sample(coarse, 256, i / 2 - .25, j / 2 - .25) + 16 * (fbm(at(i) / 90, at(j) / 90, 4) - .5) * smooth(0, .3, lift[k]);
    }
    erode(7, .25);

    /* Single raindrops roll down, pick up soil while they speed up and drop it
     * when they slow: this scores the small gullies and builds the fans. */
    for (let d = 0; d < drops; d++) {
      let x = 1 + rnd() * (N - 3), y = 1 + rnd() * (N - 3), vx = 0, vy = 0, v = 1, water = 1, soil = 0;
      for (let t = 0; t < 48; t++) {
        const i = x | 0, j = y | 0, u = x - i, q = y - j, k = j * N + i, a = h[k], b = h[k + 1], c = h[k + N], g = h[k + N + 1];
        vx = vx * .12 - mix(b - a, g - c, q) * .88; vy = vy * .12 - mix(c - a, g - b, u) * .88;
        const l = Math.hypot(vx, vy); if (l < 1e-6) break; vx /= l; vy /= l;
        const X = x + vx, Y = y + vy; if (X < 1 || Y < 1 || X > N - 3 || Y > N - 3) break;
        const fall = mix(mix(a, b, u), mix(c, g, u), q) - sample(h, N, X, Y), most = Math.max(fall, .02) * v * water * 5;
        const put = m => { h[k] += m * (1 - u) * (1 - q); h[k + 1] += m * u * (1 - q); h[k + N] += m * (1 - u) * q; h[k + N + 1] += m * u * q; };
        if (fall < 0 || soil > most) { const m = fall < 0 ? Math.min(-fall, soil) : (soil - most) * .3; soil -= m; put(m); }
        else { const m = Math.min((most - soil) * .3, fall); soil += m; put(-m * .5); for (const o of [-1, 2, -N, N + N]) h[k + o] -= m * .125; }
        v = Math.sqrt(Math.max(0, v * v + fall * .5)); water *= .98; x = X; y = Y;
      }
    }
    slump(.9, 3);
    for (let k = (N - 4) * N; k < N * N; k++) h[k] = h[(N - 5) * N + k % N];   // the fixed outlet row would show as a step

    /* The river on the flood plain: each bend creeps outwards, driven by the
     * curvature just upstream (Howard & Knutson 1984), is held off by the
     * valley walls, and cuts through its own neck when a loop closes. Points
     * run downstream, 12 m apart. */
    let river = [];
    for (let z = 6 - L / 2; z < L / 2; z += 12) river.push([line(z) + 7 * (Math.sin((z + VZ) / 47 + 2 * Math.sin((z + VZ) / 201)) + .6 * Math.sin((z + VZ) / 31 + 1)) * smooth(-1400, -1000, z), z]);
    const spaced = p => {
      const o = [p[0]]; let left = 12;
      for (let i = 1; i < p.length; i++) { let [x, z] = p[i - 1], l = Math.hypot(p[i][0] - x, p[i][1] - z); while (l >= left) { x += (p[i][0] - x) * left / l; z += (p[i][1] - z) * left / l; o.push([x, z]); l -= left; left = 12; } left -= l; }
      o.push(p[p.length - 1]); return o;
    };
    for (let t = 0; t < 200; t++) {
      const n = river.length, o = river.map(p => p.slice()), turn = new Float32Array(n); let sum = 0, weight = 0;
      for (let i = 1; i < n - 1; i++) { const ax = river[i][0] - river[i - 1][0], az = river[i][1] - river[i - 1][1], bx = river[i + 1][0] - river[i][0], bz = river[i + 1][1] - river[i][1]; turn[i] = (ax * bz - az * bx) / (Math.sqrt((ax * ax + az * az) * (bx * bx + bz * bz)) || 1); }
      for (let i = 1; i < n - 1; i++) {
        const [ax, az] = river[i - 1], [x, z] = river[i], [bx, bz] = river[i + 1], l = Math.hypot(bx - ax, bz - az) || 1, nx = (az - bz) / l, nz = (bx - ax) / l;
        const bend = clamp((turn[i - 1] + 2 * turn[i] + turn[i + 1]) / 4, -.4, .4); sum = sum * .72 + bend; weight = weight * .72 + 1;
        const creep = (bend - 2.4 * sum / weight) * 7, off = x - line(z), free = smooth(-1450, -1000, z) * smooth(L / 2, L / 2 - 200, z) * (creep * nx * off > 0 ? smooth(90, 36, Math.abs(off)) : 1);
        o[i][0] += nx * creep * free + (ax + bx - 2 * x) * .06; o[i][1] += nz * creep * free + (az + bz - 2 * z) * .06;
      }
      for (let i = 0; i < o.length; i++) for (let j = i + 6; j < Math.min(o.length, i + 70); j++) if (Math.hypot(o[i][0] - o[j][0], o[i][1] - o[j][1]) < 28) { o.splice(i + 1, j - i - 1); break; }
      river = spaced(o);
    }

    /* Its bed falls steadily downstream; the plain beside it is filled with
     * what the floods left behind, and the channel is cut into that. */
    const wide = z => 2.5 + 5.5 * smooth(-1700, -100, z), ground = (x, z) => sample(h, N, (x + L / 2) / dx - .5, (z + L / 2) / dx - .5);
    let bed = 1e9; const beds = river.map(([x, z]) => bed = Math.min(bed - .02, ground(x, z)));
    const reach = 26, near = new Float32Array(N * N).fill(1e9), nearBed = new Float32Array(N * N);
    river.forEach(([x, z], p) => {
      const i0 = Math.round((x + L / 2) / dx - .5), j0 = Math.round((z + L / 2) / dx - .5);
      for (let j = Math.max(0, j0 - reach); j <= Math.min(N - 1, j0 + reach); j++) for (let i = Math.max(0, i0 - reach); i <= Math.min(N - 1, i0 + reach); i++) {
        const k = j * N + i, d = Math.hypot(at(i) - x, at(j) - z); if (d < near[k]) { near[k] = d; nearBed[k] = beds[p]; }
      }
    });
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, d = near[k]; if (d > 250) continue;
      const w = wide(at(j)), plain = nearBed[k] + 1.6 + .014 * d + 1.6 * (fbm(at(i) / 55, at(j) / 55, 3) - .5), soft = 6, t = clamp(.5 + (h[k] - plain) / (2 * soft), 0, 1);
      h[k] = mix(mix(h[k], mix(plain, h[k], t) + soft * t * (1 - t), smooth(250, 180, d)), nearBed[k], smooth(w + 9, w, d));
    }
    const base = ground(0, 0); for (let k = 0; k < h.length; k++) h[k] -= base;

    /* Side streams: wherever enough hillside drains through one cell. Each point
     * is drawn towards its neighbours up and down stream, which turns the
     * stairs of the grid into bends. */
    const down = new Int32Array(N * N), area = new Float32Array(N * N), up = new Int32Array(N * N).fill(-1), creeks = [], wet = [];
    drain(down, new Int32Array(N * N), area);
    for (let k = 0; k < N * N; k++) if (area[k] > 45000 && near[k] > 7) { wet.push(k); const d = down[k]; if (up[d] < 0 || area[k] > area[up[d]]) up[d] = k; }
    let px = Float32Array.from(down, (_, k) => at(k % N)), pz = Float32Array.from(down, (_, k) => at((k / N) | 0));
    for (let t = 0; t < 6; t++) { const x = px.slice(), z = pz.slice(); for (const k of wet) if (up[k] >= 0) { px[k] = .4 * x[k] + .3 * (x[down[k]] + x[up[k]]); pz[k] = .4 * z[k] + .3 * (z[down[k]] + z[up[k]]); } }
    for (const k of wet) if (down[k] !== k) creeks.push(px[k], pz[k], px[down[k]], pz[down[k]], Math.min(3, .004 * Math.sqrt(area[k])));

    /* The village: a lane down to a bridge, cabins on both sides of it. */
    const curve = (p, step) => {
      const o = [];
      for (let i = 0; i < p.length - 1; i++) {
        const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)], n = Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / step);
        for (let k = 0; k < n; k++) { const t = k / n; o.push([0, 1].map(q => .5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t))); }
      }
      return o;
    };
    const lane = curve([[-230, -420], [-150, -260], [-96, -150], [-58, -78], [-20, -28], [18, 14], [36, 58], [44, 100], [60, 150], [110, 190], [190, 210], [260, 290], [290, 420]], 6);
    const byway = curve([[14, 9], [52, 2], [84, -22], [96, -58]], 6), plots = [{ x: -14, z: 62, yaw: 0, w: 8.4, l: 11, kind: 'first' }, { x: -58, z: 8, yaw: .45, w: 8.4, l: 17, kind: 'church' }], lanterns = [];
    const gap = (list, x, z) => list.reduce((m, p) => Math.min(m, Math.hypot(p[0] - x, p[1] - z)), 1e9), beside = (path, i, side, off) => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l;
      return { x: path[i][0] - tz * side * off, z: path[i][1] + tx * side * off, yaw: Math.atan2(tz * side, -tx * side) };
    };
    for (const path of [byway, lane]) for (let i = 2; i < path.length; i++) for (const side of [-1, 1]) {
      if (path[i][1] > 96 || path[i][1] < -84) continue;
      const s = beside(path, i, side, 11 + 8 * rnd()), clear = plots.every(o => Math.hypot(o.x - s.x, o.z - s.z) > (o.kind === 'church' ? 27 : 21));
      if (!clear || rnd() < .2 || gap(river, s.x, s.z) < 20 || Math.min(gap(lane, s.x, s.z), gap(byway, s.x, s.z)) < 9 || (s.z > 50 && Math.abs(s.x + 14) < 18)) continue;
      plots.push({ x: s.x, z: s.z, yaw: s.yaw + (rnd() < .5 ? 1.571 : 0) + (rnd() - .5) * .35, w: 7.4 + 1.8 * rnd(), l: 9.5 + 4 * rnd(), kind: 'cabin' });
    }
    const homes = plots.filter((_, i) => i < 2 || i % 4);   // here and there a gap
    for (const path of [byway, lane]) for (let i = 3, k = 0; i < path.length; i += 4) { const s = beside(path, i, k++ % 2 ? 1 : -1, 3.4); if (s.z > -110 && s.z < 235 && gap(river, s.x, s.z) > 13) lanterns.push(s); }
    let bridge = null, best = 1e9; lane.forEach(([x, z], i) => { const d = gap(river, x, z); if (d < best) { best = d; bridge = { x, z, yaw: Math.atan2(lane[i + 1][0] - x, lane[i + 1][1] - z), l: 30 }; } });
    for (const o of [...homes, ...lanterns, bridge]) o.y = ground(o.x, o.z);
    bridge.y += 2.6;

    /* What the light needs to know: slopes, hollows, and how much of the moon
     * each place can see over the ridges (0..1, soft where the ridge is far). */
    const blur = r => {
      let a = h; for (const st of [1, N]) { const o = new Float32Array(N * N); for (let q = 0; q < N; q++) { const o0 = st === 1 ? q * N : q; let v = 0; for (let i = -r; i <= r; i++) v += a[o0 + clamp(i, 0, N - 1) * st]; for (let i = 0; i < N; i++) { o[o0 + i * st] = v / (2 * r + 1); v += a[o0 + Math.min(N - 1, i + r + 1) * st] - a[o0 + Math.max(0, i - r) * st]; } } a = o; }
      return a;
    };
    const near3 = blur(3), wide12 = blur(12), land = new Float32Array(N * N * 4), mask = new Uint8Array(N * N * 4), H = (i, j) => h[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)];
    const woods = (x, z, y, slope) => smooth(.05, .17, slope) * smooth(1, .7, slope) * smooth(330 + 90 * noise(x / 120, z / 120), 210, y) * smooth(.30, .52, fbm(x / 210 + 4, z / 210, 3));
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, gx = (H(i + 1, j) - H(i - 1, j)) / (2 * dx), gz = (H(i, j + 1) - H(i, j - 1)) / (2 * dx), l = Math.hypot(gx, 1, gz);
      land[k * 4] = h[k]; land[k * 4 + 1] = -gx / l; land[k * 4 + 2] = -gz / l; land[k * 4 + 3] = clamp((h[k] - near3[k]) / 8, -1, 1);
      let lit = 1;
      for (let t = 14; t < 1700 && lit > 0; t *= 1.13) { const y = h[k] + 3 + moon[1] * t; if (y > 900) break; lit = Math.min(lit, .5 + (y - sample(h, N, i + moon[0] * t / dx, j + moon[2] * t / dx)) / (.05 * t + 3)); }
      mask[k * 4] = 255 * smooth(0, 1, lit);
      mask[k * 4 + 1] = 255 * clamp(1 - (near3[k] - h[k]) / 22 - (wide12[k] - h[k]) / 150, .12, 1);
      mask[k * 4 + 2] = 255 * woods(at(i), at(j), h[k], Math.hypot(gx, gz));
      mask[k * 4 + 3] = near[k] < 12 ? 255 : 0;
    }

    /* Spruces grow on slopes that are neither bare rock nor flood plain, below
     * the tree line, thinning out where the ground is poor. */
    const trees = [];
    for (let t = 0; t < 120000 && trees.length < 9000 * 4; t++) {
      const z = 640 - 2500 * Math.pow(rnd(), 1.3), x = line(z) + (rnd() < .5 ? -1 : 1) * (20 + 900 * Math.pow(rnd(), 1.35)), k = Math.floor((z + L / 2) / dx) * N + Math.floor((x + L / 2) / dx), slope = Math.hypot(land[k * 4 + 1], land[k * 4 + 2]), d = near[k]; // slope here is a sine
      const p = woods(x, z, h[k], slope / Math.sqrt(1 - slope * slope)) + (d > 20 && d < 250 ? .035 * smooth(.45, .7, noise(x / 40, z / 40)) : 0);
      if (rnd() > p || d < 18 || area[k] > 45000) continue;
      if (Math.abs(x) < 330 && Math.abs(z) < 440 && (Math.min(gap(lane, x, z), gap(byway, x, z)) < 9 || homes.some(o => Math.hypot(o.x - x, o.z - z) < 12) || (z > 40 && Math.abs(x + 14) < 9 + .10 * z) || (Math.hypot(x, z) < 75 && rnd() < .7))) continue;
      trees.push(x, ground(x, z) - .3, z, (9 + 15 * Math.pow(rnd(), 1.4)) * (1 - .4 * smooth(150, 330, h[k])));
    }

    /* The mesh: rings around the village, each a little wider than the last, so
     * that triangles look the same size from every distance. Beyond the edge
     * the land is mirrored; mist and distance hide the seam. */
    const spokes = 384, rings = 330, mesh = new Float32Array(rings * spokes * 3), fold = v => { v = Math.abs(((v / L + .5) % 2 + 2) % 2); return ((v > 1 ? 2 - v : v) - .5) * L; };
    for (let r = 0; r < rings; r++) for (let a = 0; a < spokes; a++) {
      const R = 14 * (Math.pow(1.0205, r) - 1), t = (a + (r % 4) * .25) / spokes * 6.283185, x = R * Math.sin(t), z = R * Math.cos(t), k = (r * spokes + a) * 3;
      mesh[k] = x; mesh[k + 1] = ground(fold(x), fold(z)); mesh[k + 2] = z;
    }

    /* A tile of repeating noise for clouds, drifts and rock: two kinds of
     * clouds in r and g, and the slope of fine wind ripples in b and a. */
    const T = 256, tile = new Uint8Array(T * T * 4), round = (x, y, per) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), q = (a, b) => lat(((i + a) % per + per) % per, ((j + b) % per + per) % per + per); return mix(mix(q(0, 0), q(1, 0), u), mix(q(0, 1), q(1, 1), u), v); };
    const layers = (x, y, per, o) => { let a = .5, v = 0, n = 0; for (let k = 0; k < o; k++) { v += a * round(x * per / T, y * per / T, per); n += a; a *= .55; per *= 2; } return v / n; };
    const ripple = (x, y) => layers(x, y, 10, 4);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const k = (y * T + x) * 4, r = ripple(x, y);
      tile[k] = 255 * smooth(.18, .82, layers(x, y, 5, 5)); tile[k + 1] = 255 * smooth(.18, .82, layers(x, y, 9, 5));
      tile[k + 2] = clamp(127.5 + 1100 * (ripple(x + 1, y) - r), 0, 255); tile[k + 3] = clamp(127.5 + 1100 * (ripple(x, y + 1) - r), 0, 255);
    }
    const out = { land, mask, tile, mesh, spokes, rings, trees: new Float32Array(trees), river: curve(river, 4).map(p => [p[0], p[1], wide(p[1])]), creeks: new Float32Array(creeks), lane, byway, homes, lanterns, bridge };
    self.postMessage(out, [land.buffer, mask.buffer, tile.buffer, mesh.buffer]);
  };
}

/* ------------------------------------------------- things that are built */

/* A spruce, one unit tall: whorls of drooping boughs. Each bough is a flat
 * frond that holds the snow, with a fringe of twigs hanging below it. */
const growSpruce = rnd => {
  const pos = [], nrm = [], tag = [], whorls = 24 + Math.floor(rnd() * 5), girth = rnd.range(.17, .225), droop = rnd.range(.35, .75);
  const strip = (rows, kind) => {
    for (let i = 0; i < rows.length - 1; i++) for (const [r, s] of [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]]) {
      const e = rows[i + r]; pos.push(...e[s]); nrm.push(...e[2 + s]); tag.push(s * 2 - 1, e[4], kind);
    }
  };
  for (let k = 0; k < whorls; k++) {
    const h = .05 + .93 * Math.pow(k / whorls, .92), reach = girth * Math.pow(1 - h, .82) + .008, n = 9 + Math.floor(rnd() * 3), first = rnd() * 6.28;
    for (let b = 0; b < n; b++) {
      const a = first + (b + rnd.range(-.25, .25)) * 6.283 / n, r = reach * rnd.range(.72, 1.15), dx = Math.sin(a), dz = Math.cos(a), y0 = h + rnd.range(-.01, .01), sag = droop * rnd.range(.7, 1.3), frond = [], fringe = [];
      for (let i = 0; i <= 4; i++) {
        const s = i / 4, x = dx * r * s, z = dz * r * s, y = y0 + r * (.22 * s - sag * s * s), w = r * .19 * (.25 + Math.sin(Math.min(1, s * 1.12) * 3.1)) * (s > .9 ? .5 : 1), hang = r * .30 * (1 - .75 * s) + .004;
        frond.push([[x - dz * w, y - .35 * w, z + dx * w], [x + dz * w, y - .35 * w, z - dx * w], [-dz * .6 + dx * .25, .8, dx * .6 + dz * .25], [dz * .6 + dx * .25, .8, -dx * .6 + dz * .25], s]);
        fringe.push([[x, y, z], [x, y - hang, z], [dx * .5 + dz * .5, .5, dz * .5 - dx * .5], [dx * .9, -.3, dz * .9], s]);
      }
      strip(frond, 0); strip(fringe, 1);
    }
  }
  return { pos, nrm, tag };
};

/* Everything with corners: cabins, church, bridge, lanterns. Returns one mesh
 * and the list of lamps in it. Materials: 0 timber, 1 roof snow, 2 window,
 * 3 dark trim, 4 stone, 5 lantern glass, 6 snow, 7 icicles. */
const buildVillage = (world, rnd) => {
  const pos = [], nrm = [], tag = [], lamps = [], chimneys = [];
  let put, turn;
  const place = (o, y = o.y) => { const c = Math.cos(o.yaw), s = Math.sin(o.yaw); turn = (a, b, d) => [a * c + d * s, b, d * c - a * s]; put = (a, b, d) => { const t = turn(a, b, d); return [o.x + t[0], y + t[1], o.z + t[2]]; }; };
  /* Corners go round anticlockwise as seen from outside. */
  const quad = (a, b, c, d, mat, uv = [0, 0, 1, 1], id = 0) => {
    const n = M.norm(M.cross(M.sub(b, a), M.sub(d, a))), w = turn(...n), at = [[a, uv[0], uv[1]], [b, uv[2], uv[1]], [c, uv[2], uv[3]], [d, uv[0], uv[3]]];
    for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...put(...at[i][0])); nrm.push(...w); tag.push(at[i][1], at[i][2], mat, id); }
  };
  const box = (x0, y0, z0, x1, y1, z1, mat, id) => {
    const X = x1 - x0, Y = y1 - y0, Z = z1 - z0;
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], mat, [x0, y0, x1, y1], id); quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], mat, [x0, y0, x0 + X, y1], id);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], mat, [z0, y0, z0 + Z, y1], id); quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], mat, [z0, y0, z0 + Z, y0 + Y], id);
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], mat, [0, 0, X, Z], id); quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], mat, [0, 0, X, Z], id);
  };
  const lamp = (p, n, area, kind) => lamps.push({ p, n, area, kind }) - 1;
  /* side 0 front, 1 back, 2 right, 3 left; u along the wall, half = distance of the wall */
  const pane = (side, u, y, half, w, h, first = 0) => {
    const f = [[1, 0, 0, 1], [-1, 0, 0, -1], [0, -1, 1, 0], [0, 1, -1, 0]][side], c = (a, b, out) => [f[0] * a + f[2] * (half + out), b, f[1] * a + f[3] * (half + out)];
    const rect = (a0, b0, a1, b1, out, mat, uv, id) => quad(c(a0, b0, out), c(a1, b0, out), c(a1, b1, out), c(a0, b1, out), mat, uv, id);
    const id = lamp(put(...c(u, y, .05)), turn(f[2], 0, f[3]), w * h, first ? 'first' : 'window');
    rect(u - w / 2 - .13, y - h / 2 - .13, u + w / 2 + .13, y + h / 2 + .13, .03, 3); rect(u - w / 2, y - h / 2, u + w / 2, y + h / 2, .06, 2, [first, 0, first + 1, 1], id);
    const s = c(u - w / 2 - .16, y - h / 2 - .16, -.02), e = c(u + w / 2 + .16, y - h / 2 + .02, .24); box(Math.min(s[0], e[0]), s[1], Math.min(s[2], e[2]), Math.max(s[0], e[0]), e[1], Math.max(s[2], e[2]), 6);
  };
  const roof = (w, l, e, r, over, deep) => {
    const k = (r - e) / (w / 2), X = w / 2 + over, y = e - over * k, Z = l / 2 + over;
    for (const s of [1, -1]) {
      const q = (a, b, c, d, m, uv) => s > 0 ? quad(a, b, c, d, m, uv) : quad(b, a, d, c, m, [uv[2], uv[1], uv[0], uv[3]]);
      q([s * X, y + deep, Z], [s * X, y + deep, -Z], [0, r + deep, -Z], [0, r + deep, Z], 1, [0, 0, 1, 1]); q([s * X, y, Z], [s * X, y, -Z], [s * X, y + deep, -Z], [s * X, y + deep, Z], 1, [0, -.3, 1, 0]);
      q([0, r, Z], [s * X, y, Z], [s * X, y + deep, Z], [0, r + deep, Z], 1, [0, .1, 1, .2]); q([s * X, y, -Z], [0, r, -Z], [0, r + deep, -Z], [s * X, y + deep, -Z], 1, [0, .1, 1, .2]);
      q([0, r - .24, Z - .05], [s * X, y - .24, Z - .05], [s * X, y, Z - .05], [0, r, Z - .05], 3, [0, 0, 1, 1]); q([s * X, y, -Z], [s * X, y, Z], [0, r, Z], [0, r, -Z], 3, [0, 0, 1, 1]);
      q([s * X, y - .55, Z], [s * X, y - .55, -Z], [s * X, y + .02, -Z], [s * X, y + .02, Z], 7, [0, 0, 2 * Z, 1]);
    }
  };
  const walls = (w, l, e, r) => {
    const a = w / 2, b = l / 2;
    quad([-a, -2, b], [a, -2, b], [a, e, b], [-a, e, b], 0, [-a, -2, a, e]); quad([a, -2, -b], [-a, -2, -b], [-a, e, -b], [a, e, -b], 0, [-a, -2, a, e]);
    quad([a, -2, b], [a, -2, -b], [a, e, -b], [a, e, b], 0, [-b, -2, b, e]); quad([-a, -2, -b], [-a, -2, b], [-a, e, b], [-a, e, -b], 0, [-b, -2, b, e]);
    quad([-a, e, b], [a, e, b], [0, r, b], [0, r, b], 0, [-a, e, a, r]); quad([a, e, -b], [-a, e, -b], [0, r, -b], [0, r, -b], 0, [-a, e, a, r]);
  };
  for (const o of world.homes) {
    place(o); const { w, l } = o;
    if (o.kind === 'church') {
      walls(w, l, 5, 11.5); roof(w, l, 5, 11.5, .6, .4);
      for (const side of [2, 3]) for (const u of [-5, 0, 5]) pane(side, u, 2.9, w / 2, .9, 2.3);
      const [x, , z] = put(0, 0, l / 2 + 1.6); place({ x, z, yaw: o.yaw }, o.y);
      box(-2.3, -2, -2.3, 2.3, 14, 2.3, 0); for (const side of [0, 2, 3]) pane(side, 0, 11.6, 2.3, 1, 1.7); pane(0, 0, 3.4, 2.3, 1.2, 2);
      for (const [a, b] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) quad([a * 2.9, 13.7, b * 2.9], [b * 2.9, 13.7, -a * 2.9], [0, 27, 0], [0, 27, 0], 1, [0, .3, 1, 1]);
      box(-.09, 26.6, -.09, .09, 29, .09, 3); box(-.6, 27.9, -.09, .6, 28.1, .09, 3);
      continue;
    }
    const e = rnd.range(2.9, 3.4), r = e + w * rnd.range(.55, .68), first = o.kind === 'first';
    walls(w, l, e, r); roof(w, l, e, r, .75, .46);
    if (first) pane(0, 0, 1.62, l / 2, 1.7, 1.5, 1); else for (const u of [-w * .23, w * .23]) if (rnd() < .85) pane(0, u, 1.6, l / 2, 1.05, 1.2);
    pane(0, 0, e + (r - e) * .36, l / 2, .85, .95);
    for (const side of [2, 3]) for (let u = -l / 2 + 1.9; u < l / 2 - 1; u += 2.9) if (rnd() < .62) pane(side, u, 1.6, w / 2, 1.05, 1.2);
    if (rnd() < .7) pane(1, w * .2, 1.6, l / 2, 1.05, 1.2);
    const cx = w * .22, cz = l * rnd.range(-.3, .3), top = r + 1.1;
    box(cx - .45, e, cz - .45, cx + .45, top, cz + .45, 4); box(cx - .55, top, cz - .55, cx + .55, top + .25, cz + .55, 6);
    if (first || rnd() < .75) chimneys.push({ p: put(cx, top + .4, cz), rate: rnd.range(.6, 1.1), due: rnd() });
  }
  const lantern = () => { box(-.06, -1, -.06, .06, 2.5, .06, 3); const id = lamp(put(0, 2.75, 0), [0, 0, 0], 1, 'lantern'); box(-.17, 2.5, -.17, .17, 3, .17, 5, id); box(-.26, 3, -.26, .26, 3.16, .26, 6); };
  for (const o of world.lanterns) { place(o); lantern(); }
  const b = world.bridge, half = b.l / 2, rise = z => 1.7 * (1 - (z / half) ** 2);
  for (let i = 0; i < 10; i++) {
    place(b); const z0 = -half + b.l * i / 10, z1 = z0 + b.l / 10, y = (rise(z0) + rise(z1)) / 2 - .9;
    box(-1.9, y - .5, z0, 1.9, y, z1, 3); box(-1.8, y, z0, 1.8, y + .16, z1, 6);
    for (const s of [-1.8, 1.8]) { box(s - .08, y, z0, s + .08, y + 1.1, z0 + .16, 3); box(s - .07, y + 1, z0, s + .07, y + 1.12, z1, 3); box(s - .12, y + 1.12, z0, s + .12, y + 1.24, z1, 6); }
  }
  for (const z of [-half * .8, half * .8]) for (const s of [-2.1, 2.1]) { place(b); const [x, , d] = put(s, 0, z); place({ x, z: d, yaw: b.yaw }, b.y - 1.1 + rise(z)); lantern(); }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), tag: new Float32Array(tag), lamps, chimneys };
};

/* A snowflake as seen under a lens: white on transparent. One arm is drawn
 * and turned six times; kind sets the habit, from ferny star to plain plate. */
const drawFlake = (size, kind, rnd) => {
  const sheet = () => { const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); g.translate(size / 2, size / 2); g.lineCap = g.lineJoin = 'round'; g.fillStyle = g.strokeStyle = '#fff'; return g; };
  const [n, len, from, sub, core, tip] = [[7, .42, .24, 1, .13, 0], [15, .56, .12, 1, .06, 0], [5, .30, .44, 0, .34, 0], [3, .30, .34, 0, .22, .17], [7, .40, .32, 1, .20, .09], [2, .12, .62, 0, .56, 0]][kind % 6];
  const g = sheet(), R = size * .47, limbs = [[0, 0, 0, 1, .022]];
  const limb = (x, y, a, l, w, deeper) => {
    limbs.push([x, y, x + Math.sin(a) * l, y + Math.cos(a) * l, w]);
    if (deeper) for (let t = .07; t < l * .8; t += .075) for (const s of [-1, 1]) limb(x + Math.sin(a) * t, y + Math.cos(a) * t, a + s * 1.0472, (l - t) * .36 + .006, w * .72);
  };
  for (let i = 0; i < n; i++) {
    const t = from + (.96 - from) * (i + rnd() * .45) / n, l = len * Math.sin(Math.min(1, (1 - t) * 1.7) * 1.57) * (.5 + .5 * Math.sin(t * 3.1)) * rnd.range(.6, 1.12) + .02;
    for (const s of [-1, 1]) limb(0, t, s * 1.0472, l * (1 - .25 * t), .014, sub && l > .09);
  }
  const hexagon = (g, y, r) => { g.beginPath(); for (let i = 0; i < 6; i++) g.lineTo(r * Math.sin(i * 1.0472) * R, -(y + r * Math.cos(i * 1.0472)) * R); g.closePath(); };
  // Three layers, thin film to thick ridge. Each is drawn solid and laid on once, so that crossings do not pile up.
  for (const [wide, plate, alpha] of [[2.4, 1, .30], [1.15, 0, .42], [.42, 0, 1]]) {
    const q = sheet();
    for (let k = 0; k < 6; k++) {
      for (const [x0, y0, x1, y1, w] of limbs) { q.lineWidth = Math.max(.6, w * R * wide); q.beginPath(); q.moveTo(x0 * R, -y0 * R); q.lineTo(x1 * R, -y1 * R); q.stroke(); }
      if (tip) { hexagon(q, 1 - tip, tip); if (plate) q.fill(); else { q.lineWidth = .012 * R; q.stroke(); } }
      q.rotate(1.0471976);
    }
    if (plate) { hexagon(q, 0, core); q.fill(); } else for (const f of [1, .7, .42]) { hexagon(q, 0, core * f); q.lineWidth = .014 * f * R; q.stroke(); }
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = alpha; g.drawImage(q.canvas, 0, 0); g.restore();
  }
  return g.canvas;
};

/* --------------------------------------------------------------- shaders */

/* Shared by everything that stands in the valley. */
SFS.glsl.valley = `
const float LAND = ${LAND}., INK = ${INK}., GLOW = ${GLOW}.;
const vec3 MOONLIGHT = vec3(.42, .74, 1.), LAMPLIGHT = vec3(1., .50, .15);
uniform sampler2D uLand, uMask, uInk, uGlow, uSnow, uNoise;
uniform vec3 uEye, uMoon; uniform vec2 uDrift, uRes; uniform float uHaze, uCover, uAurora, uTime;
// Which parts of the sky are clouded: more than uCover is cloud. There is always a thin place above the village.
float cloudMap(vec2 q){
  vec2 e = (q - vec2(-10., -700.)) / vec2(620., 900.); float open = exp(-dot(e, e));
  return texture(uNoise, q / 3100. + uDrift).r * .74 + texture(uNoise, q / 1050. + uDrift * 2.2 + .37).g * .26 - .30 * open;
}
float moonAt(vec3 p, float seen){
  vec2 q = p.xz + uMoon.xz / uMoon.y * (560. - p.y);
  return seen * (1. - .84 * smoothstep(uCover - .06, uCover + .18, cloudMap(q)));
}
vec3 skyLight(vec3 n){ return (vec3(.0062, .0285, .0600) * (.60 + .40 * n.y) + OXYGEN * .018 * uAurora) * (1.1 - .5 * uCover); }
vec3 airColour(vec3 d){
  float toward = max(dot(d, uMoon), 0.);
  return vec3(.0058, .0225, .0410) + vec3(.036, .076, .098) * pow(toward, 4.) + OXYGEN * .008 * uAurora;
}
// Mist that thins with height, solved exactly along the ray.
vec3 throughAir(vec3 c, vec3 p){
  vec3 d = p - uEye; float l = length(d), a = max(uEye.y, -30.) / 150., b = max(p.y, -30.) / 150., s = b - a;
  float mean = abs(s) < .002 ? exp(-a) : (exp(-a) - exp(-b)) / s;
  return mix(airColour(d / l), c, exp(-uHaze * l * (mean + .05)));
}
vec3 lampAt(vec2 q){ vec2 u = q / GLOW + .5; return texture(uGlow, u).rgb * step(max(abs(u.x - .5), abs(u.y - .5)), .495); }
`;

const GROUND_VS = `
layout(location=0) in vec3 aPos; uniform mat4 uVP; out vec3 vP; out float vMoon;
void main(){ vP = aPos; vMoon = moonAt(aPos, 1.); gl_Position = uVP * vec4(aPos, 1.); }`;
const GROUND_FS = `
in vec3 vP; in float vMoon; layout(location=1) out vec4 o1; uniform vec3 uFwd; uniform float uGlint, uFine;
void main(){
  vec2 q = vP.xz, u = q / LAND + .5, fold = 1. - 2. * mod(floor(u), 2.);
  vec4 land = texture(uLand, u), mask = texture(uMask, u), snow = texture(uSnow, u);
  float far = length(vP - uEye), edge = max(abs(q.x), abs(q.y)) / INK;
  vec4 ink = edge < .5 ? texture(uInk, q / INK + .5) * smoothstep(.5, .46, edge) : vec4(0., 0., mask.a, 0.);
  const mat2 A = mat2(.80, .60, -.60, .80), B = mat2(.34, -.94, .94, .34);   // turned tiles, so that no repeat lines up with another
  vec4 n1 = texture(uNoise, A * q / 420.), n2 = texture(uNoise, B * q / 93. + .3), n3 = uFine < .5 ? vec4(.5) : texture(uNoise, far < 300. ? q / 7.3 : A * q.yx / 176.);
  float clear = smoothstep(1400., 250., far), close = smoothstep(260., 60., far), distant = smoothstep(340., 800., far);   // the third look serves footprints near by and crags far away
  n1.ba = (n1.ba - .5) * A + .5; n2.ba = mix(vec2(.5), (n2.ba - .5) * B + .5, clear); n2.rg = mix(vec2(.5), n2.rg, .35 + .65 * clear);
  vec3 n = vec3(land.y * fold.x, 0., land.z * fold.y); float steep = length(n.xz) / sqrt(max(1. - dot(n.xz, n.xz), .02));

  // How much ground the snow hides: hollows fill first, bare rock last.
  float craggy = smoothstep(.70, 1.05, steep + (n1.r - .5) * .40 + (n2.g - .5) * .25 + (n3.r - .5) * .42 * distant);
  float cover = smoothstep(-.012, .035, snow.r - .052 * n2.r - .018 * mix(.5, n3.g, close) - .30 * craggy * (.35 + n2.r));
  float ice = smoothstep(.42, .60, ink.b + (n2.g - .5) * .10);
  float dusted = smoothstep(.40, .72, n1.g * .5 + n2.r * .5 + snow.r * .35 - .12), trod = ink.g * (.65 + .35 * n3.r);

  // Fine relief: rock roughness, wind ripples, footprints in the lane.
  vec2 relief = (n1.ba - .5) * (.12 + 1.3 * craggy) + (n2.ba - .5) * (.14 + .8 * craggy + .5 * trod) + (n3.ba - .5) * (.14 * close + .7 * trod + (.10 + 1.1 * craggy) * distant);
  n.xz -= relief * (1. - .9 * ice); n.y = 1. - .6 * min(dot(n.xz, n.xz), 1.); n = normalize(n);

  vec3 bare = mix(vec3(.040, .060, .058), vec3(.060, .072, .082) * (.55 + .9 * n1.r * n2.g), craggy) * (.6 + .7 * n3.r);
  vec3 albedo = mix(bare, vec3(.90, .94, .97), max(cover, .30 - .3 * craggy) * (1. - .52 * trod));
  albedo = mix(albedo, albedo * vec3(.16, .23, .25), mask.b * .72 * smoothstep(700., 2600., far));   // woods too far away to draw tree by tree
  float seen = mask.r * (1. - .86 * ink.r), hollow = mask.g * (1. - .62 * ink.a);
  float moon = vMoon * seen * max(dot(n, uMoon) * .92 + .08, 0.);
  vec3 lamp = lampAt(q);
  vec3 c = albedo * (MOONLIGHT * .82 * moon + skyLight(n) * hollow + lamp * (.75 + .25 * n.y));

  // The frozen river: dark, smooth, and a mirror for the sky and the windows.
  if (ice > .01) {
    vec3 d = normalize(vP - uEye), m = normalize(vec3((n1.ba - .5) * .10 + (n3.ba - .5) * .05, 1.).xzy), r = reflect(d, m);
    float glance = .05 + .95 * pow(1. - max(dot(-d, m), 0.), 4.), crack = smoothstep(.035, .0, abs(n2.r - .5)) + .6 * smoothstep(.03, 0., abs(n1.g - .47));
    vec3 sheen = mix(vec3(.13, .27, .35), vec3(.020, .050, .085), smoothstep(0., .55, r.y)) + OXYGEN * .09 * uAurora + MOONLIGHT * (1.3 * pow(max(dot(r, uMoon), 0.), 24.) + .8 * pow(max(dot(r, uMoon), 0.), 4.)) * seen;
    vec3 warm = vec3(0.); for (int i = 1; i < 6; i++) warm += lampAt(q + d.xz * float(i * i) * 1.6);
    vec3 icy = vec3(.007, .024, .032) + sheen * (glance * 2.2 + .16) + warm * .16 + crack * vec3(.018, .045, .055) * (.4 + moon);
    c = mix(c, icy, ice * (1. - .85 * dusted));
  }
  // Single crystals that happen to face the right way.
  if (far < 60. && uGlint > .01) { vec2 g = q * 46.; vec3 h = hash33(vec3(floor(g), floor(dot(uEye, vec3(1.7)) * .6))); float f = length(fract(g) - .5); c += (MOONLIGHT * moon + lamp) * step(.991, h.x) * h.y * h.y * 5. * smoothstep(.5, .1, f) * smoothstep(60., 8., far) * cover * uGlint; }
  c = throughAir(c, vP);
  c = mix(c, airColour(normalize(vP - uEye)) * 1.5, .85 * smoothstep(.45, .9, -uFwd.y) * smoothstep(1800., 2650., edge * INK + 700. * (n1.r - .5)));   // seen from above, mist lies over the edge of the map
  o = vec4(c, 1.); o1 = vec4(far, 0., 0., 1.);
}`;

const HOUSE_VS = `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec4 aTag;
uniform mat4 uVP; uniform sampler2D uLit; out vec3 vP; out vec3 vN; out vec2 vU; flat out float vLit; flat out vec2 vM;
void main(){ vP = aPos; vN = aNrm; vU = aTag.xy; vM = aTag.zw; vLit = texelFetch(uLit, ivec2(int(aTag.w + .5), 0), 0).r; gl_Position = uVP * vec4(aPos, 1.); }`;
const HOUSE_FS = `
in vec3 vP; in vec3 vN; in vec2 vU; flat in float vLit; flat in vec2 vM; layout(location=1) out vec4 o1;
uniform float uLoad, uSquint;
// A room seen through six small panes: curtains, a candle on the sill, a paper star.
vec3 windowLight(vec2 u, float id){
  float first = step(1., u.x); u.x -= first; vec2 grid = mix(vec2(2., 3.), vec2(4., 3.), first);
  float bars = max(smoothstep(.035, .015, abs(fract(u.x * grid.x + .5) - .5) / grid.x * 2.), smoothstep(.035, .015, abs(fract(u.y * grid.y + .5) - .5) / grid.y * 2.));
  float h = hash11(id + .5), curtain = smoothstep(.30, .42, abs(u.x - .5) + .06 * sin(u.y * 5. + h * 6.) * (1. - u.y));
  vec3 c = mix(vec3(1., .40, .085), vec3(1., .54, .18), h) * (.55 + .75 * exp(-3.5 * dot(u - vec2(.5, .45), u - vec2(.5, .45))));
  c *= mix(1., .42 + .16 * sin(u.x * 90.), curtain);
  if (first > .5) {
    vec2 k = (u - vec2(.30, .05)) * vec2(1.13, 1.); float wax = step(abs(k.x), .022) * step(k.y, .16), flame = exp(-dot((k - vec2(0., .20)) * vec2(1.8, 1.), (k - vec2(0., .20)) * vec2(1.8, 1.)) * 900.);
    vec2 s = (u - vec2(.52, .68)) * vec2(1.13, 1.); float a = atan(s.x, s.y), star = smoothstep(.012, 0., length(s) * (1. + .42 * cos(a * 6.)) - .085);
    c = mix(c, vec3(1., .74, .42) * 1.5, star * (.75 + .25 * cos(a * 12.))) * (1. - .6 * wax) + vec3(1., .72, .36) * 4. * flame; c *= 1. - .85 * step(abs(s.x), .004) * step(.09, s.y);
  }
  return c * (1. - .93 * bars) * (1. - .25 * smoothstep(.25, .0, u.y));
}
void main(){
  vec3 n = normalize(vN); float mat = vM.x, glow = 0., seen = texture(uMask, vP.xz / LAND + .5).r, high = vP.y - texture(uLand, vP.xz / LAND + .5).r;
  vec4 n2 = texture(uNoise, vP.xz / 9. + vP.y * .13); vec3 albedo = vec3(.05, .036, .027), emit = vec3(0.);
  if (mat < .5) { float log = fract(vU.y / .27); albedo = vec3(.085, .055, .038) * (.55 + .6 * hash11(floor(vU.y / .27) + .5)) * (.35 + .65 * smoothstep(0., .25, log) * smoothstep(1., .8, log)) * (.7 + .6 * n2.g); n.y += (log - .5) * .5; }
  else if (mat < 1.5) { vec2 e = vec2(min(vU.y, 1. - vU.y) * 7., min(vU.x, 1. - vU.x) * 16.); albedo = mix(vec3(.05, .055, .06), vec3(.90, .94, .97), smoothstep(-.1, .12, uLoad - .35 * n2.r)); n.y -= .45 * (1. - smoothstep(0., 1., e.x)); n.xz += (n2.ba - .5) * .35; }
  else if (mat < 2.5) { emit = windowLight(vU, vM.y) * 5.2 * vLit; albedo = vec3(.02, .03, .04); }
  else if (mat < 3.5) albedo = vec3(.050, .036, .028);
  else if (mat < 4.5) albedo = vec3(.11, .11, .11) * (.5 + .8 * n2.r);
  else if (mat < 5.5) emit = vec3(1., .60, .22) * 9. * vLit;
  else if (mat < 6.5) { albedo = vec3(.90, .94, .97); n.xz += (n2.ba - .5) * .4; }
  else { float w = vU.x * 3.1, k = fract(w) - .5, len = .15 + .85 * hash11(floor(w) + floor(vP.x)); if (vU.y < 1. - len * (1. - 4. * k * k) * .9) discard; albedo = vec3(.5, .7, .76); }
  n = normalize(n); emit *= uSquint;
  vec3 c = albedo * (MOONLIGHT * .82 * moonAt(vP, seen) * max(dot(n, uMoon), 0.) + skyLight(n) * (.55 + .45 * n.y));
  // Lamplight that the snow throws back up at walls and eaves.
  c += albedo * lampAt(vP.xz + n.xz * 1.6) * exp(-max(high, 0.) * .32) * (.62 - .38 * n.y) * 1.5 + emit;
  float far = length(vP - uEye); o = vec4(throughAir(c, vP), 1.); o1 = vec4(far, 0., 0., 1.);
}`;

/* Trees are pictures of modelled trees, taken from three heights with their
 * surface directions, and lit again every frame. */
const SPRUCE_VS = `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec3 aTag; uniform float uTilt; uniform vec2 uCell; out vec3 vN; out vec3 vT; out float vIn;
void main(){
  float c = cos(uTilt), s = sin(uTilt); vec3 p = aPos - vec3(0., .5, 0.);
  vec3 v = vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c); vN = vec3(aNrm.x, aNrm.y * c - aNrm.z * s, aNrm.y * s + aNrm.z * c); vT = aTag; vIn = length(aPos.xz) / (.02 + .21 * pow(1. - aPos.y, .82));
  gl_Position = vec4((vec2(v.x * 4., v.y * 2.) + 1. + 2. * uCell) / vec2(4., 3.) - 1., -v.z, 1.);
}`;
const SPRUCE_FS = `
in vec3 vN; in vec3 vT; in float vIn; layout(location=1) out vec4 o1;
void main(){
  float n = noise(vT.xy * vec2(3., 9.) + gl_FragCoord.xy * .02), tooth = abs(fract(vT.y * 13. - (vT.z > .5 ? 0. : abs(vT.x) * 1.3)) - .5) * 2.;
  if (vT.z < .5 ? abs(vT.x) > .35 + .65 * tooth * (.7 + .3 * n) : vT.x > -.5 + 1.5 * tooth * (.4 + .6 * n)) discard;
  float snow = vT.z < .5 ? smoothstep(.40, .58, n + .22 * vIn - .22 * abs(vT.x)) : smoothstep(-.45, -.8, vT.x) * .8, shade = mix(.25, 1., clamp(vIn, 0., 1.)) * (vT.z < .5 ? 1. : .55 - .25 * vT.x);
  o = vec4(snow, shade, 0., 1.); o1 = vec4(normalize(vN) * .5 + .5, 1.);
}`;
const TREE_VS = `
layout(location=0) in vec4 aTree; uniform mat4 uVP; uniform vec3 uRight, uUp, uFwd; uniform vec4 uGust[4]; uniform vec2 uWind;
out vec3 vC; out vec3 vL; out vec3 vP; flat out vec3 vRow; flat out float vCell, vPuff, vFar;
void main(){
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1); float h = aTree.w, id = fract(aTree.x * .137 + aTree.z * .093);
  vec3 foot = aTree.xyz, mid = foot + vec3(0., h * .5, 0.); vec2 sway = uWind * .010 * h * (.6 + .4 * sin(uTime * 1.7 + id * 40.)); vPuff = 0.;
  for (int i = 0; i < 4; i++) { vec2 d = foot.xz - uGust[i].xy; float near = exp(-dot(d, d) / 5200.); sway += normalize(d + .01) * near * uGust[i].z * h * .10; vPuff = max(vPuff, near * uGust[i].w); }
  vP = mid + (uRight * (k.x - .5) * .5 + uUp * (k.y - .5)) * h; vP.xz += sway * k.y; vC = vec3(k, 0.); vCell = floor(id * 4.);
  float tilt = asin(clamp(-uFwd.y, 0., 1.)); vRow = vec3(1. - smoothstep(.15, .55, tilt), 0., smoothstep(.75, 1.15, tilt)); vRow.y = 1. - vRow.x - vRow.z;
  vec4 mask = texture(uMask, foot.xz / LAND + .5); vFar = length(mid - uEye);
  vL = vec3(moonAt(mid, smoothstep(.0, .8, mask.r + h * .006)), mask.g, k.y);
  gl_Position = uVP * vec4(vP, 1.);
}`;
const TREE_FS = `
in vec3 vC; in vec3 vL; in vec3 vP; flat in vec3 vRow; flat in float vCell, vPuff, vFar; layout(location=1) out vec4 o1;
uniform sampler2D uSpruce, uSpruceN; uniform vec3 uRight, uUp, uFwd; uniform float uLoad;
void main(){
  vec4 a = vec4(0.), b = vec4(0.); vec2 u = vec2((vC.x + vCell) * .25, vC.y / 3.);
  vec2 gx = dFdx(u), gy = dFdy(u);
  for (int i = 0; i < 3; i++) if (vRow[i] > .01) { vec2 q = u + vec2(0., float(i) / 3.); a += textureGrad(uSpruce, q, gx, gy) * vRow[i]; b += textureGrad(uSpruceN, q, gx, gy) * vRow[i]; }
  if (a.a < .03) discard;
  vec2 t = a.rg / a.a; vec3 m = b.rgb / max(b.a, .01) * 2. - 1.; vec3 n = normalize(uRight * m.x + uUp * m.y - uFwd * m.z + vec3(0., .001, 0.));
  float snow = t.x * smoothstep(.0, .5, uLoad + .25 * vC.y - .1) * (1. - .85 * vPuff);
  vec3 albedo = mix(vec3(.016, .030, .029), vec3(.72, .79, .82), snow);
  vec3 c = albedo * (MOONLIGHT * .82 * vL.x * max(dot(n, uMoon) * .8 + .2, 0.) * (.35 + .65 * t.y) + skyLight(n) * mix(.35, 1., t.y) * vL.y * 1.15);
  c += albedo * lampAt(vP.xz) * exp(-vC.y * 3.) * 1.1 * t.y;
  o = vec4(throughAir(c, vP), 1.) * a.a; o1 = vec4(vFar, 0., 0., 1.) * a.a;
}`;

/* The ink map, seen from straight above, 1 m to a dot: r moon shadows of trees
 * and houses, g the trodden lane, b river ice, a hollows round trunks and walls.
 * Every stroke runs from a to b, w wide; shadows take the outline of a tree. */
const INK_VS = `
layout(location=0) in vec4 aFrom; layout(location=1) in vec4 aKind; flat out vec4 vA; flat out vec4 vK; out vec2 vQ;
void main(){
  vec2 a = aFrom.xy, b = aFrom.zw, t = b - a; float l = length(t), w = aKind.x + aKind.y; t = l > .01 ? t / l : vec2(1., 0.);
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1., q = (a + b) * .5 + t * k.x * (l * .5 + w) + vec2(-t.y, t.x) * k.y * w;
  vA = aFrom; vK = aKind; vQ = q; gl_Position = vec4(q / INK * 2., 0., 1.);
}`;
const INK_FS = `
flat in vec4 vA; flat in vec4 vK; in vec2 vQ; uniform sampler2D uSpruce;
void main(){
  vec2 t = vA.zw - vA.xy; float along = clamp(dot(vQ - vA.xy, t) / max(dot(t, t), .001), 0., 1.), d = length(vQ - vA.xy - t * along), m = smoothstep(vK.x + vK.y, vK.x - vK.y, d);
  if (vK.z > 3.5) { // the shadow of a tree, softer towards its tip
    float s = dot(vQ - vA.xy, t) / dot(t, t), side = dot(vQ - vA.xy, vec2(-t.y, t.x)) / length(t) / vK.x;
    o = vec4(textureLod(uSpruce, vec2((vK.w + .5 + side * .5) * .25, clamp(s, .005, .995) / 3.), 2.5 + 2. * s).a * .95 * step(0., s) * step(s, 1.) * step(abs(side), 1.), 0., 0., 0.); return;
  }
  o = vec4(equal(vec3(vK.z), vec3(0., 1., 2.)), vK.z == 3.) * m * vK.w;
}`;
const HOUSE_SHADOW_VS = `
layout(location=0) in vec3 aPos;
void main(){ float h = max(aPos.y - texture(uLand, aPos.xz / LAND + .5).r, 0.); vec2 q = aPos.xz - uMoon.xz / uMoon.y * h; gl_Position = vec4(q / INK * 2., 0., 1.); }`;

/* Light that windows and lanterns throw on the snow: a window shines into the
 * half space in front of it, falling off with the square of the distance. */
const GLOW_VS = `
layout(location=0) in vec4 aLamp; layout(location=1) in vec4 aFace; uniform sampler2D uLit; out vec2 vR; flat out vec4 vF; flat out float vLit;
void main(){ vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; vR = k * 34.; vF = vec4(aFace.xy, aLamp.w, aFace.w); vLit = texelFetch(uLit, ivec2(gl_InstanceID, 0), 0).r; gl_Position = vec4((aLamp.xz + vR) / GLOW * 2., 0., 1.); }`;
const GLOW_FS = `
in vec2 vR; flat in vec4 vF; flat in float vLit;
void main(){
  float h = max(vF.z, 1.), d2 = dot(vR, vR) + h * h, lantern = step(dot(vF.xy, vF.xy), .5), facing = mix(max(dot(vR, vF.xy) / sqrt(d2), 0.), .16, lantern);
  float e = vF.w * vLit * facing * h / sqrt(d2) / d2 * 11.; o = vec4(LAMPLIGHT * vec3(1., 1., 1.05) * e * smoothstep(34., 20., length(vR)), 1.);
}`;

/* Snow on the ground. Wind speeds up over slopes and crests as in Liston & Sturm
 * (1998); it moves snow at a rate (u^2 - 4^2) * u, so nothing drifts below 4 m/s. */
const SNOW_FS = `
uniform sampler2D uS; uniform vec4 uAir; uniform float uFall, uSettle, uDt;
const float PX = 1. / 512., DX = LAND / 512.;
float top(vec2 q){ return texture(uLand, q).r + texture(uS, q).r; }
// How much snow the wind carries past a place: it runs faster up a slope and over a crest, slower in the lee.
float carried(vec2 q){
  vec4 l = texture(uLand, q); float up = -dot(l.yz, uAir.xy) / sqrt(max(1. - dot(l.yz, l.yz), .05));
  float u = uAir.z * (1. + clamp(1.1 * up + 1.3 * l.a, -.75, 1.1));
  return .0008 * max(u * u - 16., 0.) * u * smoothstep(.04, .14, texture(uS, q).r);   // only loose new snow, not the crust below it
}
void main(){
  float d = texture(uS, uv).r, here = top(uv), hold = .78;
  float gain = uFall * (1. + .6 * smoothstep(0., 500., here)) - uSettle * d + (carried(uv - uAir.xy * PX) - carried(uv)) / DX;
  for (int i = 0; i < 4; i++) { // slabs that are too steep give snow to the neighbour below
    vec2 q = uv + vec2(i < 2 ? (i == 0 ? PX : -PX) : 0., i < 2 ? 0. : (i == 2 ? PX : -PX)); float there = top(q), s = (here - there) / DX, dq = texture(uS, q).r;
    gain += min(max(-s - hold, 0.) * .5, .2) * dq - min(max(s - hold, 0.) * .5, .2) * d;
  }
  o = vec4(clamp(d + gain * uDt, 0., 3.), 0., 0., 1.);
}`;
const MEAN_FS = `uniform sampler2D uS; void main(){ float s = 0.; for (int i = 0; i < 256; i++) s += texture(uS, .44 + .12 * (vec2(i & 15, i >> 4) + .5) / 16.).r; o = vec4(s / 256.); }`;

/* Falling flakes. They live in boxes that wrap: some around the camera,
 * from very small to large, and one that stays over the village. */
const FLAKE_BOX = `
uniform vec3 uTrail;
int flock(int id){ return id < ${HERO_FLAKES} ? 3 : id % 14 == 13 ? 4 : id % 3; }   // 0 near, 1 far, 2 village, 3 portraits, 4 right before the lens
vec3 flakeAt(int id, vec3 q, out vec3 box){
  int k = flock(id); box = k == 0 ? vec3(15., 13., 15.) : k == 1 ? vec3(70., 60., 70.) : k == 2 ? vec3(430., 120., 380.) : k == 3 ? vec3(9., 7., 9.) : vec3(3.6, 3., 3.6);
  return k == 2 ? vec3(20., 48., 20.) + (q - .5) * box : uEye + (fract(q - uTrail / box) - .5) * box;
}`;
const FLAKE_STEP_FS = `
layout(location=1) out vec4 o1; uniform sampler2D uPos, uVel; uniform vec4 uWind; uniform vec4 uPoke; uniform float uDt; uniform vec4 uGust[4];
vec3 swirl(vec3 p){ return vec3(noise(p), noise(p + 31.7), noise(p + 67.3)); }
vec3 curl(vec3 p){ const float e = .12; vec3 a = swirl(p), x = swirl(p + vec3(e, 0., 0.)) - a, y = swirl(p + vec3(0., e, 0.)) - a, z = swirl(p + vec3(0., 0., e)) - a; return vec3(y.z - z.y, z.x - x.z, x.y - y.x) / e; }
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy); int id = c.y * ${FLAKES[0]} + c.x; vec4 P = texelFetch(uPos, c, 0), V = texelFetch(uVel, c, 0); vec3 box, p = flakeAt(id, P.xyz, box);
  float eddy = box.y / 5.5, strength = uWind.w * (flock(id) == 2 ? 1.6 : 1.);
  vec3 air = vec3(uWind.x, 0., uWind.y) + curl(p / eddy + vec3(0., 0., uTime * .22)) * strength; vec4 land = texture(uLand, p.xz / LAND + .5);
  air.y += -dot(land.yz, air.xz) * exp(-max(p.y - land.r, 0.) / 60.);                      // the wind has to climb what it meets
  for (int i = 0; i < 4; i++) { vec2 d = p.xz - uGust[i].xy; air.xz += normalize(d + .01) * uGust[i].z * 7. * exp(-dot(d, d) / 5200.); }
  vec3 r = p - uEye; float along = max(dot(r, uPoke.xyz), .2); r -= uPoke.xyz * along; float off = length(r) / (.05 + along * .30);
  air += (r / max(length(r), .01) * 5. + cross(uPoke.xyz, r) / max(length(r), .01) * 6. + vec3(0., 2., 0.)) * uPoke.w * exp(-off * off);
  air.y -= .75 + .75 * P.w;
  V.xyz += (air - V.xyz) * (1. - exp(-uDt / .22)); V.w += uDt * (.6 + 2.4 * fract(P.w * 7.3) + length(V.xz) * .4);
  o = vec4(fract(P.xyz + V.xyz * uDt / box), P.w); o1 = V;
}`;
const FLAKE_VS = `
uniform sampler2D uPos, uVel, uDist; uniform mat4 uVP; uniform vec3 uFwd, uHome; uniform vec4 uPoke; uniform vec3 uLens; uniform float uTan, uFade, uHeavy;
out vec2 vQ; flat out vec4 vF; flat out vec4 vS; flat out vec3 vC;
void main(){
  int id = gl_InstanceID, k = flock(id); ivec2 c = ivec2(id % ${FLAKES[0]}, id / ${FLAKES[0]}); vec4 P = texelFetch(uPos, c, 0), V = texelFetch(uVel, c, 0); vec3 box, p = flakeAt(id, P.xyz, box);
  vec3 rel = p - uEye; float d = dot(rel, uFwd), macro = uLens.z, stir = max(dot(rel, uPoke.xyz), .2); stir = length(rel - uPoke.xyz * stir) / (.05 + stir * .34); stir = min(uPoke.w * 1.2, 1.) * exp(-stir * stir);
  float size = k == 3 ? .050 : k == 4 ? .0085 : k == 0 ? .0085 : k == 1 ? .030 : .16; size *= (.7 + .6 * fract(P.w * 13.7)) * (k < 3 ? .9 + 1.1 * uHeavy : 1.) * (k == 4 ? 1. + stir : 1.) * (k == 0 ? 1. + 1.6 * macro : 1.);
  gl_Position = vec4(2., 2., 2., 1.); vF = vS = vec4(0.); vQ = vec2(0.); vC = vec3(0.); if (d < .25) return;
  vec4 a = uVP * vec4(p, 1.), b = uVP * vec4(p - V.xyz / 90. * (1. - .85 * macro), 1.); vec2 s = a.xy / a.w, px = (s - b.xy / b.w) * uRes * .5; if (max(abs(s.x), abs(s.y)) > 1.3) return;
  vec4 g = textureLod(uDist, s * .5 + .5, 0.); float wall = g.a > .5 ? g.r / g.a : 1e5; if (wall < d) return;
  float scale = uRes.y * .5 / uTan, r = size * scale / d, blur = k == 2 ? 0. : uRes.y * uLens.x * abs(1. / d - 1. / uLens.y) * (k == 3 ? .22 : 1.); blur = min(blur, uRes.y * .055);
  float R = max(sqrt(r * r + blur * blur), .8), run = k == 3 ? 0. : min(length(px) * .5, R * 5.) * smoothstep(.0100, .0035, R / uRes.y), light = pow(r * r / (R * R), k == 2 ? 1. : .62) * R / (R + run);
  light *= smoothstep(.25, .8, d) * smoothstep(.5, .36, abs(fract(k == 2 ? P.x : 0.) - .5) * step(1.5, float(k)) * step(float(k), 2.5)) * uFade * (k < 2 || k == 4 ? smoothstep(box.x * .5, box.x * .3, length(p - uEye)) : 1.);
  light = min(light * (k == 1 ? 3. : k == 0 ? 1.7 : k == 2 ? 2.4 : 1.), 1.);
  if (k == 0) light *= mix(smoothstep(.8, 2.4, d), 1., macro);                             // no saucers right in front of the lens
  if (k == 4) light *= step(fract(P.w * 31.7), .12 + macro + stir * 1.5) * (1. + 2. * stir);
  vec2 t = length(px) > .01 ? normalize(px) : vec2(1., 0.), q = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * vec2(R + run, R) * 1.06;
  float high = max(p.y - texture(uLand, p.xz / LAND + .5).r, 0.); vec3 home = uHome - p;
  vC = MOONLIGHT * (.27 + .16 * moonAt(p, 1.)) + skyLight(vec3(0., 1., 0.)) + lampAt(p.xz) * exp(-high * .16) * (k == 2 ? 3.5 : 1.6) + LAMPLIGHT * vec3(1., 1.15, 1.4) * 5. / (2. + dot(home, home));
  vQ = q / R; vF = vec4(run / R, light, k == 3 ? smoothstep(.62, .25, blur / R) : smoothstep(5., 9., R) * smoothstep(.55, .25, blur / R), float(id % 8)); vS = vec4(V.w, .35 + .65 * abs(cos(V.w * .7 + P.w * 9.)), t);
  gl_Position = vec4(s + (t * q.x + vec2(-t.y, t.x) * q.y) / uRes * 2., 0., 1.);
}`;
const FLAKE_FS = `
in vec2 vQ; flat in vec4 vF; flat in vec4 vS; flat in vec3 vC; uniform sampler2D uFlakes;
void main(){
  vec2 q = vQ; q.x -= clamp(q.x, -vF.x, vF.x); float d = length(q), a = smoothstep(1., mix(.62, .10, vF.y * vF.y), d) * (.80 + .35 * d * d);
  if (vF.z > .01) { vec2 u = rot(vS.x) * vec2(vQ.x, vQ.y / vS.y); u = rot(vS.x * .37) * u; float in1 = step(max(abs(u.x), abs(u.y)), .98); vec4 t = texture(uFlakes, (vec2(mod(vF.w, 4.), floor(vF.w / 4.)) + .5 + u * .49) / vec2(4., 2.)); a = mix(a, t.a * in1 * 1.7, vF.z); }
  a *= vF.y; if (a < .002) discard; a = min(a, 1.); o = vec4(vC * (1. + vF.z * .5) * a, a * .75);
}`;

/* Halos of lamps in the mist, smoke from chimneys, snow knocked off trees. */
const HALO_VS = `
layout(location=0) in vec4 aLamp; layout(location=1) in vec4 aFace; uniform mat4 uVP; uniform sampler2D uLit; uniform vec3 uRight, uUp; uniform float uSquint; out vec2 vQ; flat out vec4 vK;
void main(){
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; float lit = texelFetch(uLit, ivec2(gl_InstanceID, 0), 0).r, kind = aFace.z, far = length(aLamp.xyz - uEye);
  float R = kind > 1.5 ? .22 + far * .0035 : 7. + 2. * step(.5, kind) + far * .006; vec3 to = normalize(uEye - aLamp.xyz), p = aLamp.xyz + to * (kind > 1.5 ? .4 : .8) + (uRight * k.x + uUp * k.y) * R;
  float facing = kind > .5 ? 1. : smoothstep(-.35, .6, dot(to.xz, aFace.xy)); vQ = k; vK = vec4(lit * facing * (kind > 1.5 ? 1. : .35 + 260. * uHaze) * smoothstep(3., 30., far) * (kind > 1.5 ? exp(-far / 1100.) : max(uSquint, 1.) * (1. + far * .0004)), kind, 0., 0.); gl_Position = uVP * vec4(p, 1.);
}`;
const HALO_FS = `
in vec2 vQ; flat in vec4 vK; layout(location=1) out vec4 o1;
void main(){ float r = length(vQ), edge = smoothstep(1., .5, r); o = vec4(LAMPLIGHT * vK.x * (vK.y > 1.5 ? 6. * exp(-r * r * 9.) : .060 * edge * (1. / (.10 + r * 2.2) - .28)), 0.); o = max(o, 0.); o1 = vec4(0.); }`;
const PUFF_VS = `
layout(location=0) in vec4 aPuff; layout(location=1) in vec4 aLook; uniform mat4 uVP; uniform vec3 uRight, uUp; out vec2 vQ; out vec3 vP; flat out vec4 vK; flat out vec3 vC;
void main(){
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; vQ = k; vP = aPuff.xyz + (uRight * k.x + uUp * k.y) * aPuff.w; vK = aLook; vK.x *= smoothstep(3., 26., length(aPuff.xyz - uEye)); float seen = texture(uMask, aPuff.xz / LAND + .5).r, high = max(aPuff.y - texture(uLand, aPuff.xz / LAND + .5).r, 0.);
  vC = (MOONLIGHT * .30 * moonAt(aPuff.xyz, .35 + .65 * seen) + skyLight(vec3(0., 1., 0.)) * .8) * mix(.80, 1.9, aLook.y) + lampAt(aPuff.xz) * exp(-high * .14) * .55 + LAMPLIGHT * .045 * exp(-dot(aPuff.xz, aPuff.xz) / 9000. - high * .06) * (1. - aLook.y); gl_Position = uVP * vec4(vP, 1.);
}`;
const PUFF_FS = `
in vec2 vQ; in vec3 vP; flat in vec4 vK; flat in vec3 vC; layout(location=1) out vec4 o1;
void main(){
  float r = dot(vQ, vQ); vec2 u = vQ * .16 + vK.zw; float n = texture(uNoise, u).r * .6 + texture(uNoise, u * 2.7).g * .4, a = vK.x * smoothstep(1., .1, r + (n - .5) * 1.1);
  if (a < .004) discard; float far = length(vP - uEye); o = vec4(throughAir(vC * (.75 + .5 * n), vP), 1.) * a; o1 = vec4(far, 0., 0., 1.) * a;
}`;

/* Everything that hangs in the air, at half size: drifting cloud, sheets of
 * mist on the valley floor, and the aurora behind it all. */
const VIEW_RAY = `uniform vec3 uRight, uUp, uFwd; uniform float uTan; vec3 rayAt(vec2 u){ u = (u * 2. - 1.) * vec2(uRes.x / uRes.y, 1.) * uTan; return normalize(uFwd + uRight * u.x + uUp * u.y); }`;
const AIR_FS = VIEW_RAY + `
uniform sampler2D uDist; uniform int uSteps; uniform float uDeep;
float dither(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
// Looks are up to st metres apart; noise finer than that is read from a coarser level instead of flickering.
vec2 cloudBase(vec3 p){ return p.xz + p.y * vec2(.42, -.25); }
float cloudMass(vec2 q, float l){
  vec2 e = (q - vec2(-10., -700.)) / vec2(620., 900.);
  return textureLod(uNoise, q / 3100. + uDrift, l - 4.6).r * .74 + textureLod(uNoise, q / 1050. + uDrift * 2.2 + .37, l - 3.).g * .26 - .30 * exp(-dot(e, e)) + .16 * smoothstep(1500., 3600., length(q));
}
float cloudAt(vec3 p, float h, float l){
  vec2 q = cloudBase(p); float mass = cloudMass(q, l); if (mass < uCover - .11) return 0.;
  return smoothstep(uCover, uCover + .26, mass + .22 * (textureLod(uNoise, q.yx / 310. - uDrift * 3., l - 1.3).r - .5) - .10 * abs(h - .4)) * min(1., 5. * h * (1. - h));
}
// Three curtains hung round the sky: a lower hem, folds, and rays that fade upwards.
vec3 aurora(vec3 d){
  float a = atan(d.x, -d.z), sum = 0., high = 0.;
  for (float k = 0.; k < 3.; k++) {
    float fold = texture(uNoise, vec2(a * .13 + k * .31, k * .23 + uTime * .0016)).r - .5, h = d.y - .08 - .13 * k - .42 * fold, x = a + fold * 1.2 + k;
    float ray = texture(uNoise, vec2(x * .55, uTime * .0030 + k * .3)).g * .48 + texture(uNoise, vec2(x * 2.6, uTime * .0070 + d.y * .03)).r * .32 + texture(uNoise, vec2(x * 8.3, uTime * .012 + d.y * .05)).g * .20, patchy = smoothstep(.22, .80, texture(uNoise, vec2(a * .21 - uTime * .0021, .7 + k * .17)).g);
    float glow = smoothstep(-.04, .09, h) * exp(-max(h, 0.) * (3.2 + 9. * (1. - ray))) * (.08 + 3.4 * ray * ray * ray * ray) * patchy; sum += glow; high += glow * smoothstep(0., .4, h);
  }
  sum /= 1. + 2.2 * sum;
  return (OXYGEN * vec3(1., 1.04, .92) * sum + vec3(.03, .09, .16) * high / (1. + 2. * high)) * smoothstep(.0, .10, d.y);
}
void main(){
  vec4 g = texture(uDist, uv); float sky = 1. - g.a, far = g.a < .4 ? 3e4 : g.r / g.a, T = 1.; vec3 d = rayAt(uv), sum = vec3(0.), low = vec3(0.); float lowT = 1.;

  // Two sheets of mist. Each is thin, so one look where the ray passes through is enough.
  for (int i = 0; i < 2; i++) {
    float y = i == 0 ? 6. : 84., thick = i == 0 ? 10. : 60., t = (y - uEye.y) / (abs(d.y) < .002 ? .002 : d.y); if (t < 0. || t > 12000.) continue;
    float gap = (far - t) * abs(d.y), hit = clamp(gap / thick + .6, 0., 1.); if (hit <= 0.) continue;
    vec2 q = uEye.xz + d.xz * t; float n = texture(uNoise, q / vec2(760., 1150.) + uDrift * 5. + float(i) * .43).r * .65 + texture(uNoise, q / 260. + uDrift * 9.).g * .35;
    float a = smoothstep(.40, .82, n + (i == 0 ? .04 : -.06)) * hit * (1. - exp(-(i == 0 ? 10. : 18.) * uDeep / (abs(d.y) + .03))) * smoothstep(30., 260., t) * smoothstep(5200., 1500., length(q));
    vec3 c = airColour(d) * 1.35 + MOONLIGHT * .055 * moonAt(vec3(q.x, y, q.y), texture(uMask, q / LAND + .5).r) + (i == 0 ? .10 : .0) * LAMPLIGHT * exp(-dot(q - vec2(10., 5.), q - vec2(10., 5.)) / 9000.);
    low = i == 0 ? c * a : low * (1. - a) + c * a; lowT *= 1. - a;
  }
  // The cloud deck, read at several levels, each lit by what the moon sends through the cloud beyond it.
  // Seen at a grazing angle the levels are drawn together, or they would show up as separate sheets.
  float dy = abs(d.y) < .002 ? .002 : d.y, deep = 145. * mix(.08, 1., smoothstep(.22, .85, abs(dy))), a0 = (575. - deep - uEye.y) / dy, a1 = (575. + deep - uEye.y) / dy, t0 = min(a0, a1), t1 = max(a0, a1), n = float(uSteps);
  if (t1 > 0. && t0 < min(far, 14000.)) {
    float st = (t1 - t0) / n, toward = max(dot(d, uMoon), 0.), jitter = .5 + .5 * (dither(gl_FragCoord.xy) - .5) * smoothstep(.2, .6, abs(dy));
    for (float i = 0.; i < n && T > .03; i++) {
      float t = t0 + st * (i + jitter); if (t < 0. || t > far) continue;
      vec3 p = uEye + d * t; float level = log2(st + t * .012 + 1.), c = cloudAt(p, (p.y - 575. + deep) / (2. * deep), level);
      if (c > .01) {
        float lit = exp(-3.2 * smoothstep(uCover, uCover + .26, cloudMass(cloudBase(p + uMoon * 95.), level) - .02)), a = 1. - exp(-c * mix(1.5, 4.5, smoothstep(.2, .8, abs(dy))) / n / max(abs(dy), .30)); a *= clamp((far - t) * abs(dy) / 40., 0., 1.);
        vec3 col = MOONLIGHT * (.035 + mix(.30, 1.05, smoothstep(.2, .8, -dy)) * lit) * (1. + 1.8 * pow(toward, 6.)) + vec3(.006, .019, .032); sum += T * a * mix(airColour(d), col, exp(-t * uHaze * .16)); T *= 1. - a;
      }
    }
  }
  if (uEye.y < 430.) { sum = low + lowT * sum; } else sum += T * low;
  T *= lowT;
  if (sky > .01 && d.y > .02 && uAurora > .01) sum += T * sky * aurora(d) * uAurora * .44;
  o = vec4(sum, T);
}`;

const JOIN_FS = VIEW_RAY + `
uniform sampler2D uScene, uDist, uAir; uniform float uAloft;
void main(){
  vec2 e = .75 / vec2(textureSize(uAir, 0)); vec4 g = texture(uDist, uv), air = (texture(uAir, uv + e) + texture(uAir, uv - e) + texture(uAir, uv + vec2(e.x, -e.y)) + texture(uAir, uv + vec2(-e.x, e.y))) * .25; vec3 c = texture(uScene, uv).rgb * (1. - .55 * uAloft);
  if (g.a < .995) {
    vec3 d = rayAt(uv); float m = dot(d, uMoon), clear = 1. - .8 * smoothstep(.25, .75, 1. - uCover);
    vec3 s = mix(vec3(.008, .027, .043), vec3(.0026, .0072, .0165), smoothstep(-.05, .55, d.y)) + OXYGEN * .012 * uAurora;
    s += starfield(d, 1.5) * smoothstep(.02, .25, d.y) * (.55 + .9 * uAurora) * clear;
    float disc = smoothstep(.99990, .99994, m); s += MOONLIGHT * (.05 * exp((m - 1.) * 60.) + .35 * exp((m - 1.) * 1500.)) + vec3(1., .97, .90) * 7. * disc * (.75 + .5 * texture(uNoise, d.xy * 14.).r);
    float ring = acos(clamp(m, -1., 1.)) - .384; s += vec3(.55, .80, .90) * .022 * exp(-ring * ring * (ring > 0. ? 260. : 9000.));  // the 22 degree halo that hexagonal ice prisms make
    c += s * (1. - g.a);
  }
  vec2 m = (uv - .5) * vec2(uRes.x / uRes.y, 1.);
  o = vec4(max(c * air.a + air.rgb, 0.) * (1. - uAloft * .85 * smoothstep(.22, .95, length(m))), 1.);
}`;

/* A lens with a round opening: twenty-two looks around each point. Run twice,
 * the second time much narrower, to close the gaps between the looks. */
const BLUR_FS = `
uniform sampler2D uT; uniform vec2 uR;
void main(){ vec3 s = vec3(0.); float n = 0.; for (float i = 0.; i < 22.; i++) { float r = sqrt((i + .5) / 22.), a = i * 2.39996; vec3 c = min(texture(uT, uv + vec2(cos(a), sin(a)) * r * uR).rgb, 8.); float w = 1. + lum(c); s += c * w; n += w; } o = vec4(s / n, 1.); }`;
/* Smooths stair-steps along bright edges, or hands over to the blurred picture. */
const LENS_FS = `
uniform sampler2D uT, uSoft; uniform float uMix, uFine;
float l(vec3 c){ float x = lum(c); return x / (.12 + x); }
void main(){
  vec2 e = 1. / vec2(textureSize(uT, 0)); vec3 m = texture(uT, uv).rgb;
  if (uFine > .5 && uMix < .999) {
    float a = l(texture(uT, uv + e * vec2(-1., -1.)).rgb), b = l(texture(uT, uv + e * vec2(1., -1.)).rgb), c = l(texture(uT, uv + e * vec2(-1., 1.)).rgb), d = l(texture(uT, uv + e).rgb), x = l(m);
    float lo = min(x, min(min(a, b), min(c, d))), hi = max(x, max(max(a, b), max(c, d)));
    if (hi - lo > .07) {
      vec2 g = vec2(c + d - a - b, a + c - b - d); g /= min(abs(g.x), abs(g.y)) + max((a + b + c + d) * .03, .01); g = clamp(g, -6., 6.) * e;
      vec3 p = (texture(uT, uv - g / 6.).rgb + texture(uT, uv + g / 6.).rgb) * .5, q = p * .5 + (texture(uT, uv - g * .5).rgb + texture(uT, uv + g * .5).rgb) * .25; float y = l(q); m = y < lo || y > hi ? p : q;
    }
  }
  if (uFine < .5) m = .5 * (texture(uT, uv + e * .35).rgb + texture(uT, uv - e * .35).rgb);
  if (uMix > .001) m = mix(m, texture(uSoft, uv).rgb, uMix);
  o = vec4(m, 1.);
}`;

/* The one sharp crystal: ice bends the blurred light behind it. */
const CRYSTAL_VS = `uniform float uSize, uAspect; out vec2 vQ; void main(){ vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; vQ = k * 1.05; gl_Position = vec4(vQ * uSize * vec2(1. / uAspect, 1.), 0., 1.); }`;
const CRYSTAL_FS = `
in vec2 vQ; uniform sampler2D uFlake, uBack; uniform vec4 uTurn; uniform float uShow, uSize;
float ice(vec2 u, float level){ return max(abs(u.x), abs(u.y)) < 1. ? textureLod(uFlake, vec2(u.x, -u.y) * .5 + .5, level).a : 0.; }
vec2 slope(vec2 q, float e, float level){ return vec2(ice(q + vec2(e, 0.), level) - ice(q - vec2(e, 0.), level), ice(q + vec2(0., e), level) - ice(q - vec2(0., e), level)); }
void main(){
  // Undo the tilt: the plate is turned about the axis at angle uTurn.y by uTurn.z, and spun by uTurn.x.
  vec2 q = rot(uTurn.y) * vQ; q.x /= cos(uTurn.z); mat2 spin = rot(uTurn.x - uTurn.y); q = spin * q; float level = log2(float(textureSize(uFlake, 0).x) / (uSize * uRes.y));
  float a = ice(q, level); if (a < .01) discard;
  // Fine bevels along every rib, and the broad swell of each arm.
  vec2 g = slope(q, .006, level) * 1.1 + slope(q, .03, level + 3.) * 1.3; g = g * spin; g.x += sin(uTurn.z) * .5; g = g * rot(uTurn.y);
  float bevel = clamp(length(g), 0., 1.), ridge = smoothstep(.70, 1., a), body = smoothstep(.05, .5, a), near = smoothstep(-1.1, 1.1, vQ.x);
  vec2 side = g / max(length(g), .001), s = gl_FragCoord.xy / uRes; vec3 n = normalize(vec3(-g * 1.2, 1.));
  vec3 back = texture(uBack, clamp(s + n.xy * vec2(uRes.y / uRes.x, 1.) * (.06 + uSize * .30), .001, .999)).rgb;
  vec3 c = back * (.95 - .55 * bevel) + texture(uBack, s).rgb * .15;                                       // clear ice, dark where a slope turns the light away
  c += vec3(.30, .80, .90) * mix(1., .35, near) * (.05 * body + bevel * (.10 + 1.1 * pow(max(dot(side, vec2(.70, -.71)), 0.), 2.)) + .16 * ridge);      // the sky, from the upper left
  c += vec3(1., .56, .19) * mix(.35, 1.5, near) * (.05 * body + bevel * (.16 + 2.2 * pow(max(dot(side, vec2(-.98, .20)), 0.), 2.)) + .20 * ridge);     // the window, from the right
  c += vec3(.90, .97, 1.) * 6. * pow(max(dot(n, normalize(vec3(sin(uTurn.w), cos(uTurn.w * .7), 1.3))), 0.), 90.) * bevel;                      // glints as it turns
  o = vec4(c, 1.) * smoothstep(.02, .45, a) * (.62 + .38 * max(ridge, bevel)) * uShow;
}`;

/* --------------------------------------------------------------- helpers */

/* The engine's targets have no mip levels; the ink map and the tree pictures
 * need them to stay calm in the distance. */
const mipTarget = (G, w, h, count, depth) => {
  const gl = G.gl, fb = gl.createFramebuffer(), texs = Array.from({ length: count }, () => G.texture(w, h, { mips: true }));
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  texs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.tex, 0));
  if (count > 1) gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  if (depth) {
    const rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
  }
  const t = { fb, texs, tex: texs[0].tex, w, h, depth, finish() { for (const x of texs) { gl.bindTexture(gl.TEXTURE_2D, x.tex); gl.generateMipmap(gl.TEXTURE_2D); } } };
  G.clear(t); return t;
};

/* The way in: zoom position, distance to the thing looked at, pitch, how far
 * the aim has moved from the village as a whole to the first window, lens. */
const PATH = [[-.68, 6400, 1.36, 0, .60], [-.34, 2300, 1.00, 0, .70], [0, 318, .085, 0, .90], [.16, 118, .11, .62, .85], [.30, 34, .09, 1, .82], [.42, 11, .06, 1, .80], [.68, 2.3, .03, 1, .74]];
const along = z => {
  let i = 0; while (i < PATH.length - 2 && z > PATH[i + 1][0]) i++;
  const a = PATH[i], b = PATH[i + 1], h = b[0] - a[0], t = clamp((z - a[0]) / h), val = (p, k) => k === 1 ? Math.log(p[1]) : p[k];
  const slope = (j, k) => j <= 0 || j >= PATH.length - 1 ? 0 : (val(PATH[j + 1], k) - val(PATH[j - 1], k)) / (PATH[j + 1][0] - PATH[j - 1][0]);
  const at = k => { const p = val(a, k), q = val(b, k), m = slope(i, k) * h, n = slope(i + 1, k) * h; return p + t * (m + t * (3 * (q - p) - 2 * m - n + t * (2 * (p - q) + m + n))); };
  return { dist: Math.exp(at(1)), pitch: at(2), aim: clamp(at(3)), fov: at(4) };
};

/* ----------------------------------------------------------------- scene */

SFS.scene({
  id: 'valley', order: 5, span: 30, exposure: 1.15, bloom: .10, vignette: .9,
  orbit: { yaw: 0, pitch: .085, minPitch: -.12, maxPitch: .8, drift: 0 },
  controls: [
    { type: 'slider', id: 'snowfall', label: 'How hard it snows', min: 0, max: 1, step: .01, value: .65, on(v) { SFS.byId.valley.snowfall = v; } },
    { type: 'slider', id: 'wind', label: 'Wind', min: 0, max: 1, step: .01, value: .35, on(v) { SFS.byId.valley.wind = v; } },
  ],
  snowfall: .65, wind: .35, snowing: .65, blowing: .35, open: 0, opened: -1, clock: 0, sway: 0, drift: [0, 0], depth: .06, due: 9, front: 0,
  gusts: [], puffs: [], air: [1.5, -.4, 1.6], poke: [0, 0, -1, 0], trail: [0, 0, 0], snowClock: 0, askNext: 0, portraits: [],

  async init(G, engine) {
    this.G = G; this.restPitch = this.orbit.pitch; this.rng = M.rng(20241);
    const rnd = M.rng(77), slow = engine.q === 0;
    const world = await new Promise(done => {
      const job = { seed: 7, drops: slow ? 36000 : 60000, moon: MOON }, here = () => { const self = { postMessage: done }; carveValley(self); self.onmessage({ data: job }); }, w = SFS.worker(carveValley);
      if (!w) return here(); // no workers allowed: do it on the spot
      w.onmessage = e => { done(e.data); w.terminate(); }; w.onerror = here; w.postMessage(job);
    });
    this.world = world; this.heights = world.land;
    const common = ['common', 'hash', 'noise', 'valley'], P = this.P = {
      ground: G.shader('ground', GROUND_VS, GROUND_FS, { chunks: common }), house: G.shader('house', HOUSE_VS, HOUSE_FS, { chunks: common }),
      tree: G.shader('tree', TREE_VS, TREE_FS, { chunks: common }), spruce: G.shader('spruce', SPRUCE_VS, SPRUCE_FS, { chunks: ['common', 'hash', 'noise'] }),
      ink: G.shader('ink', `const float INK = ${INK}.;` + INK_VS, INK_FS), houseShadow: G.shader('house shadow', HOUSE_SHADOW_VS, 'void main(){ o = vec4(1., 0., 0., 0.); }', { chunks: common }),
      glow: G.shader('glow', GLOW_VS, GLOW_FS, { chunks: common }), halo: G.shader('halo', HALO_VS, HALO_FS, { chunks: common }), puff: G.shader('puff', PUFF_VS, PUFF_FS, { chunks: common }),
      snow: G.screen('snow', SNOW_FS, { chunks: common }), mean: G.screen('mean', MEAN_FS),
      fly: G.screen('fly', FLAKE_BOX + FLAKE_STEP_FS, { chunks: common }), flake: G.shader('flake', FLAKE_BOX + FLAKE_VS, FLAKE_FS, { chunks: common }),
      air: G.screen('air', AIR_FS, { chunks: common }), join: G.screen('join', JOIN_FS, { chunks: [...common, 'stars'] }), blur: G.screen('blur', BLUR_FS), lens: G.screen('lens', LENS_FS),
      crystal: G.shader('crystal', CRYSTAL_VS, CRYSTAL_FS, { chunks: common }),
    };
    await SFS.breathe();

    const n = 512, T = this.T = {
      uLand: G.texture(n, n, { fmt: 'rgba16f', wrap: 'mirror', data: world.land }), uMask: G.texture(n, n, { wrap: 'mirror', data: world.mask }), uNoise: G.texture(256, 256, { wrap: 'repeat', mips: true, data: world.tile }),
      uLit: G.texture(MAXLAMP, 1, { fmt: 'r8', filter: 'nearest' }), uGlow: G.target(512, 512), uInk: null, uSpruce: null, uSpruceN: null, uFlakes: null, uFlake: null,
    };
    this.snow = G.pair(n, n, { fmt: 'r32f', wrap: 'mirror', data: Float32Array.from({ length: n * n }, (_, i) => .06 + .30 * smooth(25, 240, world.land[i * 4])) }); this.mean = G.target(1, 1, { fmt: 'rgba32f' });

    // The land as rings of triangles, sparse on the flat ground of the village, denser further out. While
    // the camera is among the houses only the half ahead is drawn; from high up the coarse one will do.
    const { spokes: A, rings: R } = world, half = [A / 2 - 108, A / 2 + 108];
    const rows = (out, by, r0, r1, a0 = 0, a1 = A) => { for (let r = r0; r + by < r1; r += by) for (let a = a0; a < a1; a += by) { const i = r * A + a, j = r * A + (a + by) % A, u = by * A; out.push(i, i + u, j, j, i + u, j + u); } return out; };
    const seam = (out, by, r) => { for (let a = 0; a < A; a += by) { const i = r * A + a, k = r * A + (a + by) % A, o = (r + by) * A, m = o + a + by / 2; out.push(i, o + a, m, i, m, k, k, m, o + (a + by) % A); } return out; };   // joins a ring to one twice as fine
    const middle = seam(rows([], 4, 0, 93), 4, 92), near = rows(middle.slice(), 2, 96, 189), joined = seam(near.slice(), 2, 188);
    const cuts = { coarse: rows(middle.slice(), 2, 96, R), fine: rows(joined.slice(), 1, 190, R), coarseAhead: rows(near.slice(), 2, 188, R, ...half), fineAhead: rows(joined.slice(), 1, 190, R, ...half) };
    this.ground = {}; for (const k in cuts) this.ground[k] = G.mesh({ attribs: { aPos: { data: world.mesh, size: 3 } }, index: new Uint32Array(cuts[k]) });
    await SFS.breathe();

    // The big spruce on the green, with lights on it, goes first so that it is always drawn.
    const green = [-37, this.height(-37, 34) - .3, 34, 17]; world.trees.set(green, 0);
    const v = this.village = buildVillage(world, rnd); this.houses = G.mesh({ attribs: { aPos: { data: v.pos, size: 3 }, aNrm: { data: v.nrm, size: 3 }, aTag: { data: v.tag, size: 4 } } });
    for (let i = 0; i < 52; i++) { const t = .07 + .9 * i / 52, a = i * 2.4, r = 17 * .20 * Math.pow(1 - t, .82) + .1; v.lamps.push({ p: [green[0] + r * Math.sin(a), green[1] + 17 * t, green[2] + r * Math.cos(a)], n: [0, 0, 0], area: 0, kind: 'tree' }); }
    v.lamps.push({ p: [green[0], green[1] + 5, green[2]], n: [0, 0, 0], area: 1.6, kind: 'lantern' });
    const kinds = { window: 0, first: 0, lantern: 1, tree: 2 }; this.lamps = v.lamps; this.lit = new Uint8Array(MAXLAMP); this.level = v.lamps.map(() => 1); this.want = v.lamps.map((l, i) => l.kind === 'window' && rnd() > .82 ? 0 : 1); this.bedtime = v.lamps.map(() => rnd());
    this.home = v.lamps.find(l => l.kind === 'first').p;
    this.lights = G.mesh({ attribs: { aLamp: { data: new Float32Array(v.lamps.flatMap(l => [...l.p, l.p[1] - this.height(l.p[0], l.p[2])])), size: 4, divisor: 1 }, aFace: { data: new Float32Array(v.lamps.flatMap(l => [l.n[0], l.n[2], kinds[l.kind], l.area])), size: 4, divisor: 1 } }, mode: 'strip', count: 4 });

    // Photograph four spruces from three heights.
    const cell = slow ? 128 : 256, atlas = mipTarget(G, cell * 4, cell * 6, 2, true);
    for (let k = 0; k < 4; k++) {
      const s = growSpruce(rnd), mesh = G.mesh({ attribs: { aPos: { data: new Float32Array(s.pos), size: 3 }, aNrm: { data: new Float32Array(s.nrm), size: 3 }, aTag: { data: new Float32Array(s.tag), size: 3 } } });
      [.12, .62, 1.3].forEach((uTilt, row) => mesh.draw(P.spruce, atlas, { uTilt, uCell: [k, row] }, { state: { depth: 'write' } }));
      await SFS.breathe();
    }
    atlas.finish(); T.uSpruce = atlas.texs[0]; T.uSpruceN = atlas.texs[1];
    const count = world.trees.length / 4; this.order = new Float32Array(count * 4); this.forest = G.mesh({ attribs: { aTree: { data: this.order, size: 4, divisor: 1, dynamic: true } }, mode: 'strip', count: 4 });

    this.drawInk(slow ? 1024 : 2048);
    await SFS.breathe();

    // Flakes start scattered at random, already falling.
    const m = FLAKES[0] * FLAKES[1], where = new Float32Array(m * 4), speed = new Float32Array(m * 4);
    for (let i = 0; i < m * 4; i++) { where[i] = rnd(); speed[i] = i % 4 === 1 ? -1.1 : i % 4 === 3 ? rnd() * 20 : 0; }
    this.flakes = G.pair(FLAKES[0], FLAKES[1], { fmt: 'rgba32f', filter: 'nearest', count: 2, data: [where, speed] });
    this.cells = document.createElement('canvas'); this.cells.width = 1024; this.cells.height = 512;
    this.drawn = Array.from({ length: 8 }, (_, k) => drawFlake(256, k, rnd)); this.star = drawFlake(1024, 0, M.rng(5)); this.paintFlakes();
    this.puffData = [new Float32Array(MAXPUFF * 4), new Float32Array(MAXPUFF * 4)];
    this.puffMesh = G.mesh({ attribs: { aPuff: { data: this.puffData[0], size: 4, divisor: 1, dynamic: true }, aLook: { data: this.puffData[1], size: 4, divisor: 1, dynamic: true } }, mode: 'strip', count: 4 });
    this.cam = this.camera({ z: 0, yaw: 0, pitch: .085, aspect: 1.6 }); this.trail = this.cam.eye.slice(); this.light();
    for (let i = 0; i < 160; i++) this.float(.1); // the fires have been lit for a while
  },

  /* Height of the ground in metres, anywhere on the map. */
  height(x, z) {
    const n = 512, u = clamp((x / LAND + .5) * n - .5, 0, n - 1.001), v = clamp((z / LAND + .5) * n - .5, 0, n - 1.001), i = u | 0, j = v | 0, k = (j * n + i) * 4, a = this.heights;
    return lerp(lerp(a[k], a[k + 4], u - i), lerp(a[k + n * 4], a[k + n * 4 + 4], u - i), v - j);
  },

  drawInk(size) {
    const { G, P, T, world: W } = this, from = [], kind = [], tan = MOON[1] / Math.hypot(MOON[0], MOON[2]), away = [MOON[0], MOON[2]].map(q => -q / Math.hypot(MOON[0], MOON[2]));
    const stroke = (a, b, c, d, ...k) => { from.push(a, b, c, d); kind.push(...k); }, run = (p, w, soft, ch, v) => { for (let i = 1; i < p.length; i++) stroke(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1], w ? w : p[i][2], soft, ch, v); };
    run(W.river, 0, 1.6, 2, 1); run(W.lane, 1.5, .9, 1, .95); run(W.byway, 1.3, .9, 1, .9);
    for (let i = 0; i < W.creeks.length; i += 5) stroke(...W.creeks.subarray(i, i + 4), .5 + W.creeks[i + 4] * .5, 1.1, 2, .85);
    for (let i = 0; i < W.trees.length; i += 4) {
      const [x, , z, h] = W.trees.subarray(i, i + 4), rise = (this.height(x + away[0] * 12, z + away[1] * 12) - this.height(x, z)) / 12, l = h / Math.max(tan + rise, .14), id = x * .137 + z * .093;
      stroke(x, z, x + away[0] * l, z + away[1] * l, h * .25, 0, 4, Math.floor((id - Math.floor(id)) * 4)); stroke(x, z, x, z, h * .09, h * .10, 3, .8);
    }
    for (const o of W.homes) { const s = Math.sin(o.yaw) * (o.l - o.w) / 2, c = Math.cos(o.yaw) * (o.l - o.w) / 2; stroke(o.x - s, o.z - c, o.x + s, o.z + c, o.w * .5 + .4, 2.4, 3, .95); }
    const mesh = G.mesh({ attribs: { aFrom: { data: new Float32Array(from), size: 4, divisor: 1 }, aKind: { data: new Float32Array(kind), size: 4, divisor: 1 } }, mode: 'strip', count: 4 }), map = mipTarget(G, size, size, 1, false);
    mesh.draw(P.ink, map, { uSpruce: T.uSpruce }, { instances: from.length / 4, state: { blend: 'max' } });
    this.houses.draw(P.houseShadow, map, { uLand: T.uLand, uMoon: MOON }, { state: { blend: 'max' } });
    map.finish(); T.uInk = map.texs[0];
  },

  /* Portraits of flakes the person has grown, for the ones nearest the lens. */
  setFlakes(list) { this.portraits = (list || []).slice(-8); if (this.cells) this.paintFlakes(); },
  paintFlakes() {
    const g = this.cells.getContext('2d'), own = this.portraits, gl = this.G.gl; g.clearRect(0, 0, 1024, 512);
    for (let k = 0; k < 8; k++) g.drawImage(own.length ? own[k % own.length] : this.drawn[k], (k % 4) * 256 + 2, (k >> 2) * 256 + 2, 252, 252);
    for (const t of [this.T.uFlakes, this.T.uFlake]) if (t) gl.deleteTexture(t.tex);
    this.T.uFlakes = this.G.texture(1024, 512, { mips: true, data: this.cells }); const star = own.length ? own[own.length - 1] : this.star; this.T.uFlake = this.G.texture(star.width, star.height, { mips: true, data: star });
  },

  camera({ z, yaw, pitch, aspect }) {
    const k = along(z), tall = smooth(1.15, .5, aspect), free = 1 - .94 * smooth(.12, .46, z), [hx, hy, hz] = this.home;
    // The aim ends a little to the left of the window, so that the crystal hangs against the dark with the light beside it.
    const look = [lerp(4, hx - lerp(1.05, 1.95, smooth(.6, 1.5, aspect)), k.aim), lerp(lerp(55, 0, smooth(-.1, -.5, z)), hy + .12, k.aim), lerp(0, hz + 1.6, k.aim)];
    const o = { yaw: (yaw + this.sway) * free, pitch: clamp(k.pitch + (pitch - this.restPitch) * free, -.05, 1.45), dist: k.dist * (1 + .32 * tall * (1 - k.aim)), fov: k.fov + .12 * tall, aspect, at: look, near: clamp(k.dist * .02, .12, 30), far: 26000 };
    let c = M.orbit(o); for (let i = 0; i < 12 && c.eye[1] < this.height(c.eye[0], c.eye[2]) + Math.min(6, .5 + k.dist * .06); i++) { o.pitch += .05; c = M.orbit(o); }
    return Object.assign(c, k, { dist: o.dist });
  },

  /* A gust that starts at a place on the ground: it bends smoke and trees,
   * shakes the snow off boughs and roofs, and dies away. */
  blow(x, z, power) {
    if (this.gusts.length >= 4) this.gusts.shift();
    this.gusts.push({ x, z, power, age: 0 });
    const W = this.world.trees, r = this.rng; let left = Math.round(30 * power);
    for (let i = 0; i < W.length && left > 0; i += 4) if (Math.hypot(W[i] - x, W[i + 2] - z) < 75 && r() < .75) { this.puff(W[i], W[i + 1] + W[i + 3] * r.range(.3, .8), W[i + 2], power); left--; }
    for (const o of this.world.homes) if (Math.hypot(o.x - x, o.z - z) < 48) for (let i = 0; i < 4 * power; i++) this.puff(o.x + r.range(-4, 4), o.y + 5.5, o.z + r.range(-4, 4), power);
    for (let i = 0; i < 46 * power; i++) { const a = r() * 6.283, d = 24 * Math.sqrt(r()), X = x + d * Math.sin(a), Z = z + d * Math.cos(a); this.puff(X, this.height(X, Z) + r.range(.3, 3), Z, power); }
  },
  /* power 0 is a puff of smoke, more is snow thrown up by a gust. */
  puff(x, y, z, power) {
    const r = this.rng, white = power > 0 ? 1 : 0, big = clamp(this.cam.dist / 110, .5, 2.6); if (this.puffs.length >= MAXPUFF) return;
    this.puffs.push({ x, y, z, u: r.range(-3, 3) * power, v: white ? r.range(0, 3.5) * power : 1.6, w: r.range(-3, 3) * power, age: 0, life: white ? r.range(2.5, 6) : r.range(13, 20), size: white ? r.range(1, 2.4) * big : .5, grow: white ? 1.5 * big : .44, white, a: r() * 9, b: r() * 9, s: r.range(.8, 1.25) });
  },

  /* Smoke and shaken snow, one puff at a time, on the processor: hot smoke
   * rises until it has cooled, snow sinks, and both are dragged along by wind. */
  float(dt) {
    const ease = k => 1 - Math.exp(-dt * k);
    for (const c of this.village.chimneys) if ((c.due -= dt * c.rate) < 0) { c.due += .62; this.puff(...c.p, 0); }
    for (const p of this.puffs) {
      p.age += dt; let u = this.air[0] * (p.white ? .8 : .5), w = this.air[1] * (p.white ? .8 : .5), v = p.white ? -.9 : 1.7 * Math.exp(-p.age * .13) + .1;
      for (const g of this.gusts) { const x = p.x - g.x, z = p.z - g.z, near = Math.exp(-(x * x + z * z) / 5200 - g.age * .9) * g.power * 11, l = Math.hypot(x, z) + 1; u += (x - z * .6) / l * near; w += (z + x * .6) / l * near; v += near * .25; }
      u += .5 * Math.sin(p.age * 1.3 + p.a); w += .5 * Math.cos(p.age * 1.1 + p.b);
      const k = ease(p.white ? 1.6 : .9); p.u += (u - p.u) * k; p.v += (v - p.v) * k; p.w += (w - p.w) * k; p.x += p.u * dt; p.y += p.v * dt; p.z += p.w * dt; p.size += p.grow * dt * p.s;
    }
    this.puffs = this.puffs.filter(p => p.age < p.life);
  },

  cue() { this.opened = 0; this.due = 45 + 20 * this.rng(); SFS.sound('whoosh', { v: .5, x: -.3 }); },

  pointer(e) {
    if (e.type !== 'tap') return false;
    const c = this.cam, d = M.norm(M.add(c.fwd, M.add(M.scale(c.right, e.x * c.aspect * c.tanHalf), M.scale(c.up, e.y * c.tanHalf))));
    this.poke = [...d, 1.4]; SFS.sound('whoosh', { v: .35, x: e.x });
    for (let t = 4; t < 3500; t *= 1.015) { const p = M.add(c.eye, M.scale(d, t)); if (p[1] < this.height(p[0], p[2])) { this.blow(p[0], p[2], 1); break; } }
    return true;
  },

  step(dt, { q }) {
    const G = this.G, T = this.T, r = this.rng, t = this.clock += dt, ease = k => 1 - Math.exp(-dt * k);
    this.dt = dt; this.snowing += (this.snowfall - this.snowing) * ease(.8); this.blowing += (this.wind - this.blowing) * ease(.8);
    const o = this.orbit; o.yaw += (clamp(o.yaw, -.62, .62) - o.yaw) * ease(5); this.sway = .10 * Math.sin(t * .045);

    // Weather. Every minute or so a squall runs up the valley and tears the cloud open behind it.
    if ((this.due -= dt) < 0) this.cue();
    if (this.opened >= 0) { this.opened += dt; if (this.opened > 26) this.opened = -1; }
    const s = this.opened, squall = s < 0 ? 0 : Math.exp(-((s - 2.6) ** 2) / 2.2), show = s < 0 ? 0 : smooth(1.5, 6, s) * smooth(24, 15, s);
    this.open += (Math.max(show, smooth(.10, .0, this.snowing) * .75) - this.open) * ease(1.2);
    if (s >= 0 && s < 5) { const at = Math.floor(s * 2); if (this.front !== at) { this.front = at; this.blow(-60 + 110 * r(), 330 - 190 * s, .8); } }
    const gusty = .72 + .30 * Math.sin(t * .31) * Math.sin(t * .13 + 1) + .22 * Math.sin(t * .83 + 2 * Math.sin(t * .21)), speed = this.blowing * 9.5 * gusty + squall * (5 + 5 * this.blowing), turn = .28 + .25 * Math.sin(t * .021);
    const rows = Math.ceil(FLAKES[1] * [.3, .6, 1][q]);
    this.air = [Math.cos(turn) * speed, -Math.sin(turn) * speed, speed]; this.drift[0] -= (this.air[0] + .8) * dt * .00011; this.drift[1] -= this.air[1] * dt * .00011;
    for (const g of this.gusts) g.age += dt; this.gusts = this.gusts.filter(g => g.age < 40);
    this.gustList = new Float32Array(16); this.gusts.forEach((g, i) => this.gustList.set([g.x, g.z, g.power * smooth(0, .15, g.age) * Math.exp(-g.age * .9), g.power * smooth(0, .5, g.age) * smooth(40, 12, g.age)], i * 4));
    this.poke[3] *= Math.exp(-dt * 2.1);

    // Snow on the ground, in steps of its own.
    this.snowClock += dt; const every = [.4, .2, .1][q];
    if (this.snowClock >= every) {
      const h = Math.min(this.snowClock, .4), l = Math.hypot(this.air[0], this.air[1]) || 1, f = this.snowing; this.snowClock = 0;
      for (let i = 0; i < (q ? 1 : 2); i++) { G.pass(this.P.snow, this.snow.write, { uS: this.snow.read, uLand: T.uLand, uAir: [this.air[0] / l, this.air[1] / l, 1.5 + speed, 0], uFall: .0072 * f * (.6 + .9 * f), uSettle: .003 + .018 * f, uDt: h / (q ? 1 : 2) }); this.snow.swap(); }
      this.measure();
    }

    // Flakes in the air.
    G.gl.enable(G.gl.SCISSOR_TEST); G.gl.scissor(0, 0, FLAKES[0], rows); // only the rows that will be drawn
    G.pass(this.P.fly, this.flakes.write, Object.assign(this.shared(), { uPos: this.flakes.read.texs[0], uVel: this.flakes.read.texs[1], uWind: [this.air[0], this.air[1], 0, .35 + speed * .16], uPoke: this.poke, uDt: dt, uGust: this.gustList, uTrail: this.trail })); G.gl.disable(G.gl.SCISSOR_TEST); this.flakes.swap();

    this.float(dt);

    // Bedtime. Over some minutes most windows go dark, one stays, and they come back towards morning.
    const night = t % 620, awake = .97 - .95 * smooth(70, 330, night) + .95 * smooth(470, 590, night); this.awake = awake; let changed = false;
    this.lamps.forEach((l, i) => {
      if (l.kind === 'window' && r() < dt * .02) this.want[i] = this.bedtime[i] < awake ? (r() < .93 ? 1 : 0) : 0;
      const d = this.want[i] - this.level[i]; if (d) { this.level[i] = Math.abs(d) < .01 ? this.want[i] : this.level[i] + d * ease(2.4); changed = true; }
      this.lit[i] = 255 * this.level[i] * (l.kind === 'lantern' ? .92 + .08 * Math.sin(t * 9 + i * 7) * Math.sin(t * 5.3 + i) : l.kind === 'tree' ? .55 + .4 * Math.sin(t * 1.3 + i * 2.1) : .96 + .04 * Math.sin(t * 7 + i * 3));
    });
    T.uLit.update(this.lit); if (changed) this.light();
  },

  /* Lay all lamplight on the snow again. Only when a window has changed. */
  light() { this.T.uLit.update(this.lit); this.G.clear(this.T.uGlow); this.lights.draw(this.P.glow, this.T.uGlow, { uLit: this.T.uLit }, { instances: this.lamps.length, state: { blend: 'add' } }); },

  /* Ask for the mean snow depth without stopping to wait for the answer. */
  measure() {
    const G = this.G, gl = G.gl, a = this.asked;
    if (a) {
      if (gl.clientWaitSync(a.fence, 0, 0) === gl.TIMEOUT_EXPIRED) return;
      const v = new Float32Array(4); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, a.buf); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, v); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.deleteSync(a.fence); gl.deleteBuffer(a.buf); this.asked = null;
      if (v[0] > 0 && v[0] < 9) this.depth = v[0];
    }
    if (this.clock < this.askNext) return;
    this.askNext = this.clock + 1; const buf = gl.createBuffer();
    G.pass(this.P.mean, this.mean, { uS: this.snow.read }); gl.bindFramebuffer(gl.FRAMEBUFFER, this.mean.fb); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf); gl.bufferData(gl.PIXEL_PACK_BUFFER, 16, gl.STREAM_READ);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); this.asked = { buf, fence: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) };
  },

  /* Uniforms that nearly every shader wants. */
  shared() {
    const f = this.snowing, T = this.T;
    return { uLand: T.uLand, uMask: T.uMask, uInk: T.uInk, uGlow: T.uGlow, uNoise: T.uNoise, uSnow: this.snow.read, uLit: T.uLit, uEye: this.cam.eye, uMoon: MOON, uDrift: this.drift, uTime: this.clock,
      uHaze: .00026 + .0011 * f * f + .0001 * f, uCover: lerp(.62, .43, Math.pow(f, .7)) + .30 * this.open, uAurora: this.open };
  },

  /* Trees from far to near, only those in front of the lens. */
  sortTrees(limit) {
    const W = this.world.trees, m = this.cam.VP, B = 1024, bins = this.bins || (this.bins = new Int32Array(B)), key = this.key || (this.key = new Int16Array(W.length / 4)), out = this.order; bins.fill(0);
    for (let i = 0; i < limit; i++) {
      const x = W[i * 4], y = W[i * 4 + 1] + W[i * 4 + 3] * .5, z = W[i * 4 + 2], w = m[3] * x + m[7] * y + m[11] * z + m[15], r = 30 + w * .02; key[i] = -1;
      if (w < 2 || Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > w + r * m[0] * 1.2 || Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > w + r * 3) continue;
      bins[key[i] = clamp(Math.floor(B - 1 - Math.log(w) * 105), 0, B - 1)]++;
    }
    let n = 0; for (let b = 0; b < B; b++) { const c = bins[b]; bins[b] = n; n += c; }
    for (let i = 0; i < limit; i++) if (key[i] >= 0) { const o = bins[key[i]]++ * 4; out[o] = W[i * 4]; out[o + 1] = W[i * 4 + 1]; out[o + 2] = W[i * 4 + 2]; out[o + 3] = W[i * 4 + 3]; }
    this.forest.update('aTree', out); return n;
  },

  render(view) {
    const { G, P, T } = this, { q, z } = view, was = this.cam.eye, cam = this.cam = this.camera(view);
    // The boxes of flakes follow the camera, but never so fast that snow turns to streaks.
    const move = M.sub(cam.eye, was), l = Math.hypot(...move), most = 3 * (this.dt || .03); this.trail = M.add(this.trail, M.scale(move, l > most ? most / l : 1));

    const scale = [.56, .70, 1][q], w = Math.round(view.w * scale), h = Math.round(view.h * scale);
    if (!this.film || this.film.w !== w || this.film.h !== h) {
      for (const t of [this.scene, this.mist, this.film, this.haze, this.soft]) if (t) t.dispose();
      this.scene = G.target(w, h, { depth: true, count: 2 }); this.film = G.target(w, h); this.mist = G.target(w / (q ? 2 : 3), h / (q ? 2 : 3)); this.haze = G.target(w / 2, h / 2); this.soft = G.target(w / 2, h / 2);
    }
    const eye = { uVP: cam.VP, uRight: cam.right, uUp: cam.up, uFwd: cam.fwd, uTan: cam.tanHalf, uRes: [w, h] }, S = Object.assign(this.shared(), eye), S2 = Object.assign({ uSpruce: T.uSpruce, uSpruceN: T.uSpruceN, uWind: this.air.slice(0, 2), uGust: this.gustList || new Float32Array(16), uLoad: clamp(.2 + this.depth * 3.6, 0, 1), uSquint: lerp(1, .22, smooth(.12, .5, z)) * lerp(1, 2.2, smooth(-.15, -.5, z)), uGlint: smooth(.42, .28, z), uFine: q }, S);

    G.clear(this.scene); const away = Math.hypot(cam.eye[0], cam.eye[2]), opaque = { state: { depth: 'write' } }, sheer = { depth: 'test', blend: 'premul' };
    this.houses.draw(P.house, this.scene, S2, opaque); this.ground[away < 520 ? (q > 1 ? 'fineAhead' : 'coarseAhead') : q > 1 && away < 1000 ? 'fine' : 'coarse'].draw(P.ground, this.scene, S2, opaque);
    this.forest.draw(P.tree, this.scene, S2, { instances: this.sortTrees(Math.round([4400, 6000, 8000][q] * lerp(1, .45, smooth(-.2, -.5, z)))), state: sheer });
    this.lights.draw(P.halo, this.scene, S2, { instances: this.lamps.length, state: { depth: 'test', blend: 'add' } });
    const [a, b] = this.puffData, thick = .34 * lerp(1, .22, smooth(.08, .3, z)); // close to, a cloud of snow would hide the house
    this.puffs.forEach((p, i) => { a.set([p.x, p.y, p.z, p.size], i * 4); b.set([(p.white ? thick : .32) * smooth(0, p.white ? .3 : .9, p.age) * smooth(p.life, p.life * .35, p.age), p.white, p.a, p.b], i * 4); });
    if (this.puffs.length) { this.puffMesh.update('aPuff', a); this.puffMesh.update('aLook', b); this.puffMesh.draw(P.puff, this.scene, S, { instances: this.puffs.length, state: sheer }); }

    const dist = this.scene.texs[1];
    G.pass(P.air, this.mist, Object.assign({}, S, { uRes: [this.mist.w, this.mist.h], uDist: dist, uSteps: [4, 6, 8][q], uDeep: .004 + .012 * this.snowing }));
    G.pass(P.join, this.film, Object.assign({}, S, { uScene: this.scene, uDist: dist, uAir: this.mist, uAloft: smooth(-.15, -.5, z) }));

    // Coming close, the lens opens: everything behind the crystal melts into discs of light.
    const melt = smooth(.27, .56, z), back = melt > 0 ? this.soft : this.film;
    if (melt > 0) { const wide = [melt * .042 / view.aspect, melt * .042]; G.pass(P.blur, this.haze, { uT: this.film, uR: wide }); G.pass(P.blur, this.soft, { uT: this.haze, uR: wide.map(w => w * .36) }); }
    G.pass(P.lens, view.target, { uT: this.film, uSoft: back, uMix: smooth(0, .22, melt), uFine: q });

    const full = Object.assign({}, S, { uRes: [view.w, view.h] }), n = Math.round(FLAKES[0] * FLAKES[1] * [.3, .6, 1][q] * Math.min(1, this.snowing * 1.5));
    if (n > 0) G.drawIds(P.flake, view.target, Object.assign({}, full, { uPos: this.flakes.read.texs[0], uVel: this.flakes.read.texs[1], uDist: dist, uHome: this.home, uPoke: this.poke, uTrail: this.trail, uFlakes: T.uFlakes, uLens: [lerp(.034, .055, melt), lerp(60, cam.dist, smooth(.1, .4, z)), melt], uFade: smooth(620, 330, cam.eye[1]), uHeavy: this.snowing }), { mode: 'strip', count: 4, instances: n, state: { blend: 'premul' } });
    const show = smooth(.27, .42, z), t = this.clock;
    const next = SFS.byId.snowflake;                          // hang the very crystal that comes next, if there is one
    if (show > 0 && next && next.state === 'ready' && next.size > 0) next.guest(view, back, show);
    else if (show > 0) G.drawIds(P.crystal, view.target, Object.assign({}, full, { uFlake: T.uFlake, uBack: back, uAspect: view.aspect, uShow: show, uSize: .34 * Math.pow(30, z - .6) * Math.min(1, view.aspect * 1.25), uTurn: [t * .11, .7 + .3 * Math.sin(t * .05), .30 + .38 * Math.sin(t * .27), t * .9] }), { mode: 'strip', count: 4, state: { blend: 'premul' } });
  },

  labels(view) {
    if (!this.cam || this.awake > .10) return [];
    const p = M.project(this.cam.VP, [this.home[0], this.home[1] + 5, this.home[2]]); return p.w > 0 ? [{ x: p.x, y: p.y, text: 'somebody is still up', a: .9 * smooth(.10, .05, this.awake) * smooth(.25, .12, Math.abs(view.z)) }] : [];
  },
  readout() { return `${Math.round(this.depth * 100)} cm of new snow`; },
});

})();
