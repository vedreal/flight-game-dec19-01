// The vale of Solmere: an analytic, seeded landscape.
//
// Coordinates are metres. x runs east, z runs north, y is altitude above the
// valley floor. The airfield sits at the origin with its runway pointing
// north (heading 360). A river bends down the eastern side of the valley, a
// lake pools in the south-east, patchwork farms fill the flat floor, the town
// of Solmere clusters west of the field, and snow-capped ridges wall the vale
// on every side. Height is a pure function of (x, z), so physics, rendering
// and the self-test all agree on where the ground is.

import { hash2, mulberry32, clamp, lerp, smoothstep } from './rng.js';

export const WORLD = {
  seed: 1,
  runway: { x: 0, zMin: -460, zMax: 460, halfWidth: 17, elevation: 0 },
  lake: { x: 980, z: -1250, rx: 430, rz: 300 },
  town: { x: -560, z: 240 },
  bounds: 3400, // soft wall: the ridges push you back long before this
};

// Smooth value noise, two octaves are plenty at valley scale.
function noise(x, z, scale, seed) {
  const gx = x / scale, gz = z / scale;
  const ix = Math.floor(gx), iz = Math.floor(gz);
  const fx = gx - ix, fz = gz - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sz);
}

export function fbm(x, z, seed = WORLD.seed) {
  return noise(x, z, 900, seed) * 0.55 + noise(x, z, 380, seed + 7) * 0.3 + noise(x, z, 150, seed + 13) * 0.15;
}

// The river's centre line: a lazy S-curve down the east side of the valley.
export function riverCenterX(z) {
  return 620 + Math.sin(z / 780) * 260 + Math.sin(z / 310 + 1.7) * 90;
}
export function riverDistance(x, z) {
  return Math.abs(x - riverCenterX(z));
}
export function lakeFactor(x, z) {
  const dx = (x - WORLD.lake.x) / WORLD.lake.rx;
  const dz = (z - WORLD.lake.z) / WORLD.lake.rz;
  return dx * dx + dz * dz; // < 1 is open water
}

export function terrainHeight(x, z) {
  const dist = Math.hypot(x, z * 0.82);
  // Valley floor: gentle undulation, flattened near the airfield and town.
  let h = fbm(x, z) * 26 - 6;
  const flat = smoothstep(240, 900, Math.hypot(x, z));
  h *= 0.12 + 0.88 * flat;
  // Ridges rise with distance from the valley axis, taller to the north.
  const ridge = smoothstep(1280, 3050, dist);
  const peaks = 0.55 + fbm(x * 0.7 + 4000, z * 0.7, WORLD.seed + 31) * 1.15;
  h += ridge * ridge * 560 * peaks;
  h += smoothstep(1500, 3200, -z) * 0; // (kept symmetric; north wall comes from dist)
  // River channel and lake basin carve below the water line.
  const rd = riverDistance(x, z);
  h = lerp(-4.5, h, smoothstep(26, 95, rd));
  const lf = lakeFactor(x, z);
  if (lf < 1.6) h = lerp(-5, h, smoothstep(0.72, 1.55, lf));
  // The runway strip is graded perfectly flat.
  const r = WORLD.runway;
  if (Math.abs(x - r.x) < 90 && z > r.zMin - 130 && z < r.zMax + 130) {
    const k = smoothstep(90, 34, Math.abs(x - r.x)) * smoothstep(130, 30, Math.max(r.zMin - z, z - r.zMax, 0));
    h = lerp(h, r.elevation, clamp(k, 0, 1));
  }
  return h;
}

export function isWater(x, z) {
  return riverDistance(x, z) < 34 || lakeFactor(x, z) < 0.92;
}

export function onRunway(x, z, margin = 0) {
  const r = WORLD.runway;
  return Math.abs(x - r.x) <= r.halfWidth + margin && z >= r.zMin - margin && z <= r.zMax + margin;
}

// ---- Scatter: trees, houses, clouds (built once, seeded) -------------------

function scatter(seed, count, place) {
  const rand = mulberry32(seed);
  const out = [];
  let guard = count * 30;
  while (out.length < count && guard-- > 0) {
    const item = place(rand);
    if (item) out.push(item);
  }
  return out;
}

export function buildScatter(seed = WORLD.seed) {
  const trees = scatter(seed * 101 + 5, 1500, (rand) => {
    const x = (rand() * 2 - 1) * 2600;
    const z = (rand() * 2 - 1) * 2600;
    const h = terrainHeight(x, z);
    if (h < 2 || h > 330 || isWater(x, z) || onRunway(x, z, 60)) return null;
    if (Math.hypot(x - WORLD.town.x, z - WORLD.town.z) < 230) return null;
    // Pines favour the foothills; the valley floor keeps hedgerow oaks.
    const density = h > 60 ? 0.95 : 0.34;
    if (rand() > density) return null;
    return { x, z, y: h, s: 0.75 + rand() * 0.9, pine: h > 55 || rand() < 0.4, tone: rand() };
  });

  const houses = scatter(seed * 733 + 9, 150, (rand) => {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 300;
    const x = WORLD.town.x + Math.cos(a) * r * 1.25;
    const z = WORLD.town.z + Math.sin(a) * r * 0.8;
    if (onRunway(x, z, 80) || isWater(x, z)) return null;
    return {
      x, z, y: terrainHeight(x, z),
      w: 13 + rand() * 12, d: 11 + rand() * 10, h: 7 + rand() * 9,
      rot: Math.round(rand() * 3) * (Math.PI / 2) + (rand() - 0.5) * 0.24,
      wall: rand(), roof: rand(),
    };
  });
  // A church tower and the little terminal by the apron: landmarks.
  houses.push({ x: WORLD.town.x + 40, z: WORLD.town.z + 30, y: terrainHeight(WORLD.town.x + 40, WORLD.town.z + 30), w: 16, d: 16, h: 46, rot: 0.2, wall: 0.92, roof: 0.05, tower: true });
  houses.push({ x: -95, z: -60, y: 0, w: 64, d: 26, h: 13, rot: 0, wall: 0.55, roof: 0.8, terminal: true });
  houses.push({ x: -105, z: 90, y: 0, w: 40, d: 30, h: 15, rot: 0, wall: 0.3, roof: 0.45, hangar: true });

  const clouds = scatter(seed * 389 + 3, 46, (rand) => ({
    x: (rand() * 2 - 1) * 3200,
    z: (rand() * 2 - 1) * 3200,
    y: 430 + rand() * 260,
    s: 90 + rand() * 190,
    puffs: 4 + Math.floor(rand() * 4),
    tone: rand(),
  }));

  return { trees, houses, clouds };
}
