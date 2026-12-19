// Flight model for the Solmere "Kestrel" tourer: a forgiving arcade model
// with honest ingredients — thrust against drag, lift that fades at low
// speed, a stall break, coordinated turns from bank, ground effect, wheel
// braking and seeded wind gusts. Pure functions of state + input + dt, so
// the node self-test can fly the aeroplane without a browser.

import { clamp, wrapAngle } from './rng.js';
import { terrainHeight, onRunway } from './world.js';

export const PLANE = {
  maxSpeed: 92,        // m/s at full throttle, level
  stallSpeed: 24,      // m/s: below this the wing lets go
  rotateSpeed: 27,     // m/s: nose-up authority on the runway
  gearHeight: 2.1,     // metres from belly reference to wheels
  maxBank: 1.15,       // radians
  maxPitch: 0.62,
};

export function freshPlane() {
  return {
    x: 0, y: PLANE.gearHeight, z: -390,
    heading: 0,          // radians, 0 = north, clockwise seen from above
    pitch: 0, roll: 0,
    speed: 0,            // m/s along the flight path
    vy: 0,               // vertical speed m/s (derived, kept for HUD/landing)
    throttle: 0,
    onGround: true,
    stalled: false,
    propPhase: 0,
  };
}

// Wind: a base breeze from the west plus slow seeded gusts. Deterministic
// in time so replays and screenshots agree.
export function windAt(t, strength = 1) {
  const gust = Math.sin(t * 0.37) * 0.5 + Math.sin(t * 0.91 + 2.1) * 0.35 + Math.sin(t * 2.3 + 0.6) * 0.15;
  return { x: (3.2 + gust * 3.4) * strength, z: Math.sin(t * 0.23 + 1.2) * 1.6 * strength, gust };
}

/**
 * Advance the aeroplane one step.
 * input: { pitch: -1..1 (pull up positive), roll: -1..1, throttleDelta, brake }
 * Returns events: { liftedOff, touchedDown: {sink, speed, onRunway, centre} | null, crashed }
 */
export function stepPlane(p, input, dt, t, windStrength = 1) {
  const ev = { liftedOff: false, touchedDown: null, crashed: false };
  dt = Math.min(dt, 0.05);
  p.throttle = clamp(p.throttle + (input.throttleDelta || 0) * dt, 0, 1);
  p.propPhase = (p.propPhase + dt * (4 + p.throttle * 46)) % (Math.PI * 2);

  const wind = windAt(t, windStrength);
  const groundY = terrainHeight(p.x, p.z) + PLANE.gearHeight;
  const agl = p.y - groundY;

  if (p.onGround) {
    // Rolling: thrust, drag, rolling friction, brakes. Steering fades in
    // with speed; the nose only lifts past rotate speed.
    const thrust = p.throttle * 11.5;
    const drag = 0.0016 * p.speed * p.speed + (input.brake ? 7.5 : 0.55);
    p.speed = Math.max(0, p.speed + (thrust - drag) * dt);
    p.heading += (input.roll || 0) * clamp(p.speed / 26, 0, 1) * 0.42 * dt;
    const wantPitch = p.speed > PLANE.rotateSpeed ? clamp(input.pitch, 0, 1) * 0.34 : 0;
    p.pitch += (wantPitch - p.pitch) * Math.min(1, dt * 3.2);
    p.roll += (0 - p.roll) * Math.min(1, dt * 4);
    p.x += Math.sin(p.heading) * p.speed * dt;
    p.z += Math.cos(p.heading) * p.speed * dt;
    p.y = terrainHeight(p.x, p.z) + PLANE.gearHeight;
    p.vy = 0;
    p.stalled = false;
    if (p.pitch > 0.16 && p.speed > PLANE.rotateSpeed + 3) {
      p.onGround = false;
      ev.liftedOff = true;
    }
    return ev;
  }

  // Airborne. Controls bite with airspeed; the stall robs pitch authority
  // and drops the nose.
  const authority = clamp(p.speed / 42, 0.25, 1);
  p.stalled = p.speed < PLANE.stallSpeed && p.pitch > 0.06;
  const pitchRate = (input.pitch || 0) * 0.85 * authority - (p.stalled ? 0.55 : 0);
  p.pitch = clamp(p.pitch + pitchRate * dt, -PLANE.maxPitch, PLANE.maxPitch);
  const targetRoll = (input.roll || 0) * PLANE.maxBank;
  p.roll += (targetRoll - p.roll) * Math.min(1, dt * 3.4);
  // Coordinated turn: bank swings the nose, faster when slow.
  p.heading = wrapAngle(p.heading + Math.tan(p.roll) * 9.81 / Math.max(p.speed, 18) * dt);

  // Energy: throttle adds, drag and climbing subtract, diving pays back.
  const thrustAccel = p.throttle * 13.5 * (1 - p.speed / (PLANE.maxSpeed * 1.35));
  const dragAccel = 0.00135 * p.speed * p.speed + Math.abs(p.roll) * 1.1;
  const gravityAccel = -Math.sin(p.pitch) * 9.81 * 0.82;
  p.speed = clamp(p.speed + (thrustAccel - dragAccel + gravityAccel) * dt, 6, 128);

  // Lift: full above stall speed, fading below it; ground effect cushions
  // the last metres so landings can be flared.
  const liftFactor = clamp((p.speed - 13) / (PLANE.stallSpeed - 8), 0, 1);
  const groundEffect = agl < 9 ? (9 - agl) / 9 * 0.55 : 0;
  const climb = Math.sin(p.pitch) * p.speed * (0.25 + 0.75 * liftFactor);
  const sink = (1 - liftFactor) * 7.5 - groundEffect * 2.4;
  p.vy = climb - sink;

  p.x += (Math.sin(p.heading) * Math.cos(p.pitch) * p.speed + wind.x) * dt;
  p.z += (Math.cos(p.heading) * Math.cos(p.pitch) * p.speed + wind.z) * dt;
  p.y += p.vy * dt;

  // Gentle push-back from the vale walls instead of an invisible crash.
  const dist = Math.hypot(p.x, p.z);
  if (dist > 3300) {
    const k = 3300 / dist;
    p.x *= k; p.z *= k;
  }
  p.y = Math.min(p.y, 1150);

  const newGroundY = terrainHeight(p.x, p.z) + PLANE.gearHeight;
  if (p.y <= newGroundY) {
    const sinkRate = -p.vy;
    const flat = Math.abs(p.roll) < 0.38 && p.pitch > -0.22 && p.pitch < 0.42;
    if (flat && sinkRate < 6.5 && p.speed < 58) {
      p.y = newGroundY;
      p.onGround = true;
      p.pitch = Math.max(0, p.pitch * 0.4);
      p.roll = 0;
      ev.touchedDown = {
        sink: sinkRate, speed: p.speed,
        onRunway: onRunway(p.x, p.z, 2),
        centre: Math.abs(p.x),
      };
    } else {
      p.y = newGroundY;
      ev.crashed = true;
    }
  }
  return ev;
}

export const knots = (ms) => ms * 1.94384;
export const feet = (m) => m * 3.28084;
export const headingDeg = (rad) => ((rad * 180 / Math.PI) % 360 + 360) % 360;
