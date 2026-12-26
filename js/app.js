/* Snowflake from scratch: the page. Moves through the scales, shows the words
 * and controls, and keeps the picture smooth on whatever it runs on. */
(() => {
'use strict';

const $ = id => document.getElementById(id);
const E = SFS.engine, M = SFS.math, S = SFS.story, N = S.length, FLAKE = 6;
const canvas = $('c'), body = document.body;
const scene = i => SFS.byId[S[M.mod(i, N)].id];
const store = {
  get(k, d) { try { const v = localStorage.getItem('sfs.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('sfs.' + k, JSON.stringify(v)); return true; } catch { return false; } },
};

/* ------------------------------------------------------------------ start */

const sorry = text => { $('sorry').textContent = text; $('sorry').hidden = false; $('title').hidden = true; };
if (!E.init(canvas)) { sorry('This piece draws everything on your graphics card, using WebGL 2, and this browser did not offer it. It should work in a current version of Chrome, Safari, Firefox or Edge.'); return; }
E.onLost = () => {
  sorry('The graphics card let go of the picture. If this button does nothing, reload the page.');
  $('sorry').append(el('button', { className: 'solid', textContent: 'Start again', onclick: () => location.reload() }));
  body.classList.add('lost'); setSound(false); if ($('flakes').open) $('flakes').close();
};
E.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------------------------------------------------------------- quality */

/* Start with a guess, then follow the frame rate: first the number of pixels
 * goes down, then the detail of the simulations. */
const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
E.q = E.G.software ? 0 : phone || (navigator.hardwareConcurrency || 4) <= 4 ? 1 : 2;
const PIXELS = [0.7e6, 1.5e6, 2.6e6];
const pace = { scale: E.G.software ? 0.6 : 1, sum: 0, n: 0, good: 0, lift: 6, rest: 0, was: null, held: false, sure: 0, climbs: 0 };

let box = { width: 1, height: 1 };                          // the picture's own size on the page
function fit() {
  box = canvas.getBoundingClientRect();
  const w = box.width, h = box.height, dpr = Math.min(devicePixelRatio || 1, 2);
  const k = Math.min(1, Math.sqrt(PIXELS[E.q] / (w * h * dpr * dpr))) * dpr * pace.scale;
  E.resize(w * k, h * k);
}
const best = E.q; let preparing = true;                      // never finer than the first guess
function watchPace(ms) {
  if (preparing) return;                                     // getting nine scenes ready makes any machine stutter
  if (pace.rest > 0) { pace.rest -= ms; return; }            // ignore the hiccup after a change
  if (ms > 400) return;
  pace.sum += ms; pace.n++;
  if (pace.sum < 900) return;
  const avg = pace.sum / pace.n, was = pace.was, set = (q, scale) => { E.q = q; pace.scale = scale; pace.good = 0; pace.rest = 700; fit(); };
  pace.sum = pace.n = 0; pace.sure--;
  /* Exactly 30 a second is often the browser's doing (Low Power Mode, a frame nobody has touched yet) and not
   * the graphics chip's. Try a quarter of the pixels once: if that is no faster, put them back and accept 30. */
  if (was) { pace.was = null; pace.held = avg > 31; if (!pace.held) pace.sure = 90; set(E.q, pace.held ? was : Math.min(was, Math.max(0.5, was * 0.8))); return; }
  if (avg < 28) pace.held = false;
  else if (!pace.held && Math.abs(avg - 33.3) < 1.5 && pace.sure <= 0) { pace.was = pace.scale; set(E.q, pace.scale * 0.5); return; }
  const beat = pace.held ? 33.3 : 16.7;
  if (avg > beat * 1.38) {
    pace.lift = Math.min(60, pace.lift * 2);                 // be slower to try again
    if (pace.scale > 0.62) set(E.q, Math.max(0.6, pace.scale * (avg > beat * 2.4 ? 0.75 : 0.88)));
    else if (E.q > 0) set(E.q - 1, 0.85);
    else if (pace.scale > 0.42) set(0, pace.scale * 0.88);
  } else if (avg < beat * 1.055 && (pace.scale < 1 || (E.q < best && pace.climbs < 2 * best)) && ++pace.good >= pace.lift) {
    pace.lift = Math.max(6, pace.lift * 0.8);
    if (pace.scale < 1) set(E.q, Math.min(1, pace.scale * 1.15)); else { pace.climbs++; set(E.q + 1, 0.7); }
  }
}
addEventListener('resize', fit); fit();

/* ------------------------------------------------------------- where we are */

/* Z is the place in the zoom: scene i sits at Z = i, and N is the first scene
 * again. It only ever moves smoothly. */
let Z = FLAKE, goal = FLAKE, trip = null, mode = 'title', dwell = 0, cued = -1, idle = 0, lap = 0, clock = 0, fade = 0;
const here = () => M.mod(Math.round(Z), N);

const ease = t => t * t * t * (t * (t * 6 - 15) + 10);
function travel(to, seconds, then) { trip = { from: Z, to, t: 0, seconds: Math.max(0.01, seconds), then }; goal = to; }
function goTo(i, auto) {
  // The nearest copy of scene i in the endless loop, but always onwards for 'next'.
  let to = i; const base = Math.round((Z - i) / N) * N; to += base;
  if (auto) while (to < Z - 0.3) to += N;
  const far = Math.abs(to - Z);
  travel(to, E.calm ? 0.8 : auto ? 5.4 : Math.min(9, 1.6 + far * 1.5));
}

/* The guided journey: stay a while at each scene, then move on to the next. */
function play(on, afresh) {
  if (on) { endFinish(); mode = 'journey'; dwell = 0; const i = Math.round(Z); cued = afresh ? -1 : i; if (Math.abs(Z - i) > 0.02 && !trip) travel(i, 1.4); }
  else if (mode === 'journey') mode = 'free';
  $('play').textContent = mode === 'journey' ? 'Pause' : 'Carry on';
}
function stopTour() { endFinish(); if (mode === 'journey' || mode === 'rewind') { trip = null; goal = Z; body.classList.remove('rewinding'); mode = 'journey'; play(false); } }

function begin(sound) {
  setSound(sound);
  if (scene(FLAKE).stage) scene(FLAKE).stage.on = false;     // the flake may leave the title
  body.classList.remove('titling'); body.classList.add('rewinding');
  mode = 'rewind';
  // From the finished snowflake back out to the beginning of everything.
  travel(0, E.calm ? 1.5 : 13, () => { body.classList.remove('rewinding'); play(true, true); });
}

function move(dt) {
  if (trip && E.calm) {                                      // less motion: fade out, cut, fade in
    trip.t += dt / 0.4; fade = Math.min(fade, 1 - trip.t);
    if (trip.t >= 1) { const f = trip.then; Z = goal = trip.to; trip = null; fade = 0; if (f) f(); }
    return;
  }
  if (trip) {
    trip.t += dt / trip.seconds;
    Z = M.lerp(trip.from, trip.to, trip.t >= 1 ? 1 : trip.seconds > 8 ? M.lerp(ease(trip.t), trip.t, 0.35) : ease(trip.t));
    if (trip.t >= 1) { const f = trip.then; trip = null; goal = Z; if (f) f(); }
    return;
  }
  if (mode === 'journey') {
    const i = Math.round(Z), st = S[M.mod(i, N)];
    if (cued !== i) { cued = i; dwell = 0; const s = scene(i); if (s.cue) s.cue(); }
    dwell += dt;
    // Lean in very slowly, so that the picture is never quite still.
    if (!E.calm) { const lean = (st.lean ?? 0.13) * M.smooth(0, 1, dwell / st.stay); Z = i + lean; goal = Z; }
    if (dwell > st.stay && !fingers.size) {
      const j = M.mod(i, N);
      if (j === 0 && lap > 0) { finish(); return; }
      if (j === N - 1) lap++;
      travel(i + 1, E.calm ? 0.8 : 5.4);
    }
    return;
  }
  // Free: follow the wheel or fingers, and never rest halfway between two scenes.
  idle += dt;
  if (idle > 1.1 && !fingers.size) { const i = Math.round(goal), z = goal - i; if (Math.abs(z) > 0.3) goal = M.lerp(goal, i + Math.sign(z) * 0.29, 1 - Math.exp(-dt * 3)); }
  Z = M.lerp(Z, goal, 1 - Math.exp(-dt * 7));
}

/* --------------------------------------------------------------- touching */

const fingers = new Map(); let pinch = 0, press = null;
const at = e => ({ x: e.clientX / box.width * 2 - 1, y: 1 - e.clientY / box.height * 2, aspect: box.width / box.height });
const nudge = d => { if (mode === 'title') return; stopTour(); trip = null; goal += d; idle = 0; };

canvas.addEventListener('pointerdown', e => {
  if (mode === 'title') return;
  canvas.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, e);
  if (fingers.size === 2) { if (press) { press.s.orbit.held = false; if (press.used) press.s.pointer({ type: 'up', ...at(e), dx: 0, dy: 0 }); } press = null; const [a, b] = [...fingers.values()]; pinch = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); return; }
  if (fingers.size > 2) return;
  const s = scene(Math.round(Z)), p = at(e);
  const used = !!(s.state === 'ready' && s.pointer && s.pointer({ type: 'down', ...p, dx: 0, dy: 0 }));
  press = { s, used, x0: e.clientX, y0: e.clientY, x: p.x, y: p.y, when: e.timeStamp, moved: false, last: e.timeStamp };
  s.orbit.held = !used; s.orbit.vy = s.orbit.vp = 0;
});
canvas.addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, e);
  if (fingers.size >= 2) {
    const [a, b] = [...fingers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (pinch > 0 && d > 0) nudge(Math.log(d / pinch) / Math.log(12)); pinch = d; return;
  }
  if (!press) return;
  const p = at(e), dx = p.x - press.x, dy = p.y - press.y, s = press.s;
  if (!press.moved && Math.hypot(e.clientX - press.x0, e.clientY - press.y0) < 7) return;
  if (mode === 'journey') dwell = Math.min(dwell, S[M.mod(Math.round(Z), N)].stay - 9);
  press.moved = true; press.x = p.x; press.y = p.y;
  if (press.used) { s.pointer({ type: 'move', ...p, dx, dy }); return; }
  const o = s.orbit, ky = -1.9 * Math.min(p.aspect, 1.6) / 1.2, kp = -1.5, dt = Math.max(0.008, (e.timeStamp - press.last) / 1000); press.last = e.timeStamp;
  o.yaw += dx * ky; o.pitch += dy * kp;
  o.vy = M.lerp(o.vy, M.clamp(dx * ky / dt, -4, 4), 0.35); o.vp = M.lerp(o.vp, M.clamp(dy * kp / dt, -3, 3), 0.35);
});
const lift = e => {
  if (!fingers.delete(e.pointerId)) return;
  pinch = 0;
  if (!press) return;
  const { s, used, moved, when, last } = press, p = at(e); press = null;
  s.orbit.held = false; if (e.timeStamp - last > 90) s.orbit.vy = s.orbit.vp = 0;
  if (used) s.pointer({ type: 'up', ...p, dx: 0, dy: 0 });
  if (!moved && e.type === 'pointerup' && e.timeStamp - when < 450 && s.state === 'ready' && s.pointer) { s.pointer({ type: 'tap', ...p, dx: 0, dy: 0 }); if (mode === 'journey') dwell = Math.min(dwell, S[M.mod(Math.round(Z), N)].stay - 9); }
};
canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift);
canvas.addEventListener('contextmenu', e => e.preventDefault());

/* Scrolling down goes down in size. A trackpad pinch arrives as ctrl + wheel,
 * where spreading the fingers means closer. */
addEventListener('wheel', e => {
  if ($('flakes').open) return;
  e.preventDefault();
  const px = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * innerHeight : e.deltaY;
  nudge(e.ctrlKey ? -px * 0.006 : M.clamp(px, -160, 160) * 0.0011);
}, { passive: false });

addEventListener('keydown', e => {
  if (mode === 'title' || $('flakes').open || e.metaKey || e.ctrlKey || e.altKey) return;
  const inForm = e.target.closest && e.target.closest('input, .pad'), onButton = e.target.closest && e.target.closest('button');
  if (inForm && /^(Arrow|Page|Home|End)/.test(e.key)) return;
  if (e.repeat && (trip || !/^(Arrow|Page)/.test(e.key))) return;      // a held arrow moves on one scene at a time
  const step = d => { const to = Math.round(trip ? trip.to : goal) + d; stopTour(); travel(to, Math.min(9, 1.6 + Math.abs(to - Z) * 1.5)); };
  if (e.key === 'ArrowDown' || e.key === 'PageDown') step(1);
  else if (e.key === 'ArrowUp' || e.key === 'PageUp') step(-1);
  else if (e.key === ' ' && !onButton) $('play').click();
  else if (/^[1-9]$/.test(e.key)) { stopTour(); goTo(+e.key - 1); }
  else if (e.key.toLowerCase() === 'h') $('bhide').click();
  else if (e.key.toLowerCase() === 'm') $('bsound').click();
  else return;
  e.preventDefault();
});

/* A button clicked with the mouse gives the keyboard back, so that Space means pause. */
document.addEventListener('click', e => { const b = document.activeElement; if (e.detail && !$('flakes').open && b && b.matches('button')) b.blur(); });

/* ------------------------------------------------------------------ units */

let units = store.get('units', /^en-(US|LR)|^my/i.test(navigator.language || '') ? 'us' : 'metric');
const tidy = (n, d) => (n >= 100 ? Math.round(n / Math.pow(10, Math.floor(Math.log10(n)) - 1)) * Math.pow(10, Math.floor(Math.log10(n)) - 1) : n >= 10 ? Math.round(n) : +n.toFixed(d ?? 1)).toLocaleString('en-US');
/* Scenes write metric; turn it into miles, inches and Fahrenheit on request. */
function inUnits(text) {
  if (units !== 'us' || !text) return text;
  const num = s => parseFloat(s.replace(/,/g, '').replace('\u2212', '-'));
  return text
    .replace(/([-\u2212]?[\d.,]*\d)\s?°C/g, (_, a) => String(Math.round(num(a) * 9 / 5 + 32)).replace('-', '\u2212') + ' °F')
    .replace(/([\d.,]*\d)( (?:thousand|million|billion))? km\b/g, (_, a, b) => tidy(num(a) * 0.6214) + (b || '') + ' miles')
    .replace(/([\d.,]*\d) cm\b/g, (_, a) => { const n = num(a) * 0.3937; return tidy(n) + (Math.abs(n - 1) < 0.05 ? ' inch' : ' inches'); });
}
function acrossText(m) {
  const LY = 9.461e15;
  if (m >= 1e9 * LY) return tidy(m / LY / 1e9) + ' billion light-years';
  if (m >= 1e6 * LY) return tidy(m / LY / 1e6) + ' million light-years';
  if (m >= LY) return tidy(m / LY) + ' light-years';
  if (m >= 1e15) return inUnits(tidy(m / 1e15) + ' thousand billion km').replace('thousand billion', 'trillion');
  if (m >= 1e12) return inUnits(tidy(m / 1e12) + ' billion km');
  if (m >= 1e9) return inUnits(tidy(m / 1e9) + ' million km');
  if (m >= 1609 || (units !== 'us' && m >= 1000)) return inUnits(tidy(m / 1000) + ' km');
  if (m >= 1) return units === 'us' ? tidy(m * 3.281) + ' feet' : tidy(m) + ' metres';
  if (m >= 0.01) return inUnits(tidy(m * 100) + ' cm');
  if (m >= 1e-3) return tidy(m * 1e3) + ' mm';
  if (m >= 1e-6) return tidy(m * 1e6) + ' thousandths of a mm';
  if (m >= 1e-9) return tidy(m * 1e9) + ' millionths of a mm';
  return tidy(m * 1e12) + ' billionths of a mm';
}
const one = text => text.replace(/^1 (light-year|mile|metre|thousandth|millionth|billionth)s\b/, '1 $1');
/* How wide the picture is. Near a scene the figure follows that scene's own
 * zoom; the rest of the way to the next one goes by while the two cross over. */
function metresAt(Z) {
  const i = Math.floor(Z), f = Z - i, A = M.mod(i, N), B = M.mod(i + 1, N);
  const wide = n => { const s = scene(n); return Math.log10(s.state === 'ready' && s.wide ? s.wide() : S[n].metres); }, zoom = n => Math.log10(scene(n).span || 30), a = wide(A), b = wide(B);
  // The seam: smaller and smaller, then the whole sky.
  if (A === N - 1) return f < 0.42 ? Math.pow(10, a - f * zoom(A) - 30 * Math.max(0, f - 0.32)) : f > 0.62 ? Math.pow(10, b + (1 - f) * zoom(B)) : 0;
  const gap = Math.max(0.2, a - b);
  return Math.pow(10, M.lerp(a - f * Math.min(zoom(A), gap), b + (1 - f) * Math.min(zoom(B), gap), M.smooth(0.32, 0.68, f)));
}

/* ------------------------------------------------------------------ words */

let shown = -1, turning = 0;
function tellStory(i) {
  if (i === shown) return;
  const first = shown < 0; shown = i;
  const put = () => {
    const s = S[shown];
    document.querySelector('#story h2').textContent = s.title; $('words').textContent = s.text;
    document.querySelectorAll('#has li').forEach(li => li.classList.toggle('got', !!s.has[li.dataset.k]));
    $('story').classList.remove('turning');
  };
  if (first) put(); else { $('story').classList.add('turning'); clearTimeout(turning); turning = setTimeout(put, 420); }
  buildControls(i);
  stops.forEach((b, k) => k === i ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'));
}

const rail = $('rail');
const stops = S.map((s, i) => { const b = document.createElement('button'); b.textContent = s.name; b.style.top = i / (N - 1) * 100 + '%'; b.setAttribute('aria-label', s.name); b.onclick = () => { if (!railMoved) { stopTour(); goTo(i); } }; rail.append(b); return b; });
/* The rail can also be dragged like a scroll bar. */
let railDown = false, railMoved = false;
rail.addEventListener('pointerdown', e => { railDown = true; railMoved = false; rail._y = e.clientY; rail._lap = Math.floor((Z + 0.5) / N) * N; });
addEventListener('pointermove', e => { if (!railDown) return; if (Math.abs(e.clientY - rail._y) > 6) railMoved = true; if (!railMoved) return; const r = rail.getBoundingClientRect(); stopTour(); trip = null; idle = 0; goal = rail._lap + M.clamp((e.clientY - r.top) / r.height) * (N - 1); });
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { railDown = false; setTimeout(() => { railMoved = false; }, 0); });

/* --------------------------------------------------------------- controls */

let live = [];
const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
function buildControls(i) {
  const s = scene(i), box = $('controls'); box.textContent = ''; live = [];
  $('hint').textContent = S[i].tap;
  for (const c of s.controls || []) {
    if (c.type === 'button') { box.append(el('button', { id: 'k-' + c.id, textContent: c.label, onclick: () => { c.on(); touchPause(); } })); continue; }
    if (c.type === 'slider') {
      const num = el('output'), input = el('input', { type: 'range', id: 'k-' + c.id, min: c.min, max: c.max, step: c.step || (c.max - c.min) / 200 });
      const draw = () => { input.style.setProperty('--at', (c.value - c.min) / (c.max - c.min) * 100 + '%'); num.textContent = c.format ? inUnits(c.format(c.value)) : ''; };
      input.value = c.value; draw();
      input.oninput = () => { c.value = +input.value; c.on(c.value); draw(); touchPause(); };
      let seen = c.value;
      live.push(() => { if (c.value !== seen) { seen = c.value; if (document.activeElement !== input || +input.value !== seen) input.value = seen; draw(); } });
      box.append(el('label', { className: 'ctl', htmlFor: input.id }, el('span', {}, c.label, num), input));
    }
    if (c.type === 'pad') {
      const dot = el('i'), pad = el('div', { className: 'pad', tabIndex: 0, id: 'k-' + c.id }, dot);
      for (const m of c.marks || []) { const t = el('em', { textContent: m.text }); t.style.left = (m.x - c.x.min) / (c.x.max - c.x.min) * 100 + '%'; t.style.top = (1 - (m.y - c.y.min) / (c.y.max - c.y.min)) * 100 + '%'; pad.append(t); }
      pad.setAttribute('role', 'application'); pad.setAttribute('aria-label', `${c.label}. Arrow keys: ${c.x.label} and ${c.y.label}`);
      const left = el('span', { textContent: c.x.ends ? c.x.ends[0] : 'colder' }), right = el('span', { textContent: c.x.ends ? c.x.ends[1] : 'warmer' });
      // The dot stays 14 px inside the frame, so that it is whole at the ends too.
      const rim = 14, along = t => `calc(${rim}px + ${t.toFixed(4)} * (100% - ${rim * 2}px))`;
      const draw = () => { dot.style.left = along((c.value[0] - c.x.min) / (c.x.max - c.x.min)); dot.style.top = along(1 - (c.value[1] - c.y.min) / (c.y.max - c.y.min)); };
      const set = (x, y) => { c.value = [M.clamp(x, c.x.min, c.x.max), M.clamp(y, c.y.min, c.y.max)]; c.on(c.value); draw(); touchPause(); };
      const aim = e => { const r = pad.getBoundingClientRect(); set(M.lerp(c.x.min, c.x.max, (e.clientX - r.left - rim) / (r.width - rim * 2)), M.lerp(c.y.max, c.y.min, (e.clientY - r.top - rim) / (r.height - rim * 2))); };
      pad.onpointerdown = e => { pad.setPointerCapture(e.pointerId); aim(e); }; pad.onpointermove = e => { if (pad.hasPointerCapture(e.pointerId)) aim(e); };
      pad.onkeydown = e => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (d) { e.preventDefault(); set(c.value[0] + d[0] * (c.x.max - c.x.min) / 30, c.value[1] + d[1] * (c.y.max - c.y.min) / 30); } };
      draw(); live.push(draw);
      box.append(el('div', { className: 'ctl' }, el('span', {}, c.label), pad, el('div', { className: 'padx' }, left, el('span', { textContent: 'up is wetter' }), right)));
    }
  }
  if (i === FLAKE) box.append(el('button', { id: 'keep', textContent: 'Keep this one', onclick: keepFlake }));
}
/* Playing with something keeps the journey here a little longer. */
function touchPause() { if (mode === 'journey') dwell = Math.min(dwell, S[M.mod(Math.round(Z), N)].stay - 12); }

/* -------------------------------------------------------- kept snowflakes */

let kept = store.get('flakes', []); const MAX = 24;
kept = Array.isArray(kept) ? kept.filter(f => f && f.recipe && f.img) : [];
/* Store as many as fit, dropping the oldest from the store but never from the page. */
const storeFlakes = () => { for (let n = 0; n <= kept.length; n++) if (store.set('flakes', kept.slice(n))) return true; return false; };
const lasting = storeFlakes();                               // false where the browser lets us store nothing
/* Is b the same crystal as a, at the same moment or later in its growth? */
const later = (a, b) => a.recipe.seed === b.recipe.seed && a.tick <= b.tick && b.recipe.path.length >= a.recipe.path.length
  && b.recipe.path.every((k, i) => i < a.recipe.path.length ? k.join() === a.recipe.path[i].join() : k[0] >= a.tick);
const portrait = px => { const s = SFS.byId.snowflake; return s && s.state === 'ready' && s.portrait ? s.portrait(px) : null; };
function saveFlake() {
  const s = SFS.byId.snowflake, pic = portrait(200); if (!pic || !s.recipe) return false;
  const flake = { recipe: s.recipe(), tick: s.tick, img: pic.toDataURL('image/png'), when: Date.now() };
  if (kept.some(f => later(flake, f))) return true;          // a kept one growing again: we have it, further grown
  kept = [...kept.filter(f => !later(f, flake)), flake].slice(-MAX); storeFlakes();
  showCount(); snowThem(); return true;
}
function keepFlake(e) { const b = e.currentTarget; if (saveFlake()) { b.textContent = 'Kept. It will fall in the valley'; setTimeout(() => { b.textContent = 'Keep this one'; }, 2600); SFS.sound('chime', { v: 0.7, pitch: 0.8 }); } touchPause(); }
const showCount = () => { $('count').textContent = kept.length || ''; };
/* The ones you keep fall in the valley. */
async function snowThem() {
  const v = SFS.byId.valley; if (!v || !v.setFlakes) return;
  const list = await Promise.all(kept.slice(-8).map(f => new Promise(ok => { const im = new Image(); im.onload = () => { const c = el('canvas', { width: im.width, height: im.height }); c.getContext('2d').drawImage(im, 0, 0); ok(c); }; im.onerror = () => ok(null); im.src = f.img; })));
  await v.warming; if (v.state === 'ready') v.setFlakes(list.filter(Boolean));
}
function openFlakes() {
  const g = $('grid'); g.textContent = '';
  $('flakesnote').textContent = kept.length ? 'Pick one to grow it again. The newest eight are falling in the valley.' + (lasting ? '' : ' They last until you close or reload this page.') : 'None yet. Go to the snowflake, steer it through the cloud, and keep the ones you like. They ' + (lasting ? 'stay on this device and ' : '') + 'fall in the valley.';
  [...kept].reverse().forEach((f, n) => {
    const d = new Date(f.when).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    g.append(el('figure', {}, el('button', { className: 'flake', ariaLabel: `Grow snowflake ${kept.length - n} again`, onclick: () => { $('flakes').close(); stopTour(); SFS.byId.snowflake.regrow(f.recipe); goTo(FLAKE); } }, el('img', { src: f.img, alt: '' })),
      el('figcaption', {}, d, el('button', { className: 'drop', textContent: 'Let it melt', onclick: () => { kept = kept.filter(x => x !== f); storeFlakes(); showCount(); snowThem(); openFlakes(); } }))));
  });
  if (!$('flakes').open) $('flakes').showModal();
}

/* The end of the first time round. */
function finish() {
  lap = 0; play(false); const pic = portrait(380);
  if (pic) { $('finishpic').src = pic.toDataURL('image/png'); saveFlake(); }
  $('finishpic').hidden = !pic; $('finish').hidden = false; body.classList.add('ending'); SFS.sound('swell', { v: 0.8 });
}
function endFinish() { $('finish').hidden = true; body.classList.remove('ending'); }
$('again').onclick = () => play(true, true);
$('another').onclick = () => { endFinish(); SFS.byId.snowflake.reseed(newSeed()); goTo(FLAKE); play(false); mode = 'free'; $('play').textContent = 'Carry on'; };
$('explore').onclick = () => { endFinish(); $('play').textContent = 'Carry on'; };
const newSeed = () => (Date.now() ^ Math.random() * 1e9) >>> 0;

/* ---------------------------------------------------------------- buttons */

function setSound(on) { SFS.audio.set(on); $('bsound').setAttribute('aria-pressed', SFS.audio.on); $('bsound').setAttribute('aria-label', SFS.audio.on ? 'Turn sound off' : 'Turn sound on'); }
const showUnits = () => { $('bunits').textContent = units === 'us' ? 'mi' : 'km'; $('bunits').setAttribute('aria-label', units === 'us' ? 'Switch to kilometres and Celsius' : 'Switch to miles and Fahrenheit'); };
$('start').onclick = () => begin(true); $('startquiet').onclick = () => begin(false);
$('bsound').onclick = () => setSound(!SFS.audio.on);
$('bunits').onclick = () => { units = units === 'us' ? 'metric' : 'us'; store.set('units', units); showUnits(); buildControls(here()); };
$('bflakes').onclick = openFlakes; $('flakesclose').onclick = () => $('flakes').close();
$('flakes').onclick = e => { if (e.target === $('flakes')) $('flakes').close(); };
$('bhide').onclick = () => { const q = body.classList.toggle('quiet'); $('bhide').setAttribute('aria-label', q ? 'Show the words' : 'Hide the words'); fit(); };
$('play').onclick = () => { if (mode === 'journey') { stopTour(); } else play(true); };
$('next').onclick = () => { const on = mode === 'journey'; const to = Math.round(trip ? trip.to : goal) + 1; if (on) { trip = null; if (M.mod(to, N) === 0) lap++; travel(to, E.calm ? 0.8 : 3.6); } else { travel(to, E.calm ? 0.8 : 3.6); } };
$('toggle').onclick = () => { const on = body.classList.toggle('playing-with'); $('toggle').textContent = on ? 'Words' : 'Controls'; $('toggle').setAttribute('aria-expanded', on); };
document.addEventListener('visibilitychange', () => SFS.audio.sleep(document.hidden));
showUnits(); showCount();

/* ------------------------------------------------------------------ frame */

const pins = Array.from({ length: 6 }, () => $('labels').appendChild(el('span', { hidden: true })));
function drawLabels() {
  const s = scene(Math.round(Z)), z = Z - Math.round(Z);
  const list = s.state === 'ready' && s.labels && mode !== 'title' ? s.labels({ z, zoom: Math.pow(s.span, z), w: E.w, h: E.h, aspect: E.w / E.h, time: s.age, yaw: s.orbit.yaw, pitch: s.orbit.pitch, q: E.q, calm: E.calm, px: E.h / 900 }) || [] : [];
  // Keep clear of the words, the list of scales, the edge and each other.
  const edge = rail.getBoundingClientRect(), words = [$('story').getBoundingClientRect(), $('panel').getBoundingClientRect()], taken = [];
  pins.forEach((p, i) => {
    const L = list[i]; let a = L ? M.clamp(L.a ?? 1) : 0; p.hidden = a < 0.01; if (p.hidden) return;
    if (p._t !== L.text) { p.textContent = p._t = L.text; p._w = p.offsetWidth; }
    const x = (L.x * 0.5 + 0.5) * box.width, y = (0.5 - L.y * 0.5) * box.height, end = (y < edge.bottom + 14 ? edge.left : box.width) - 10;
    const left = x + p._w > end - (p._left ? 30 : 0) && x > p._w;
    if (left !== p._left) { p._left = left; p._in = 0; p.classList.toggle('left', left); }
    a *= p._in = Math.min(1, p._in + 0.05);                  // comes up again on its new side instead of jumping across
    const x0 = left ? x - p._w : x;
    for (const t of taken) if (x0 < t.x + t.w && t.x < x0 + p._w) a *= M.smooth(15, 26, Math.abs(y - t.y));
    for (const r of words) if (x0 < r.right && r.left < x0 + p._w) a *= M.smooth(8, 26, r.top - y);
    if (a > 0.3) taken.push({ x: x0, y, w: p._w });
    p.style.opacity = a; p.style.transform = `translate(${x0.toFixed(1)}px, ${y.toFixed(1)}px) translateY(-50%)`;
  });
}
/* On a phone the title flake hangs between the title and the line under it. */
function stageFlake() {
  const f = scene(FLAKE);
  if (innerWidth > 720) { f.stage = null; f.staged = 0; return; }
  const a = document.querySelector('#title h1').getBoundingClientRect().bottom, b = document.querySelector('#title p').getBoundingClientRect().top;
  if (!f.stage) f.staged = 1;
  f.stage = { on: true, rise: 1 - (a + b) / box.height, room: Math.max(0.2, (b - a - 24) / box.height / 0.76) };
}
let slow = 0;
function drawWords(dt) {
  $('bead').style.top = (() => { const p = M.mod(Z, N); return (p <= N - 1 ? p / (N - 1) : 1 - M.smooth(0.3, 0.7, p - N + 1)) * 100 + '%'; })();
  const wide = metresAt(Z); $('across').textContent = wide > 5e-14 ? one(acrossText(wide)) + ' across' : 'smaller than anything we can see';
  if ((slow += dt) < 0.12) return; slow = 0;
  const s = scene(here()); $('fact').textContent = s.state === 'ready' && s.readout && Math.abs(Z - Math.round(Z)) < 0.4 ? inUnits(s.readout()) || '' : '';
  live.forEach(f => f());
  if (mode !== 'title' && mode !== 'rewind') tellStory(here());
}

let prev = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (E.dead || document.hidden) { prev = now; return; }
  const ms = now - prev; prev = now; watchPace(ms);
  const dt = M.clamp(ms / 1000, 0.004, 0.05);
  clock += dt; move(dt);
  if (mode === 'title') stageFlake();
  if (scene(Math.round(Z)).state === 'ready') fade = Math.min(1, fade + dt / 1.2);
  E.frame(dt, Z, { fade: M.smooth(0, 1, fade), time: clock % 97 });
  SFS.audio.tick(Z, clock);
  drawLabels(); drawWords(dt);
}

/* Get the scenes ready while the title is up: the snowflake first, then along
 * the way back to the beginning. Drawing each one once, tiny, makes the
 * graphics driver finish its homework before anybody is watching. */
async function prepare() {
  const order = [6, 5, 4, 3, 2, 1, 0, 7, 8], tiny = E.G.target(64, 40, { depth: true }), start = [$('start'), $('startquiet')];
  start.forEach(b => { b.disabled = true; });
  scene(FLAKE).seed = newSeed();                            // nobody gets the same first snowflake
  requestAnimationFrame(frame);
  for (let n = 0; n < order.length; n++) {
    const s = scene(order[n]);
    $('making').textContent = n === 0 ? 'Growing the first crystal' : `Making a universe: ${n} of ${N} scenes ready`;
    await E.warm(s);
    if (s.state === 'ready' && order[n] !== FLAKE) {
      await SFS.breathe();
      try { s.step(1 / 60, { time: 0, z: 0, q: E.q, calm: E.calm }); s.render({ z: 0, zoom: 1, w: tiny.w, h: tiny.h, aspect: 1.6, target: tiny, time: 0, yaw: s.orbit.yaw, pitch: s.orbit.pitch, q: E.q, calm: true, px: 0.05 }); } catch (err) { console.warn(s.id, err); }
    }
    if (order[n] === 0) start.forEach(b => { b.disabled = false; });   // enough for the way out
    await new Promise(r => setTimeout(r, 30));
  }
  tiny.dispose(); preparing = false; pace.rest = 900;
  const lost = S.filter((_, i) => scene(i).state === 'failed').map(s => s.name.toLowerCase());
  $('making').textContent = lost.length ? `Could not start: ${lost.join(', ')}. The rest will run.` : '';
  snowThem();
}
prepare();
})();
