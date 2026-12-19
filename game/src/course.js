// Ring courses over the vale and the scoring that goes with them.
// A ring is a glowing gate: fly through its disc to score, dead-centre for
// the most points. Three courses share the same sky at rising difficulty,
// and every flight ends the way it began — back on the runway, graded.

import { clamp } from './rng.js';

export const COURSES = [
  {
    id: 'vale', name: 'Vale Circuit', par: 150, wind: 0.55,
    blurb: 'A gentle lap of the valley: river, lake and home over the town.',
    rings: [
      [0, 95, 760], [520, 130, 1250], [980, 110, 620], [760, 95, -260],
      [1020, 120, -1080], [420, 105, -1560], [-260, 130, -1250], [-720, 110, -420],
      [-640, 100, 520], [-260, 90, 980],
    ],
  },
  {
    id: 'ridge', name: 'Ridge Runner', par: 175, wind: 1,
    blurb: 'Climb to the snow line, thread the high gates, dive for home.',
    rings: [
      [0, 130, 900], [-700, 260, 1500], [-1450, 380, 900], [-1650, 330, -150],
      [-1100, 240, -1150], [-250, 300, -1750], [750, 350, -1500], [1500, 300, -650],
      [1550, 220, 450], [800, 150, 1150],
    ],
  },
  {
    id: 'dusk', name: 'Solmere Grand Tour', par: 210, wind: 1.45,
    blurb: 'Every landmark in one long golden circuit. Gusts included.',
    rings: [
      [0, 85, 680], [620, 105, 1080], [1180, 150, 350], [860, 80, -620],
      [1080, 95, -1300], [250, 160, -1780], [-650, 210, -1450], [-1280, 260, -700],
      [-1420, 200, 350], [-850, 130, 1250], [-300, 95, 1420], [180, 80, 900],
    ],
  },
];

export const RING_RADIUS = 34;

export function makeCourse(index) {
  const def = COURSES[clamp(index, 0, COURSES.length - 1)];
  return {
    ...def,
    rings: def.rings.map(([x, y, z], i) => {
      const next = def.rings[(i + 1) % def.rings.length];
      return { x, y, z, r: RING_RADIUS, heading: Math.atan2(next[0] - x, next[2] - z), state: 'waiting' };
    }),
    next: 0, score: 0, hits: 0, perfects: 0, startedAt: null, finishedAt: null,
  };
}

/**
 * Check the plane against the active ring. prev/cur are positions before and
 * after this frame's move; crossing the ring plane inside the disc scores,
 * crossing outside it (or sailing well past) counts as a miss.
 * Returns { kind: 'hit'|'perfect'|'miss', points } or null.
 */
export function checkRing(course, prev, cur) {
  const ring = course.rings[course.next];
  if (!ring) return null;
  const nx = Math.sin(ring.heading), nz = Math.cos(ring.heading);
  const dPrev = (prev.x - ring.x) * nx + (prev.z - ring.z) * nz;
  const dCur = (cur.x - ring.x) * nx + (cur.z - ring.z) * nz;
  const crossed = (dPrev < 0 && dCur >= 0) || (dPrev > 0 && dCur <= 0);
  const distNow = Math.hypot(cur.x - ring.x, cur.y - ring.y, cur.z - ring.z);
  if (!crossed) {
    // Flew around it and far beyond: call it missed so the course flows on.
    if (distNow > 620 && dCur > 260) return settle(course, ring, 'miss', 0);
    return null;
  }
  const t = dPrev / (dPrev - dCur || 1);
  const ix = prev.x + (cur.x - prev.x) * t;
  const iy = prev.y + (cur.y - prev.y) * t;
  const iz = prev.z + (cur.z - prev.z) * t;
  const off = Math.hypot(ix - ring.x, iy - ring.y, iz - ring.z);
  if (off > ring.r) return settle(course, ring, 'miss', 0);
  const accuracy = 1 - off / ring.r;
  const points = Math.round(400 + accuracy * 600);
  return settle(course, ring, accuracy > 0.78 ? 'perfect' : 'hit', points);
}

function settle(course, ring, kind, points) {
  ring.state = kind === 'miss' ? 'missed' : 'cleared';
  course.next += 1;
  course.score += points;
  if (kind !== 'miss') course.hits += 1;
  if (kind === 'perfect') course.perfects += 1;
  return { kind, points, done: course.next >= course.rings.length };
}

export function timeBonus(course, elapsedSec) {
  if (elapsedSec <= course.par) return Math.round((course.par - elapsedSec) * 12) + 600;
  return Math.max(0, 600 - Math.round((elapsedSec - course.par) * 6));
}

/** Grade a touchdown: runway, gentleness, centreline and speed all count. */
export function gradeLanding(td) {
  if (!td) return { grade: '—', points: 0, note: 'No landing recorded' };
  if (!td.onRunway) return { grade: 'Off-field', points: 120, note: 'Down safely, but not on the runway' };
  let points = 1000;
  points -= clamp((td.sink - 0.6) * 130, 0, 520);
  points -= clamp((td.centre - 2) * 26, 0, 300);
  points -= clamp((td.speed - 34) * 14, 0, 260);
  points = Math.max(150, Math.round(points));
  const grade = points >= 880 ? 'S — greaser' : points >= 720 ? 'A — smooth' : points >= 540 ? 'B — firm' : points >= 360 ? 'C — bumpy' : 'D — arrival';
  const note = td.sink < 1 ? 'Barely a whisper of touchdown' : td.sink < 2.4 ? 'A tidy arrival' : 'The undercarriage felt that one';
  return { grade, points, note };
}

export function rankFor(total, course) {
  const max = course.rings.length * 1000 + 1600;
  const frac = total / max;
  if (frac > 0.82) return 'Sky Captain of Solmere';
  if (frac > 0.64) return 'Vale Ace';
  if (frac > 0.46) return 'Ring Runner';
  if (frac > 0.28) return 'Sunday Pilot';
  return 'Student Pilot';
}
