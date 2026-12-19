// Headless self-test for Solmere Skies logic: world shape, flight model,
// ring scoring and landing grades. Run: node selftest.mjs
import { terrainHeight, isWater, onRunway, buildScatter, riverDistance } from './game/src/world.js';
import { freshPlane, stepPlane, windAt, PLANE } from './game/src/physics.js';
import { COURSES, makeCourse, checkRing, gradeLanding, timeBonus, rankFor } from './game/src/course.js';

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`FAIL  ${name} ${detail}`); }
}
const near = (a, b, eps) => Math.abs(a - b) < eps;

console.log('world');
check('runway is flat at 0', near(terrainHeight(0, 0), 0, 0.01) && near(terrainHeight(5, -300), 0, 0.01));
check('onRunway centre', onRunway(0, 100) && !onRunway(60, 100) && !onRunway(0, 700));
check('river is water', isWater(620 + Math.sin(0) * 260 + Math.sin(1.7) * 90, 0) || riverDistance(709, 0) < 34);
check('lake is water', isWater(980, -1250));
check('ridges rise high', terrainHeight(-2400, 600) > 180, `got ${terrainHeight(-2400, 600)}`);
check('valley floor is low', Math.abs(terrainHeight(-300, -800)) < 60);
check('height is deterministic', terrainHeight(123, -456) === terrainHeight(123, -456));
const scatter = buildScatter(1);
check('scatter has trees/houses/clouds', scatter.trees.length > 400 && scatter.houses.length > 60 && scatter.clouds.length > 20,
  `${scatter.trees.length}/${scatter.houses.length}/${scatter.clouds.length}`);
check('no trees on runway', scatter.trees.every((t) => !onRunway(t.x, t.z, 40)));
const scatter2 = buildScatter(1);
check('scatter deterministic', scatter.trees[0].x === scatter2.trees[0].x && scatter.houses.length === scatter2.houses.length);

console.log('physics');
{
  // Full-throttle takeoff roll, rotate, climb away.
  const p = freshPlane();
  let lifted = false, t = 0;
  for (let i = 0; i < 60 * 40 && !lifted; i++) {
    const ev = stepPlane(p, { pitch: p.speed > 30 ? 0.8 : 0, roll: 0, throttleDelta: 2, brake: false }, 1 / 60, t += 1 / 60, 0.5);
    if (ev.liftedOff) lifted = true;
  }
  check('takes off under full throttle', lifted && !p.onGround, `speed=${p.speed.toFixed(1)}`);
  const y0 = p.y;
  for (let i = 0; i < 60 * 8; i++) stepPlane(p, { pitch: 0.25, roll: 0, throttleDelta: 0, brake: false }, 1 / 60, t += 1 / 60, 0.5);
  check('climbs away', p.y > y0 + 40, `y ${y0.toFixed(0)} -> ${p.y.toFixed(0)}`);
  check('speed stays sane', p.speed > 25 && p.speed < 110, `speed=${p.speed.toFixed(1)}`);
}
{
  // Banked turn changes heading; level flight does not.
  const p = freshPlane();
  Object.assign(p, { onGround: false, y: 300, speed: 55, throttle: 0.8, heading: 0 });
  for (let i = 0; i < 60 * 4; i++) stepPlane(p, { pitch: 0.08, roll: 1, throttleDelta: 0, brake: false }, 1 / 60, i / 60, 0);
  check('bank turns the nose', Math.abs(p.heading) > 0.35, `heading=${p.heading.toFixed(2)}`);
  check('roll follows input', p.roll > 0.7, `roll=${p.roll.toFixed(2)}`);
}
{
  // Stall: slow + nose high sets the flag and sinks.
  const p = freshPlane();
  Object.assign(p, { onGround: false, y: 300, speed: 19, throttle: 0, pitch: 0.4 });
  let stalled = false;
  for (let i = 0; i < 60 * 2; i++) {
    stepPlane(p, { pitch: 1, roll: 0, throttleDelta: 0, brake: false }, 1 / 60, i / 60, 0);
    if (p.stalled) stalled = true;
  }
  check('stalls when slow and nose-high', stalled);
  check('stall sinks', p.y < 300, `y=${p.y.toFixed(0)}`);
}
{
  // Gentle runway touchdown is a landing; steep fast arrival is a crash.
  const p = freshPlane();
  Object.assign(p, { onGround: false, x: 2, z: -200, y: 6, speed: 33, throttle: 0.1, pitch: 0.02, heading: 0 });
  let td = null, crashed = false;
  for (let i = 0; i < 60 * 12 && !td && !crashed; i++) {
    const ev = stepPlane(p, { pitch: 0.05, roll: 0, throttleDelta: -0.2, brake: false }, 1 / 60, i / 60, 0);
    if (ev.touchedDown) td = ev.touchedDown;
    if (ev.crashed) crashed = true;
  }
  check('gentle arrival lands on runway', !!td && td.onRunway && !crashed, JSON.stringify(td));
  const q = freshPlane();
  Object.assign(q, { onGround: false, x: 0, z: -200, y: 30, speed: 80, throttle: 0, pitch: -0.55, heading: 0 });
  let qCrash = false;
  for (let i = 0; i < 60 * 6 && !qCrash; i++) {
    const ev = stepPlane(q, { pitch: -1, roll: 0.9, throttleDelta: 0, brake: false }, 1 / 60, i / 60, 0);
    if (ev.crashed) qCrash = true;
  }
  check('steep banked arrival crashes', qCrash);
}
{
  const w1 = windAt(12.5, 1), w2 = windAt(12.5, 1);
  check('wind deterministic', w1.x === w2.x && w1.z === w2.z);
  check('brakes stop the roll', (() => {
    const p = freshPlane(); p.speed = 30;
    for (let i = 0; i < 60 * 10; i++) stepPlane(p, { pitch: 0, roll: 0, throttleDelta: -2, brake: true }, 1 / 60, i / 60, 0);
    return p.speed < 0.5;
  })());
}

console.log('course & scoring');
check('three courses, rings above ground', COURSES.length === 3 && COURSES.every((c) =>
  c.rings.every(([x, y, z]) => y > terrainHeight(x, z) + 18)));
{
  const course = makeCourse(0);
  const ring = course.rings[0];
  const nx = Math.sin(ring.heading), nz = Math.cos(ring.heading);
  const prev = { x: ring.x - nx * 30, y: ring.y, z: ring.z - nz * 30 };
  const cur = { x: ring.x + nx * 30, y: ring.y, z: ring.z + nz * 30 };
  const hit = checkRing(course, prev, cur);
  check('dead-centre ring is perfect 1000', hit && hit.kind === 'perfect' && hit.points === 1000, JSON.stringify(hit));
  check('course advances', course.next === 1 && course.hits === 1);
}
{
  const course = makeCourse(0);
  const ring = course.rings[0];
  const nx = Math.sin(ring.heading), nz = Math.cos(ring.heading);
  const prev = { x: ring.x - nx * 30, y: ring.y + 90, z: ring.z - nz * 30 };
  const cur = { x: ring.x + nx * 30, y: ring.y + 90, z: ring.z + nz * 30 };
  const hit = checkRing(course, prev, cur);
  check('crossing outside the disc misses', hit && hit.kind === 'miss' && hit.points === 0);
}
{
  const course = makeCourse(1);
  check('time bonus rewards beating par', timeBonus(course, course.par - 30) > timeBonus(course, course.par + 30));
  const greaser = gradeLanding({ sink: 0.4, speed: 31, onRunway: true, centre: 1 });
  const thump = gradeLanding({ sink: 4.5, speed: 48, onRunway: true, centre: 12 });
  const field = gradeLanding({ sink: 0.8, speed: 30, onRunway: false, centre: 90 });
  check('landing grades order sensibly', greaser.points > thump.points && thump.points > field.points,
    `${greaser.points}/${thump.points}/${field.points}`);
  check('rank ladder', rankFor(99999, course) === 'Sky Captain of Solmere' && rankFor(10, course) === 'Student Pilot');
  check('stall speed below rotate speed sanity', PLANE.stallSpeed < PLANE.maxSpeed);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
