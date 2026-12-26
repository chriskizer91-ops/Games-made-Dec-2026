/* The sound. Everything is made on the spot with Web Audio: no recordings.
 *
 * The pad is a Shepard tone: every note sounds in many octaves at once under a
 * fixed bell of loudness, so that it can climb for ever and still end up where
 * it began. Going down one scene moves the harmony up a major third; after
 * nine scenes that is exactly three octaves, and the loop closes in sound the
 * same way it does in the picture.
 */
(() => {
'use strict';

const N = 9, UP = 4;                       // scenes in the loop, semitones per scene
const CHORD = [0, 7, 14, 16];              // root, fifth, ninth, third
const OCTAVES = 6, BASE = 32.7;            // lowest C we use
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16]; // what the bells may play, above the root

/* How each scene mixes the layers: sub rumble, pad, breath of noise and its
 * pitch, how often a bell rings by itself, and where the pad's bell of
 * loudness sits (in octaves above BASE). */
const MIX = [
  { sub: 0.55, pad: 0.9, air: 0.10, tone: 180, bells: 0.05, bright: 2.3 },   // web
  { sub: 0.35, pad: 1.0, air: 0.07, tone: 420, bells: 0.14, bright: 2.8 },   // galaxy
  { sub: 0.75, pad: 0.7, air: 0.26, tone: 240, bells: 0.04, bright: 2.5 },   // remnant
  { sub: 0.40, pad: 0.9, air: 0.12, tone: 700, bells: 0.16, bright: 2.9 },   // disc
  { sub: 0.30, pad: 0.8, air: 0.24, tone: 520, bells: 0.06, bright: 2.9 },   // earth
  { sub: 0.10, pad: 0.7, air: 0.36, tone: 380, bells: 0.10, bright: 3.0 },   // valley
  { sub: 0.08, pad: 0.7, air: 0.10, tone: 2400, bells: 0.10, bright: 3.5 },  // snowflake
  { sub: 0.10, pad: 0.7, air: 0.05, tone: 3200, bells: 0.30, bright: 3.7 },  // lattice
  { sub: 0.28, pad: 0.9, air: 0.05, tone: 1500, bells: 0.12, bright: 3.1 },  // atom
];

const A = SFS.audio = { on: false, ready: false };
let ctx, master, wet, dry, pads = [], sub, subGain, airGain, airFilter, noise, padGain, Zc = 6, last = {}, bellAt = 0;

const lerp = (a, b, t) => a + (b - a) * t;
const mixAt = Z => {
  const i = Math.floor(Z), f = Z - i, a = MIX[SFS.math.mod(i, N)], b = MIX[SFS.math.mod(i + 1, N)], t = SFS.math.smooth(0.2, 0.8, f), o = {};
  for (const k in a) o[k] = k === 'tone' ? a[k] * Math.pow(b[k] / a[k], t) : lerp(a[k], b[k], t);
  return o;
};
/* The harmony holds still around each scene and glides in between. */
const semis = Z => { const i = Math.floor(Z); return UP * (i + SFS.math.smooth(0.25, 0.75, Z - i)); };

function build() {
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
  const t = ctx.currentTime, rate = ctx.sampleRate, rand = SFS.math.rng(7);

  master = ctx.createGain(); master.gain.value = 0;
  const squash = ctx.createDynamicsCompressor(); squash.threshold.value = -16; squash.ratio.value = 3; squash.attack.value = 0.02; squash.release.value = 0.4;
  master.connect(squash); squash.connect(ctx.destination);

  /* A long, soft room: decaying noise with the top rolled off. */
  const len = Math.floor(rate * 4.5), ir = ctx.createBuffer(2, len, rate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c); let lp = 0;
    for (let i = 0; i < len; i++) { const x = i / len, k = 0.55 - 0.45 * x; lp += (rand() * 2 - 1 - lp) * k; d[i] = lp * Math.pow(1 - x, 3.2); }
  }
  const room = ctx.createConvolver(); room.buffer = ir;
  wet = ctx.createGain(); wet.gain.value = 0.55; dry = ctx.createGain(); dry.gain.value = 0.7;
  wet.connect(room); room.connect(master); dry.connect(master);

  const nb = ctx.createBuffer(1, rate * 4, rate), nd = nb.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = rand() * 2 - 1;
  noise = nb;
  const src = ctx.createBufferSource(); src.buffer = nb; src.loop = true;
  airFilter = ctx.createBiquadFilter(); airFilter.type = 'bandpass'; airFilter.Q.value = 0.7; airFilter.frequency.value = 400;
  airGain = ctx.createGain(); airGain.gain.value = 0;
  src.connect(airFilter); airFilter.connect(airGain); airGain.connect(dry); airGain.connect(wet); src.start(t);

  padGain = ctx.createGain(); padGain.gain.value = 0.16; padGain.connect(dry); padGain.connect(wet);
  CHORD.forEach((semi, v) => {
    for (let o = 0; o < OCTAVES; o++) {
      const osc = ctx.createOscillator(), g = ctx.createGain(); osc.type = o < 2 ? 'triangle' : 'sine'; osc.detune.value = (rand() - 0.5) * 9; g.gain.value = 0;
      osc.connect(g);
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = (rand() - 0.5) * 0.9; g.connect(p); p.connect(padGain); } else g.connect(padGain);
      osc.start(t); pads.push({ osc, g, semi, v, o, phase: rand() * 6.28, rate: 0.05 + rand() * 0.09 });
    }
  });

  sub = ctx.createOscillator(); sub.type = 'sine'; subGain = ctx.createGain(); subGain.gain.value = 0; sub.connect(subGain); subGain.connect(dry); sub.start(t);
  A.ready = true;
}

A.set = on => {
  A.on = on;
  // On an iPhone, play even when the ring switch is off: somebody has just asked for sound.
  if (on) try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* not offered */ }
  if (on && !ctx) { try { build(); } catch (e) { A.on = false; return; } }
  if (!ctx) return;
  if (on) ctx.resume();
  master.gain.cancelScheduledValues(ctx.currentTime);
  master.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, on ? 0.9 : 0.15);
  if (!on) setTimeout(() => { if (!A.on) ctx.suspend(); }, 2000); // silent by now, so stop working
};
/* Stop using the battery while the page is hidden. */
A.sleep = asleep => { if (ctx && A.on) asleep ? ctx.suspend() : ctx.resume(); };

/* A phone call or an alarm can leave the sound stopped; the next touch starts it again. */
addEventListener('pointerup', () => { if (ctx && A.on && ctx.state !== 'running') ctx.resume(); });

/* Call about every frame with the zoom position. */
A.tick = (Z, time) => {
  if (!A.on || !A.ready) return;
  Zc = Z;
  const now = ctx.currentTime, m = mixAt(Z), s = semis(Z), total = OCTAVES * 12;
  for (const p of pads) {
    const pitch = SFS.math.mod(s + p.semi + p.o * 12, total), oct = pitch / 12, f = BASE * Math.pow(2, oct);
    // Loudness is a bell over pitch that is zero at both ends, where a voice wraps round.
    const edge = SFS.math.smooth(0, 0.7, oct) * SFS.math.smooth(OCTAVES, OCTAVES - 0.9, oct);
    const bell = Math.exp(-Math.pow((oct - m.bright) / 1.05, 2)) * edge, wob = 0.62 + 0.38 * Math.sin(time * p.rate * 6.28 + p.phase);
    if (p.f && Math.abs(f - p.f) > p.f * 0.5) p.osc.frequency.setValueAtTime(f, now); else p.osc.frequency.setTargetAtTime(f, now, 0.08);
    p.f = f;
    p.g.gain.setTargetAtTime(bell * wob * m.pad * [1, 0.7, 0.42, 0.34][p.v], now, 0.12);
  }
  // The rumble has only one octave to live in. It wraps round halfway between scenes, and ducks as it does.
  const low = SFS.math.mod(s + 2, 12), duck = SFS.math.smooth(0, 1, low) * SFS.math.smooth(12, 11, low);
  sub.frequency.setTargetAtTime(BASE * Math.pow(2, (low + 10) / 12), now, 0.05);
  subGain.gain.setTargetAtTime(m.sub * 0.16 * duck, now, 0.1);
  airFilter.frequency.setTargetAtTime(m.tone * (1 + 0.35 * Math.sin(time * 0.31) + 0.2 * Math.sin(time * 0.83)), now, 0.4);
  airGain.gain.setTargetAtTime(m.air * 0.13 * (0.75 + 0.25 * Math.sin(time * 0.47)), now, 0.5);
  if (now > bellAt) { if (bellAt && Math.random() < m.bells * 2.2) A.play('chime', { v: 0.2 + Math.random() * 0.25, x: Math.random() * 1.6 - 0.8, pitch: Math.random() }); bellAt = now + 0.9 + Math.random() * 1.6; }
};

const out = (node, x, send = 0.8) => {
  let n = node;
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = SFS.math.clamp(x || 0, -1, 1); node.connect(p); n = p; }
  const w = ctx.createGain(); w.gain.value = send; n.connect(dry); n.connect(w); w.connect(wet);
};
const env = (peak, attack, decay, t) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay); return g; };
const hiss = (t, dur) => { const s = ctx.createBufferSource(); s.buffer = noise; s.start(t, Math.random() * 3, dur); return s; };

const VOICES = {
  thump({ v = 0.8, x }, t) {
    const o = ctx.createOscillator(), g = env(0.75 * v, 0.012, 2.4, t); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(27, t + 0.9); o.connect(g); out(g, x, 0.5); o.start(t); o.stop(t + 2.6);
    const n = hiss(t, 3), f = ctx.createBiquadFilter(), h = env(0.34 * v, 0.02, 2.6, t); f.type = 'lowpass'; f.frequency.setValueAtTime(1600, t); f.frequency.exponentialRampToValueAtTime(70, t + 2.2); n.connect(f); f.connect(h); out(h, x, 0.9);
  },
  chime({ v = 0.4, x, pitch = 0.5 }, t) {
    const root = SFS.math.mod(semis(Math.round(Zc)), 12), k = PENTA[Math.min(PENTA.length - 1, Math.floor(SFS.math.clamp(pitch) * PENTA.length))], f = 523.25 * Math.pow(2, (root + k) / 12) * (root + k > 17 ? 0.5 : 1);
    // Struck glass: a few partials that are not quite in tune with each other.
    [[1, 1, 2.8], [2.76, 0.34, 1.5], [5.4, 0.12, 0.8]].forEach(([r, a, d]) => { const o = ctx.createOscillator(), g = env(0.085 * v * a, 0.004, d, t); o.frequency.value = f * r; o.connect(g); out(g, x, 1.4); o.start(t); o.stop(t + d + 0.1); });
  },
  whoosh({ v = 0.5, x }, t) {
    const n = hiss(t, 3), f = ctx.createBiquadFilter(), g = env(0.3 * v, 0.7, 1.9, t); f.type = 'bandpass'; f.Q.value = 0.9; f.frequency.setValueAtTime(180, t); f.frequency.exponentialRampToValueAtTime(900, t + 0.8); f.frequency.exponentialRampToValueAtTime(220, t + 2.5); n.connect(f); f.connect(g); out(g, x, 0.7);
  },
  tick({ v = 0.3, x, pitch = 0.5 }, t) {
    const o = ctx.createOscillator(), g = env(0.05 * v, 0.002, 0.09, t); o.frequency.value = 1800 + 2600 * pitch; o.connect(g); out(g, x, 0.9); o.start(t); o.stop(t + 0.15);
  },
  swell({ v = 0.5, x }, t) {
    const root = 130.81 * Math.pow(2, SFS.math.mod(semis(Math.round(Zc)), 12) / 12);
    [0, 7, 12, 16].forEach((k, i) => { const o = ctx.createOscillator(), g = env(0.07 * v, 1.6, 3.2, t); o.type = 'triangle'; o.frequency.value = root * Math.pow(2, k / 12); o.detune.value = i * 3 - 4; o.connect(g); out(g, (x || 0) + (i - 1.5) * 0.3, 1.1); o.start(t); o.stop(t + 5); });
  },
};
const GAP = { thump: 0.25, chime: 0.07, whoosh: 0.5, tick: 0.045, swell: 1.5 };

A.play = (name, opt = {}) => {
  if (!A.on || !A.ready || !VOICES[name]) return;
  const t = ctx.currentTime;
  if (t - (last[name] || -9) < GAP[name]) return;
  last[name] = t; VOICES[name](opt, t + 0.01);
};
SFS.sound = A.play;
})();
