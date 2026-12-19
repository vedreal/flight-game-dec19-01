// Solmere Skies — a ring-running flight game over one golden valley.
// Take off from runway 36, thread every glowing gate against the clock,
// then bring the Kestrel home and grease the landing for the final grade.
//
// This module owns the game state machine (menu, flying, paused, help,
// results), the particle system, screenshot poses and the overlays; the
// world, physics, course and renderer live in their own modules.

import { Renderer } from './render.js';
import { Input } from './input.js';
import { SoundBank } from './audio.js';
import { buildScatter, terrainHeight } from './world.js';
import { freshPlane, stepPlane, windAt, PLANE } from './physics.js';
import { COURSES, makeCourse, checkRing, timeBonus, gradeLanding, rankFor } from './course.js';
import { clamp } from './rng.js';

const canvas = document.getElementById('game');
const renderer = new Renderer(canvas);
const sound = new SoundBank();
window.addEventListener('resize', () => renderer.resize());

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 1) || 1;
const scatter = buildScatter(seed);

const game = {
  mode: 'menu', // menu | flying | paused | help | results | crashed
  courseIndex: 0,
  course: makeCourse(0),
  plane: freshPlane(),
  view: 'chase',
  time: 0,
  elapsed: 0,
  flying: false,      // has lifted off at least once this flight
  landed: null,       // touchdown record
  result: null,
  message: null,
  particles: [],
  stallBeepAt: 0,
  menuAngle: 2.4,
  shot: params.get('shot'),
  best: loadBest(),
};

function loadBest() {
  try { return JSON.parse(localStorage.getItem('solmere-best') || '{}'); } catch { return {}; }
}
function saveBest() {
  try { localStorage.setItem('solmere-best', JSON.stringify(game.best)); } catch { /* private mode */ }
}

function say(text, color = '#ffe9b8', seconds = 2.4) {
  game.message = { text, color, until: game.time + seconds };
}

function resetFlight(courseIndex = game.courseIndex) {
  game.courseIndex = courseIndex;
  game.course = makeCourse(courseIndex);
  game.plane = freshPlane();
  game.elapsed = 0;
  game.flying = false;
  game.landed = null;
  game.result = null;
  game.particles = [];
  game.mode = 'flying';
  say(`${game.course.name} — throttle up with Shift, rotate at 55 kt`, '#ffe9b8', 3.6);
}

function finishFlight(crashed) {
  const course = game.course;
  const bonus = !crashed && course.next >= course.rings.length ? timeBonus(course, game.elapsed) : 0;
  const landing = crashed ? { grade: 'Wrecked', points: 0, note: 'The Kestrel will fly again — after repairs' }
    : gradeLanding(game.landed);
  const total = course.score + bonus + landing.points;
  const id = course.id;
  const isBest = !game.best[id] || total > game.best[id];
  if (isBest && !crashed) { game.best[id] = total; saveBest(); }
  game.result = {
    crashed, bonus, landing, total, isBest,
    rank: crashed ? 'Ground Crew' : rankFor(total, course),
    rings: `${course.hits}/${course.rings.length}`,
    perfects: course.perfects,
    time: game.elapsed,
  };
  game.mode = crashed ? 'crashed' : 'results';
  if (!crashed) sound.fanfare();
}

function burst(x, y, z, color, count = 42, speed = 16) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2, b = Math.acos(Math.random() * 2 - 1);
    game.particles.push({
      x, y, z,
      vx: Math.sin(b) * Math.cos(a) * speed * (0.4 + Math.random()),
      vy: Math.cos(b) * speed * 0.7,
      vz: Math.sin(b) * Math.sin(a) * speed * (0.4 + Math.random()),
      age: 0, life: 0.9 + Math.random() * 0.7,
      size: 1.1 + Math.random() * 1.6, alpha: 0.85, color,
    });
  }
}

function step(dt) {
  const plane = game.plane;
  const input = inputDevice.sample();
  const prev = { x: plane.x, y: plane.y, z: plane.z };
  const ev = stepPlane(plane, input, dt, game.time, game.course.wind);
  if (game.flying && !plane.onGround) game.elapsed += dt;
  if (game.flying && plane.onGround && game.course.next >= game.course.rings.length) game.elapsed += dt;

  if (ev.liftedOff && !game.flying) {
    game.flying = true;
    say('Airborne! Follow the gold ring', '#b8f0c8', 2.6);
  }
  if (!plane.onGround && game.flying) {
    const hit = checkRing(game.course, prev, plane);
    if (hit) {
      const ring = game.course.rings[game.course.next - 1];
      if (hit.kind === 'miss') {
        say('Ring missed', '#ffb08a', 1.8);
        sound.miss();
      } else {
        say(hit.kind === 'perfect' ? `PERFECT +${hit.points}` : `+${hit.points}`,
          hit.kind === 'perfect' ? '#ffd977' : '#b8f0c8', 2);
        sound.ring(hit.kind === 'perfect');
        burst(ring.x, ring.y, ring.z, hit.kind === 'perfect' ? 'rgba(255,205,90,A)' : 'rgba(150,240,190,A)');
      }
      if (hit.done) say('All rings! Land on runway 36', '#ffd977', 3.4);
    }
  }
  if (ev.touchedDown) {
    game.landed = ev.touchedDown;
    sound.thump(ev.touchedDown.sink > 2.6);
    burst(plane.x, plane.y - 1, plane.z, 'rgba(226,214,190,A)', 26, 9);
    if (game.course.next >= game.course.rings.length) {
      finishFlight(false);
    } else if (ev.touchedDown.onRunway) {
      say('Touchdown — throttle up and go again, or stop to finish', '#ffe9b8', 3);
    } else {
      say('Off-field landing — take off again if you can', '#ffb08a', 3);
    }
  }
  if (ev.crashed) {
    sound.thump(true);
    burst(plane.x, plane.y, plane.z, 'rgba(240,150,90,A)', 60, 20);
    finishFlight(true);
  }
  // Stopped on the ground after flying, course incomplete: flight over.
  if (game.mode === 'flying' && game.flying && plane.onGround && plane.speed < 1.2 && plane.throttle < 0.08
      && game.course.next < game.course.rings.length && game.landed) {
    finishFlight(false);
  }
  if (plane.stalled && game.time > game.stallBeepAt) {
    sound.stall();
    game.stallBeepAt = game.time + 0.55;
  }

  // Particles: wingtip contrails in hard turns, dust on the roll.
  const right = [Math.cos(plane.heading), 0, -Math.sin(plane.heading)];
  if (!plane.onGround && plane.speed > 38 && (Math.abs(plane.roll) > 0.42 || plane.speed > 74)) {
    for (const side of [-1, 1]) {
      game.particles.push({
        x: plane.x + right[0] * side * 11, y: plane.y - 0.4, z: plane.z + right[2] * side * 11,
        vx: 0, vy: -0.6, vz: 0, age: 0, life: 1.5, size: 0.85, alpha: 0.4,
        color: 'rgba(255,252,246,A)',
      });
    }
  }
  if (plane.onGround && plane.speed > 14) {
    game.particles.push({
      x: plane.x + (Math.random() - 0.5) * 6, y: plane.y - 1.6, z: plane.z + (Math.random() - 0.5) * 6,
      vx: -Math.sin(plane.heading) * 6, vy: 1.6, vz: -Math.cos(plane.heading) * 6,
      age: 0, life: 0.9, size: 1.5, alpha: 0.3, color: 'rgba(222,206,178,A)',
    });
  }
  for (const pt of game.particles) {
    pt.age += dt;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
    pt.vx *= 0.96; pt.vy = pt.vy * 0.96 + 0.4 * dt; pt.vz *= 0.96;
  }
  game.particles = game.particles.filter((pt) => pt.age < pt.life);
  sound.update(plane.throttle, plane.speed, !plane.onGround);
}

// ---- overlays ---------------------------------------------------------------
function overlayPanel(w, h) {
  const ctx = renderer.ctx;
  const x = (renderer.w - w) / 2, y = (renderer.h - h) / 2;
  ctx.fillStyle = 'rgba(13,18,32,0.78)';
  ctx.strokeStyle = 'rgba(255,220,160,0.4)';
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 22); ctx.fill(); ctx.stroke();
  return { x, y };
}

function drawMenu() {
  const ctx = renderer.ctx, { w, h } = renderer;
  // Title block, top-left over the live valley backdrop.
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(13,18,32,0.42)';
  ctx.beginPath(); ctx.roundRect(36, 34, 560, 196, 20); ctx.fill();
  ctx.fillStyle = '#ffd977';
  ctx.font = '800 58px Georgia, "Times New Roman", serif';
  ctx.fillText('Solmere Skies', 62, 102);
  ctx.fillStyle = '#f5f2e6';
  ctx.font = '600 19px system-ui, sans-serif';
  ctx.fillText('Ring-running over one golden valley', 64, 136);
  ctx.fillStyle = 'rgba(230,236,248,0.88)';
  ctx.font = '500 15.5px system-ui, sans-serif';
  ctx.fillText('Take off, thread every glowing gate against the clock,', 64, 168);
  ctx.fillText('then grease the landing back on runway 36.', 64, 192);

  // Course cards along the bottom.
  const cardW = Math.min(360, (w - 120) / 3), cardH = 168;
  const startX = (w - (cardW * 3 + 36)) / 2, cardY = h - cardH - 92;
  game.menuCards = [];
  COURSES.forEach((course, i) => {
    const x = startX + i * (cardW + 18);
    game.menuCards.push({ x, y: cardY, w: cardW, h: cardH, i });
    const selected = i === game.courseIndex;
    ctx.fillStyle = selected ? 'rgba(52,42,24,0.88)' : 'rgba(13,18,32,0.72)';
    ctx.strokeStyle = selected ? '#ffd977' : 'rgba(200,220,245,0.35)';
    ctx.lineWidth = selected ? 2.6 : 1.3;
    ctx.beginPath(); ctx.roundRect(x, cardY, cardW, cardH, 18); ctx.fill(); ctx.stroke();
    ctx.fillStyle = selected ? '#ffd977' : '#f5f2e6';
    ctx.font = '800 23px system-ui, sans-serif';
    ctx.fillText(`${i + 1} · ${course.name}`, x + 22, cardY + 42);
    ctx.fillStyle = 'rgba(230,236,248,0.9)';
    ctx.font = '500 14.5px system-ui, sans-serif';
    wrapText(course.blurb, x + 22, cardY + 72, cardW - 44, 20);
    ctx.fillStyle = 'rgba(255,226,160,0.95)';
    ctx.font = '600 14px system-ui, sans-serif';
    const best = game.best[course.id];
    ctx.fillText(`${course.rings.length} rings · par ${Math.floor(course.par / 60)}:${String(course.par % 60).padStart(2, '0')}${best ? ` · best ${best.toLocaleString('en-US')}` : ''}`, x + 22, cardY + cardH - 22);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff6e2';
  ctx.font = '800 21px system-ui, sans-serif';
  const pulse = 0.75 + Math.sin(game.time * 3) * 0.25;
  ctx.globalAlpha = pulse;
  ctx.fillText('Press ENTER or click a course to fly', w / 2, h - 44);
  ctx.globalAlpha = 1;
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(245,242,230,0.85)';
  ctx.fillText('Arrows / WASD fly · Shift/Ctrl throttle · C cockpit · H help', w / 2, h - 18);
  ctx.textAlign = 'left';
}

function wrapText(text, x, y, maxWidth, lineHeight) {
  const ctx = renderer.ctx;
  const words = text.split(' ');
  let line = '', cy = y;
  for (const word of words) {
    if (ctx.measureText(line + word).width > maxWidth && line) {
      ctx.fillText(line.trim(), x, cy);
      line = ''; cy += lineHeight;
    }
    line += word + ' ';
  }
  if (line.trim()) ctx.fillText(line.trim(), x, cy);
}

function drawHelp() {
  const ctx = renderer.ctx;
  const { x, y } = overlayPanel(620, 520);
  ctx.fillStyle = '#ffd977';
  ctx.font = '800 32px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('Flying the Kestrel', renderer.w / 2, y + 58);
  const rows = [
    ['↑ / W', 'Push — nose down'],
    ['↓ / S', 'Pull — nose up (rotate past 55 kt)'],
    ['← → / A D', 'Bank left and right (steer on the ground)'],
    ['Shift / Ctrl', 'Throttle up / down (or R / F, mouse wheel)'],
    ['Hold mouse', 'Steer toward the cursor like a stick'],
    ['B or Space', 'Wheel brakes'],
    ['C', 'Chase view ⇄ cockpit view'],
    ['P / Esc', 'Pause'],
    ['M', 'Mute'],
    ['N', 'New flight (back to the runway)'],
  ];
  ctx.font = '600 16.5px system-ui, sans-serif';
  rows.forEach(([key, what], i) => {
    const ry = y + 108 + i * 34;
    ctx.textAlign = 'right'; ctx.fillStyle = '#ffd977';
    ctx.fillText(key, x + 210, ry);
    ctx.textAlign = 'left'; ctx.fillStyle = '#f0f3fa';
    ctx.fillText(what, x + 232, ry);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(230,236,248,0.85)';
  ctx.font = '500 15px system-ui, sans-serif';
  ctx.fillText('Gold ring is next. Dead-centre is worth 1,000. Mind the stall,', renderer.w / 2, y + 462);
  ctx.fillText('watch the gusts, and land gently on the centreline.  H to close.', renderer.w / 2, y + 486);
}

function drawResults() {
  const ctx = renderer.ctx;
  const r = game.result;
  const { x, y } = overlayPanel(560, 500);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd977';
  ctx.font = '800 36px Georgia, serif';
  ctx.fillText(r.crashed ? 'A Rough Arrival' : 'Flight Complete', renderer.w / 2, y + 62);
  ctx.fillStyle = '#f5f2e6';
  ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillText(r.rank, renderer.w / 2, y + 94);
  const mm = Math.floor(r.time / 60), ss = Math.floor(r.time % 60);
  const rows = [
    ['Rings flown', `${r.rings}${r.perfects ? ` (${r.perfects} perfect)` : ''}`],
    ['Ring points', game.course.score.toLocaleString('en-US')],
    ['Time', `${mm}:${String(ss).padStart(2, '0')}  (par ${Math.floor(game.course.par / 60)}:${String(game.course.par % 60).padStart(2, '0')})`],
    ['Time bonus', `+${r.bonus.toLocaleString('en-US')}`],
    ['Landing', `${r.landing.grade}  +${r.landing.points}`],
  ];
  ctx.font = '600 17px system-ui, sans-serif';
  rows.forEach(([label, value], i) => {
    const ry = y + 146 + i * 40;
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(220,228,244,0.85)';
    ctx.fillText(label, x + 64, ry);
    ctx.textAlign = 'right'; ctx.fillStyle = '#ffe9b8';
    ctx.fillText(value, x + 496, ry);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(230,236,248,0.85)';
  ctx.font = 'italic 500 15px Georgia, serif';
  ctx.fillText(r.landing.note, renderer.w / 2, y + 356);
  ctx.fillStyle = '#ffd977';
  ctx.font = '800 44px ui-monospace, monospace';
  ctx.fillText(r.total.toLocaleString('en-US'), renderer.w / 2, y + 412);
  if (r.isBest && !r.crashed) {
    ctx.fillStyle = '#8fe6ae';
    ctx.font = '700 15px system-ui, sans-serif';
    ctx.fillText('★ New personal best ★', renderer.w / 2, y + 440);
  }
  ctx.fillStyle = '#fff6e2';
  ctx.font = '700 17px system-ui, sans-serif';
  ctx.fillText('ENTER fly again · 1/2/3 change course · Esc menu', renderer.w / 2, y + 472);
}

function drawPaused() {
  const ctx = renderer.ctx;
  overlayPanel(420, 210);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd977';
  ctx.font = '800 38px Georgia, serif';
  ctx.fillText('Paused', renderer.w / 2, renderer.h / 2 - 22);
  ctx.fillStyle = '#f0f3fa';
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillText('P or Esc to resume · N new flight · H help', renderer.w / 2, renderer.h / 2 + 26);
}

// ---- input actions ------------------------------------------------------------
const inputDevice = new Input(canvas, (key, event) => {
  sound.ensure();
  if (key === 'm') { sound.muted = !sound.muted; say(sound.muted ? 'Sound off' : 'Sound on', '#ffe9b8', 1.2); return; }
  if (game.shot) return;
  if (game.mode === 'menu') {
    if (key === '1' || key === '2' || key === '3') { game.courseIndex = Number(key) - 1; game.course = makeCourse(game.courseIndex); sound.click(); }
    else if (key === 'enter' || key === ' ') resetFlight();
    else if (key === 'h') game.mode = 'help';
    else if (key === 'mousedown' && game.menuCards) {
      const r = canvas.getBoundingClientRect();
      const mx = event.clientX - r.left, my = event.clientY - r.top;
      const card = game.menuCards.find((c) => mx >= c.x && mx <= c.x + c.w && my >= c.y && my <= c.y + c.h);
      if (card) resetFlight(card.i);
    }
    return;
  }
  if (game.mode === 'help') {
    if (key === 'h' || key === 'escape' || key === 'enter') game.mode = game.flying || game.elapsed > 0 ? 'flying' : 'menu';
    return;
  }
  if (game.mode === 'results' || game.mode === 'crashed') {
    if (key === 'enter' || key === ' ') resetFlight();
    else if (key === '1' || key === '2' || key === '3') resetFlight(Number(key) - 1);
    else if (key === 'escape') { game.mode = 'menu'; game.course = makeCourse(game.courseIndex); }
    return;
  }
  // flying / paused
  if (key === 'c') { game.view = game.view === 'chase' ? 'cockpit' : 'chase'; sound.click(); }
  else if (key === 'p' || key === 'escape') game.mode = game.mode === 'paused' ? 'flying' : 'paused';
  else if (key === 'h') game.mode = 'help';
  else if (key === 'n') resetFlight();
});

// ---- screenshot poses ---------------------------------------------------------
function poseShot(name) {
  const plane = game.plane;
  game.mode = 'flying';
  game.flying = true;
  game.time = 37.5;
  const set = (courseIndex, next, score, elapsed, view, pose) => {
    game.course = makeCourse(courseIndex);
    game.course.next = next;
    game.course.score = score;
    game.course.hits = next;
    game.course.rings.forEach((ring, i) => { if (i < next) ring.state = 'cleared'; });
    game.elapsed = elapsed;
    game.view = view;
    Object.assign(plane, pose);
  };
  if (name === 'cover') {
    set(0, 9, 7240, 118, 'chase', {
      x: 70, y: 128, z: 1520, heading: -2.86, pitch: -0.03, roll: 0.3,
      speed: 57, throttle: 0.82, onGround: false, vy: -1.2,
    });
  } else if (name === 'cockpit') {
    set(0, 4, 3610, 71, 'cockpit', {
      x: 280, y: 152, z: -680, heading: 1.98, pitch: 0.03, roll: -0.18,
      speed: 52, throttle: 0.8, onGround: false, vy: 1.8,
    });
  } else if (name === 'valley') {
    set(0, 3, 2910, 63, 'chase', {
      x: 470, y: 92, z: -560, heading: 0.38, pitch: 0.02, roll: 0.68,
      speed: 61, throttle: 0.85, onGround: false, vy: 0.6,
    });
  } else if (name === 'approach') {
    set(0, 10, 8460, 141, 'chase', {
      x: 24, y: 62, z: -1020, heading: 0.028, pitch: -0.055, roll: 0.07,
      speed: 35, throttle: 0.24, onGround: false, vy: -2.1,
    });
    say('All rings! Land on runway 36', '#ffd977', 99);
  } else if (name === 'menu') {
    game.mode = 'menu';
    game.course.next = 3;
    Object.assign(plane, {
      x: -760, y: 218, z: 780, heading: 2.25, pitch: 0.02, roll: 0.44,
      speed: 56, throttle: 0.8, onGround: false, vy: 0,
    });
  }
  plane.propPhase = 0.7;
  // A short contrail ribbon behind the aeroplane for the stills.
  const back = [-Math.sin(plane.heading), -Math.cos(plane.heading)];
  const right = [Math.cos(plane.heading), -Math.sin(plane.heading)];
  for (let i = 1; i <= 26; i++) {
    for (const side of [-1, 1]) {
      game.particles.push({
        x: plane.x + back[0] * i * 7 + right[0] * side * 11,
        y: plane.y - 0.4 - i * 0.22,
        z: plane.z + back[1] * i * 7 + right[1] * side * 11,
        vx: 0, vy: 0, vz: 0, age: i / 26 * 1.2, life: 1.6,
        size: 0.6, alpha: 0.3, color: 'rgba(255,252,246,A)',
      });
    }
  }
}
if (game.shot) poseShot(game.shot);

// ---- main loop ------------------------------------------------------------------
let last = performance.now();
let shotFrames = 0;
function frame(now) {
  // Screenshot poses render a few frozen frames, then stop: the still is
  // deterministic, the compositor has presented it, and headless capture
  // never waits on an endless loop.
  if (!game.shot || shotFrames < 4) requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;

  if (game.shot) {
    // Frozen pose: render the same frame forever for the camera.
  } else if (game.mode === 'menu') {
    game.time += dt;
    game.menuAngle += dt * 0.045;
    const a = game.menuAngle;
    const plane = game.plane;
    plane.x = Math.sin(a) * 980;
    plane.z = 150 + Math.cos(a) * 980;
    plane.y = 215 + Math.sin(game.time * 0.4) * 16;
    plane.heading = a + Math.PI / 2 + Math.PI; // tangent, nose into the turn
    plane.heading = Math.atan2(Math.cos(a), -Math.sin(a)) + Math.PI;
    plane.roll = 0.44;
    plane.pitch = 0.02;
    plane.speed = 56;
    plane.throttle = 0.8;
    plane.onGround = false;
    plane.propPhase = (plane.propPhase + dt * 40) % (Math.PI * 2);
    game.course.next = 3;
  } else if (game.mode === 'flying') {
    game.time += dt;
    // Sub-step physics for stability at low frame rates.
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    for (let i = 0; i < steps; i++) step(dt / steps);
  } else {
    game.time += dt * 0.25; // overlays keep a gentle pulse
  }

  renderer.draw({
    plane: game.plane,
    course: game.course,
    scatter,
    particles: game.particles,
    view: game.mode === 'menu' ? 'chase' : game.view,
    time: game.time,
    elapsed: game.elapsed,
    message: game.message,
    wind: windAt(game.time, game.course.wind),
    hideHud: game.mode === 'menu',
  });

  if (game.mode === 'menu') drawMenu();
  else if (game.mode === 'help') drawHelp();
  else if (game.mode === 'paused') drawPaused();
  else if (game.mode === 'results' || game.mode === 'crashed') drawResults();
  if (!window.__solmereReady) window.__solmereReady = true;
  shotFrames += 1;
}
requestAnimationFrame(frame);

// Exposed for the headless play-test: lets tooling read state, never needed to play.
window.__solmere = { game, resetFlight, terrainHeight, PLANE };
