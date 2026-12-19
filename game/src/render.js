// Renderer for Solmere Skies: a hand-rolled perspective projector over an
// analytic terrain mesh. Golden-hour light, fog, a winding river, patchwork
// farms, a lit town, pine forests, snow ridges, glowing ring gates, a
// detailed chase-view aeroplane and a full instrument cockpit — all drawn
// with canvas paths, no images, no libraries.

import { clamp, lerp, smoothstep, hash2, wrapAngle } from './rng.js';
import { terrainHeight, riverDistance, lakeFactor, isWater, onRunway, WORLD } from './world.js';
import { knots, feet, headingDeg, PLANE } from './physics.js';

const FOG = [228, 222, 206];
const SUN_DIR = (() => { // low in the west-northwest, late afternoon
  const az = -1.95, el = 0.34;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
})();

const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const shade = (c, k) => [clamp(c[0] * k, 0, 255), clamp(c[1] * k, 0, 255), clamp(c[2] * k, 0, 255)];

const FIELD_PALETTE = [
  [126, 168, 74], [98, 150, 66], [196, 172, 92], [214, 188, 110],
  [140, 176, 84], [110, 132, 58], [168, 124, 78], [86, 138, 78],
];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cellCache = new Map(); // "level:ix,iz" -> {h, color}
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.canvas.style.width = this.w + 'px';
    this.canvas.style.height = this.h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ---- camera -------------------------------------------------------------
  setCamera(cam) {
    const { x, y, z, heading, pitch, roll } = cam;
    const f = [Math.sin(heading) * Math.cos(pitch), Math.sin(pitch), Math.cos(heading) * Math.cos(pitch)];
    const r0 = [Math.cos(heading), 0, -Math.sin(heading)];
    const u0 = [f[1] * r0[2] - f[2] * r0[1], f[2] * r0[0] - f[0] * r0[2], f[0] * r0[1] - f[1] * r0[0]];
    const cr = Math.cos(roll), sr = Math.sin(roll);
    this.cam = { x, y, z, heading, pitch, roll };
    this.fwd = f;
    this.right = [r0[0] * cr - u0[0] * sr, r0[1] * cr - u0[1] * sr, r0[2] * cr - u0[2] * sr];
    this.up = [u0[0] * cr + r0[0] * sr, u0[1] * cr + r0[1] * sr, u0[2] * cr + r0[2] * sr];
    this.focal = (this.h / 2) / Math.tan(0.54); // ~62 degree vertical fov
    this.cx = this.w / 2; this.cy = this.h / 2;
  }

  /** Project a world point. Returns {x, y, z(depth), s(px per metre)} or null behind. */
  project(x, y, z) {
    const dx = x - this.cam.x, dy = y - this.cam.y, dz = z - this.cam.z;
    const cz = dx * this.fwd[0] + dy * this.fwd[1] + dz * this.fwd[2];
    if (cz < 1.2) return null;
    const cx = dx * this.right[0] + dy * this.right[1] + dz * this.right[2];
    const cy = dx * this.up[0] + dy * this.up[1] + dz * this.up[2];
    return { x: this.cx + (cx / cz) * this.focal, y: this.cy - (cy / cz) * this.focal, z: cz, s: this.focal / cz };
  }

  // ---- terrain colour ------------------------------------------------------
  cellBase(level, ix, iz, step) {
    const key = level + ':' + ix + ',' + iz;
    let cell = this.cellCache.get(key);
    if (cell) return cell;
    const x = ix * step + step / 2, z = iz * step + step / 2;
    const h = terrainHeight(x, z);
    const hx = terrainHeight(x + step, z) - terrainHeight(x - step, z);
    const hz = terrainHeight(x, z + step) - terrainHeight(x, z - step);
    const slope = Math.hypot(hx, hz) / (2 * step);
    let color;
    if (isWater(x, z) || h < -1.2) {
      const depth = clamp(-h / 5, 0, 1);
      color = mix([96, 168, 196], [34, 96, 142], depth);
      // Sun glitter lane on the water.
      const glint = hash2(ix * 3, iz * 3, 77);
      if (glint > 0.86) color = mix(color, [255, 226, 170], (glint - 0.86) * 3.2);
    } else if (h > 300) {
      color = mix([118, 122, 112], [248, 250, 252], smoothstep(430, 580, h));
      if (slope > 0.85) color = mix(color, [112, 104, 104], 0.55);
    } else if (h > 150) {
      color = mix([80, 110, 66], [108, 118, 96], smoothstep(150, 360, h));
      if (slope > 0.7) color = mix(color, [116, 104, 94], 0.6);
    } else if (h > 42) {
      color = mix([92, 140, 72], [76, 116, 66], clamp((h - 42) / 110, 0, 1));
      if (slope > 0.55) color = mix(color, [128, 116, 96], 0.5);
    } else {
      // Valley floor: patchwork farms with hedgerows, meadow between.
      const fx = Math.floor(x / 190), fz = Math.floor(z / 190);
      const farm = hash2(fx, fz, 41);
      const nearTown = Math.hypot(x - WORLD.town.x, z - WORLD.town.z) < 330;
      if (farm < 0.78 && !nearTown && !onRunway(x, z, 70)) {
        color = FIELD_PALETTE[Math.floor(hash2(fx, fz, 42) * FIELD_PALETTE.length) % FIELD_PALETTE.length].slice();
        const ex = Math.abs(((x / 190) % 1 + 1) % 1 - 0.5), ez = Math.abs(((z / 190) % 1 + 1) % 1 - 0.5);
        if (Math.max(ex, ez) > 0.465) color = shade(color, 0.62); // hedgerow
        if (hash2(fx, fz, 43) > 0.72) { // ploughed stripes
          const stripe = Math.sin((x + z) * 0.55) > 0 ? 1.05 : 0.93;
          color = shade(color, stripe);
        }
      } else {
        color = mix([104, 158, 78], [128, 172, 88], hash2(ix, iz, 9));
      }
      if (riverDistance(x, z) < 58 || (lakeFactor(x, z) < 1.35 && h < 3)) color = mix(color, [216, 196, 150], 0.55); // sandy shore
    }
    // Lambert-ish sun shading from the height gradient.
    const nx = -hx / (2 * step), nz = -hz / (2 * step);
    const inv = 1 / Math.hypot(nx, 1, nz);
    const dot = (nx * SUN_DIR[0] + SUN_DIR[1] + nz * SUN_DIR[2]) * inv;
    color = shade(color, 0.78 + clamp(dot, 0, 1) * 0.42);
    // Warm bounce on sun-facing slopes.
    if (dot > 0.55) color = mix(color, [255, 214, 150], (dot - 0.55) * 0.22);
    cell = { h, color };
    if (this.cellCache.size > 60000) this.cellCache.clear();
    this.cellCache.set(key, cell);
    return cell;
  }

  drawTerrain() {
    const ctx = this.ctx;
    const levels = [
      { step: 195, extent: 4600, level: 2 },
      { step: 50, extent: 1280, level: 1 },
    ];
    for (const { step, extent, level } of levels) {
      const cx = Math.round(this.cam.x / step), cz = Math.round(this.cam.z / step);
      const n = Math.ceil(extent / step);
      const quads = [];
      const pts = new Map();
      const pt = (ix, iz) => {
        const key = ix + ',' + iz;
        let p = pts.get(key);
        if (p === undefined) {
          p = this.project(ix * step, terrainHeight(ix * step, iz * step), iz * step);
          pts.set(key, p);
        }
        return p;
      };
      for (let iz = cz - n; iz < cz + n; iz++) {
        for (let ix = cx - n; ix < cx + n; ix++) {
          const wx = ix * step + step / 2, wz = iz * step + step / 2;
          const dx = wx - this.cam.x, dz = wz - this.cam.z;
          const dist2 = dx * dx + dz * dz;
          if (dist2 > extent * extent) continue;
          // Skip cells behind the camera plane.
          const depth = dx * this.fwd[0] + dz * this.fwd[2];
          if (depth < -step * 1.6) continue;
          if (level === 2 && dist2 < 1150 * 1150) continue; // near level covers it
          quads.push({ ix, iz, dist2 });
        }
      }
      quads.sort((a, b) => b.dist2 - a.dist2);
      for (const q of quads) {
        const p1 = pt(q.ix, q.iz), p2 = pt(q.ix + 1, q.iz), p3 = pt(q.ix + 1, q.iz + 1), p4 = pt(q.ix, q.iz + 1);
        if (!p1 || !p2 || !p3 || !p4) continue;
        const cell = this.cellBase(level, q.ix, q.iz, step);
        const dist = Math.sqrt(q.dist2);
        const fogT = smoothstep(900, 4300, dist) * 0.88;
        const col = fogT > 0.01 ? mix(cell.color, FOG, fogT) : cell.color;
        ctx.fillStyle = css(col);
        // Expand a hair around the centroid instead of stroking: same seam-free
        // join for roughly half the raster cost.
        const mx = (p1.x + p3.x) / 2, my = (p1.y + p3.y) / 2, k = 1.025;
        ctx.beginPath();
        ctx.moveTo(mx + (p1.x - mx) * k, my + (p1.y - my) * k);
        ctx.lineTo(mx + (p2.x - mx) * k, my + (p2.y - my) * k);
        ctx.lineTo(mx + (p3.x - mx) * k, my + (p3.y - my) * k);
        ctx.lineTo(mx + (p4.x - mx) * k, my + (p4.y - my) * k);
        ctx.closePath(); ctx.fill();
      }
    }
  }

  // ---- sky ------------------------------------------------------------------
  drawSky(time) {
    const ctx = this.ctx, { w, h } = this;
    const horizon = this.project(
      this.cam.x + Math.sin(this.cam.heading) * 9000, this.cam.y,
      this.cam.z + Math.cos(this.cam.heading) * 9000);
    const hy = horizon ? horizon.y : this.cy;
    const grad = ctx.createLinearGradient(0, hy - h * 0.85, 0, hy + h * 0.22);
    grad.addColorStop(0, '#2b5aa6');
    grad.addColorStop(0.42, '#6ea8dc');
    grad.addColorStop(0.72, '#bcd9ee');
    grad.addColorStop(0.92, '#f7cf9a');
    grad.addColorStop(1, '#f9e2b8');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Sun disc + glow.
    const sun = this.project(this.cam.x + SUN_DIR[0] * 8000, this.cam.y + SUN_DIR[1] * 8000, this.cam.z + SUN_DIR[2] * 8000);
    if (sun) {
      const glow = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, h * 0.42);
      glow.addColorStop(0, 'rgba(255,236,190,0.85)');
      glow.addColorStop(0.18, 'rgba(255,214,150,0.38)');
      glow.addColorStop(1, 'rgba(255,214,150,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fff6da';
      ctx.beginPath(); ctx.arc(sun.x, sun.y, h * 0.028, 0, Math.PI * 2); ctx.fill();
    }

    // Distant ridge silhouettes, two parallax layers, tilted with the bank.
    ctx.save();
    ctx.translate(this.cx, hy);
    ctx.rotate(-this.cam.roll * 0.92);
    for (const [amp, base, col] of [[h * 0.16, 6, 'rgba(96,118,166,0.55)'], [h * 0.1, 2, 'rgba(74,98,140,0.7)']]) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(-w, base);
      for (let sx = -w; sx <= w; sx += 26) {
        const a = this.cam.heading + sx / this.focal;
        const n = Math.sin(a * 7.3 + amp) * 0.5 + Math.sin(a * 13.7 + 2) * 0.32 + Math.sin(a * 29.1) * 0.18;
        ctx.lineTo(sx, base - amp * (0.45 + Math.abs(n) * 0.75));
      }
      ctx.lineTo(w, base + h * 0.3); ctx.lineTo(-w, base + h * 0.3);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    return hy;
  }

  drawClouds(clouds, time) {
    const ctx = this.ctx;
    const list = [];
    for (const c of clouds) {
      const x = c.x + Math.sin(time * 0.01 + c.tone * 9) * 60;
      const p = this.project(x, c.y, c.z);
      if (!p || p.z > 5200) continue;
      list.push({ c, p });
    }
    list.sort((a, b) => b.p.z - a.p.z);
    for (const { c, p } of list) {
      const wpx = c.s * p.s;
      if (wpx < 6) continue;
      const alpha = clamp(1.15 - p.z / 4200, 0.25, 0.92);
      for (let i = 0; i < c.puffs; i++) {
        const t = i / Math.max(1, c.puffs - 1) - 0.5;
        const px = p.x + t * wpx * 1.5;
        const py = p.y + Math.sin(i * 2.4 + c.tone * 7) * wpx * 0.09;
        const r = wpx * (0.34 - Math.abs(t) * 0.22);
        ctx.save();
        ctx.translate(px, py);
        ctx.scale(1.5, 0.6);
        const g = ctx.createRadialGradient(0, -r * 0.3, r * 0.08, 0, 0, r);
        g.addColorStop(0, `rgba(255,250,240,${alpha})`);
        g.addColorStop(0.62, `rgba(246,232,216,${alpha * 0.78})`);
        g.addColorStop(1, 'rgba(240,224,204,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      // Warm underlighting.
      ctx.fillStyle = `rgba(255,196,140,${alpha * 0.16})`;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + wpx * 0.13, wpx * 0.95, wpx * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  poly(points, fill, stroke = null, lineWidth = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
  }

  groundQuad(x1, z1, x2, z2, y, fill) {
    const pts = [[x1, z1], [x2, z1], [x2, z2], [x1, z2]].map(([x, z]) => this.project(x, y, z));
    if (pts.some((p) => !p)) return;
    this.poly(pts, fill);
  }

  drawAirfield(time) {
    const r = WORLD.runway;
    // Apron and taxiway.
    this.groundQuad(-130, -110, -r.halfWidth, 130, 0.25, '#8d9299');
    this.groundQuad(-130, -14, -r.halfWidth, 14, 0.3, '#7e848c');
    // Runway slab with pale shoulders.
    this.groundQuad(r.x - r.halfWidth - 4, r.zMin - 6, r.x + r.halfWidth + 4, r.zMax + 6, 0.32, '#c9c2b2');
    this.groundQuad(r.x - r.halfWidth, r.zMin, r.x + r.halfWidth, r.zMax, 0.45, '#3c4148');
    // Threshold piano keys both ends.
    for (const zEnd of [r.zMin, r.zMax]) {
      const dir = zEnd === r.zMin ? 1 : -1;
      for (let i = -3; i <= 3; i++) {
        if (i === 0) continue;
        this.groundQuad(i * 4.4 - 1.3, zEnd + dir * 8, i * 4.4 + 1.3, zEnd + dir * 34, 0.55, '#f4f1e6');
      }
    }
    // Centreline dashes and edge lines.
    for (let z = r.zMin + 46; z < r.zMax - 40; z += 52) {
      this.groundQuad(-0.8, z, 0.8, z + 26, 0.55, '#f7f3e2');
    }
    this.groundQuad(-r.halfWidth + 0.7, r.zMin, -r.halfWidth + 1.7, r.zMax, 0.55, '#e8e2cf');
    this.groundQuad(r.halfWidth - 1.7, r.zMin, r.halfWidth - 0.7, r.zMax, 0.55, '#e8e2cf');
    // Touchdown zone marks.
    for (const z of [r.zMin + 120, r.zMin + 170, r.zMax - 140, r.zMax - 190]) {
      this.groundQuad(-8.5, z, -4.5, z + 22, 0.55, '#f4f1e6');
      this.groundQuad(4.5, z, 8.5, z + 22, 0.55, '#f4f1e6');
    }
    // Edge lights, glowing amber; green threshold, red far end.
    const ctx = this.ctx;
    for (let z = r.zMin; z <= r.zMax; z += 58) {
      for (const sx of [-1, 1]) {
        const p = this.project(sx * (r.halfWidth + 2.5), 1, z);
        if (!p || p.z > 2600) continue;
        const rad = clamp(p.s * 1.5, 1.1, 5);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad * 3.2);
        g.addColorStop(0, 'rgba(255,214,130,0.95)');
        g.addColorStop(1, 'rgba(255,190,90,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, rad * 3.2, 0, Math.PI * 2); ctx.fill();
      }
    }
    // PAPI lights beside the south threshold: two white, two red on glide.
    for (let i = 0; i < 4; i++) {
      const p = this.project(-r.halfWidth - 9 - i * 4, 1.2, r.zMin + 150);
      if (!p) continue;
      ctx.fillStyle = i < 2 ? '#fff6e0' : '#ff5040';
      ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.s * 1.3, 1.2, 4.5), 0, Math.PI * 2); ctx.fill();
    }
    // Windsock by the terminal, swinging with the breeze.
    const base = this.project(-70, 0, -150), top = this.project(-70, 11, -150);
    if (base && top) {
      ctx.strokeStyle = '#e8e4da'; ctx.lineWidth = Math.max(1, top.s * 0.5);
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y); ctx.stroke();
      const sway = Math.sin(time * 1.7) * 0.14;
      const tip = this.project(-70 + Math.cos(sway) * 9, 10.2 + Math.sin(time * 2.3) * 0.5, -150 + Math.sin(sway) * 9);
      if (tip) {
        ctx.strokeStyle = '#f2762e'; ctx.lineWidth = Math.max(1.6, top.s * 1.5); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
      }
    }
    // Road from the airfield into town.
    const road = [[-60, -40], [-240, 30], [-420, 150], [WORLD.town.x + 60, WORLD.town.z - 40], [WORLD.town.x - 260, WORLD.town.z + 90]];
    ctx.lineCap = 'round';
    for (const [width, col] of [[9, '#9a9484'], [7, '#6d6a63']]) {
      ctx.strokeStyle = col;
      ctx.beginPath();
      let started = false;
      for (const [x, z] of road) {
        const p = this.project(x, terrainHeight(x, z) + 0.5, z);
        if (!p) { started = false; continue; }
        ctx.lineWidth = clamp(p.s * width, 1, 26);
        if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
        ctx.stroke(); ctx.beginPath(); ctx.moveTo(p.x, p.y);
      }
    }
  }

  drawRings(course, time) {
    const ctx = this.ctx;
    const order = course.rings.map((ring, i) => ({ ring, i }))
      .sort((a, b) => Math.hypot(b.ring.x - this.cam.x, b.ring.z - this.cam.z) - Math.hypot(a.ring.x - this.cam.x, a.ring.z - this.cam.z));
    for (const { ring, i } of order) {
      const active = i === course.next;
      const upcoming = i === course.next + 1;
      const right = [Math.cos(ring.heading), 0, -Math.sin(ring.heading)];
      const pts = [];
      let behind = false;
      for (let k = 0; k < 40; k++) {
        const a = (k / 40) * Math.PI * 2;
        const x = ring.x + right[0] * Math.cos(a) * ring.r;
        const y = ring.y + Math.sin(a) * ring.r;
        const z = ring.z + right[2] * Math.cos(a) * ring.r;
        const p = this.project(x, y, z);
        if (!p) { behind = true; break; }
        pts.push(p);
      }
      if (behind || pts.length === 0) continue;
      const dist = Math.hypot(ring.x - this.cam.x, ring.y - this.cam.y, ring.z - this.cam.z);
      const pulse = active ? 0.75 + Math.sin(time * 4.2) * 0.25 : 1;
      let col, glow, width;
      if (ring.state === 'cleared') { col = 'rgba(110,230,160,0.5)'; glow = 'rgba(110,230,160,0.12)'; width = 3; }
      else if (ring.state === 'missed') { col = 'rgba(240,110,90,0.45)'; glow = 'rgba(240,110,90,0.1)'; width = 3; }
      else if (active) { col = `rgba(255,196,64,${0.95 * pulse})`; glow = 'rgba(255,180,60,0.3)'; width = 7; }
      else if (upcoming) { col = 'rgba(140,220,255,0.8)'; glow = 'rgba(140,220,255,0.16)'; width = 4.5; }
      else { col = 'rgba(190,225,255,0.4)'; glow = 'rgba(190,225,255,0.07)'; width = 3; }
      const scaleW = clamp(900 / Math.max(dist, 60), 0.35, 2.4);
      ctx.lineJoin = 'round';
      for (const [wMul, style] of [[3.4, glow], [1.7, col], [0.62, 'rgba(255,252,240,0.92)']]) {
        ctx.strokeStyle = style;
        ctx.lineWidth = Math.max(1, width * scaleW * wMul);
        ctx.beginPath();
        pts.forEach((p, k) => (k === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath(); ctx.stroke();
      }
      if (active) {
        // Translucent disc, light pillar to the ground, chevrons pointing in.
        ctx.fillStyle = 'rgba(255,205,90,0.09)';
        ctx.beginPath();
        pts.forEach((p, k) => (k === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath(); ctx.fill();
        const ground = this.project(ring.x, terrainHeight(ring.x, ring.z), ring.z);
        const centre = this.project(ring.x, ring.y, ring.z);
        if (ground && centre) {
          const g = ctx.createLinearGradient(centre.x, centre.y, ground.x, ground.y);
          g.addColorStop(0, 'rgba(255,205,90,0.4)'); g.addColorStop(1, 'rgba(255,205,90,0)');
          ctx.strokeStyle = g; ctx.lineWidth = clamp(centre.s * 2.2, 2, 12);
          ctx.beginPath(); ctx.moveTo(centre.x, centre.y); ctx.lineTo(ground.x, ground.y); ctx.stroke();
        }
        if (centre && dist < 2400) {
          ctx.fillStyle = 'rgba(30,34,48,0.72)';
          const label = `${Math.round(dist)} m`;
          ctx.font = '600 13px system-ui, sans-serif';
          const tw = ctx.measureText(label).width;
          const ly = centre.y - ring.r * centre.s - 16;
          ctx.beginPath(); ctx.roundRect(centre.x - tw / 2 - 8, ly - 12, tw + 16, 21, 10); ctx.fill();
          ctx.fillStyle = '#ffd977'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(label, centre.x, ly - 1);
        }
      }
    }
  }

  drawScatter(scatter, time) {
    const ctx = this.ctx;
    const items = [];
    for (const t of scatter.trees) {
      const d2 = (t.x - this.cam.x) ** 2 + (t.z - this.cam.z) ** 2;
      if (d2 < 1750 * 1750) items.push({ kind: 'tree', o: t, d2 });
    }
    for (const hse of scatter.houses) {
      const d2 = (hse.x - this.cam.x) ** 2 + (hse.z - this.cam.z) ** 2;
      if (d2 < 2800 * 2800) items.push({ kind: 'house', o: hse, d2 });
    }
    items.sort((a, b) => b.d2 - a.d2);
    let treesDrawn = 0;
    for (const item of items) {
      if (item.kind === 'tree') {
        if (treesDrawn > 850) continue;
        const t = item.o;
        const base = this.project(t.x, t.y, t.z);
        if (!base) continue;
        treesDrawn++;
        const fogT = smoothstep(800, 1750, Math.sqrt(item.d2)) * 0.7;
        const hPx = (t.pine ? 17 : 12) * t.s * base.s;
        if (hPx < 1.6) continue;
        const wPx = hPx * (t.pine ? 0.34 : 0.52);
        if (t.pine) {
          const greens = [[34, 82, 52], [42, 98, 58], [28, 72, 48]];
          const col = mix(greens[Math.floor(t.tone * 3) % 3], FOG, fogT);
          ctx.fillStyle = css(col);
          for (let layer = 0; layer < 3; layer++) {
            const ly = base.y - hPx * (0.22 + layer * 0.27);
            const lw = wPx * (1 - layer * 0.26);
            ctx.beginPath();
            ctx.moveTo(base.x - lw, ly); ctx.lineTo(base.x + lw, ly); ctx.lineTo(base.x, ly - hPx * 0.42);
            ctx.closePath(); ctx.fill();
          }
          ctx.fillStyle = css(mix([92, 64, 42], FOG, fogT));
          ctx.fillRect(base.x - Math.max(0.7, wPx * 0.09), base.y - hPx * 0.24, Math.max(1.4, wPx * 0.18), hPx * 0.24);
        } else {
          const col = mix(t.tone > 0.82 ? [196, 132, 58] : [70, 138, 66], FOG, fogT);
          ctx.fillStyle = css(shade(col, 0.82));
          ctx.beginPath(); ctx.ellipse(base.x, base.y - hPx * 0.62, wPx, hPx * 0.42, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = css(col);
          ctx.beginPath(); ctx.ellipse(base.x - wPx * 0.18, base.y - hPx * 0.78, wPx * 0.78, hPx * 0.36, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = css(mix([96, 70, 46], FOG, fogT));
          ctx.fillRect(base.x - Math.max(0.7, wPx * 0.08), base.y - hPx * 0.42, Math.max(1.4, wPx * 0.16), hPx * 0.42);
        }
      } else {
        this.drawHouse(item.o, Math.sqrt(item.d2), time);
      }
    }
  }

  drawHouse(hse, dist, time) {
    const ctx = this.ctx;
    const cos = Math.cos(hse.rot), sin = Math.sin(hse.rot);
    const corner = (lx, lz, ly) => this.project(
      hse.x + lx * cos - lz * sin, hse.y + ly, hse.z + lx * sin + lz * cos);
    const hw = hse.w / 2, hd = hse.d / 2;
    const base = [corner(-hw, -hd, 0), corner(hw, -hd, 0), corner(hw, hd, 0), corner(-hw, hd, 0)];
    const top = [corner(-hw, -hd, hse.h), corner(hw, -hd, hse.h), corner(hw, hd, hse.h), corner(-hw, hd, hse.h)];
    if (base.some((p) => !p) || top.some((p) => !p)) return;
    const fogT = smoothstep(900, 2800, dist) * 0.78;
    const walls = [[238, 228, 208], [226, 204, 178], [214, 186, 158], [198, 168, 146], [232, 216, 196]];
    const roofs = [[150, 66, 48], [128, 58, 44], [96, 84, 96], [70, 96, 110], [164, 92, 56]];
    const wall = mix(walls[Math.floor(hse.wall * walls.length) % walls.length], FOG, fogT);
    const roof = mix(roofs[Math.floor(hse.roof * roofs.length) % roofs.length], FOG, fogT);
    // Walls: draw the two faces turned toward the camera.
    const faces = [[0, 1], [1, 2], [2, 3], [3, 0]].map(([a, b]) => ({
      a, b, depth: (base[a].z + base[b].z) / 2,
    })).sort((p, q) => q.depth - p.depth).slice(0, 2);
    for (const { a, b } of faces) {
      this.poly([base[a], base[b], top[b], top[a]], css(shade(wall, a % 2 ? 0.86 : 1)));
    }
    // Pitched roof along the long axis (flat cap for the tower/terminal).
    if (hse.tower || hse.terminal || hse.hangar) {
      this.poly(top, css(roof));
      if (hse.tower) {
        const spireBase = corner(0, 0, hse.h), spireTip = corner(0, 0, hse.h + 17);
        if (spireBase && spireTip) {
          const wpx = Math.max(2, spireBase.s * 9);
          ctx.fillStyle = css(mix([64, 84, 104], FOG, fogT));
          ctx.beginPath();
          ctx.moveTo(spireBase.x - wpx, spireBase.y); ctx.lineTo(spireBase.x + wpx, spireBase.y);
          ctx.lineTo(spireTip.x, spireTip.y); ctx.closePath(); ctx.fill();
        }
      }
    } else {
      const ridgeY = hse.h + Math.min(hw, hd) * 0.72;
      const r1 = corner(-hw * 0.92, 0, ridgeY), r2 = corner(hw * 0.92, 0, ridgeY);
      if (r1 && r2) {
        this.poly([top[3], top[2], r2, r1], css(shade(roof, 1.05)));
        this.poly([top[1], top[0], r1, r2], css(shade(roof, 0.78)));
        this.poly([top[0], top[3], r1], css(shade(wall, 0.94)));
        this.poly([top[2], top[1], r2], css(shade(wall, 0.88)));
      }
    }
    // Lit windows when close enough to read.
    if (dist < 950 && !hse.hangar) {
      const centre = this.project(hse.x, hse.y + hse.h * 0.55, hse.z);
      if (centre) {
        const s = clamp(centre.s * 2.1, 1, 5);
        ctx.fillStyle = 'rgba(255,205,110,0.92)';
        const n = hse.terminal ? 7 : 3;
        for (let i = 0; i < n; i++) {
          const off = (i - (n - 1) / 2) * s * 2.6;
          if (hash2(Math.round(hse.x) + i, Math.round(hse.z), 5) > 0.35) {
            ctx.fillRect(centre.x + off - s / 2, centre.y - s / 2, s, s * 1.25);
          }
        }
      }
    }
  }

  drawShadow(plane) {
    const gy = terrainHeight(plane.x, plane.z);
    const agl = plane.y - gy;
    if (agl > 320) return;
    const p = this.project(plane.x + agl * 0.55, gy + 0.6, plane.z + agl * 0.28);
    if (!p) return;
    const ctx = this.ctx;
    const r = clamp(11 * p.s, 3, 90);
    ctx.fillStyle = `rgba(24,34,30,${clamp(0.42 - agl / 900, 0.05, 0.42)})`;
    ctx.beginPath(); ctx.ellipse(p.x, p.y, r * 1.5, r * 0.34, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(p.x, p.y, r * 0.4, r * 0.95, 0, 0, Math.PI * 2); ctx.fill();
  }

  /** The Kestrel seen from behind and above: cream fuselage, scarlet trim. */
  drawPlaneChase(plane, time) {
    const ctx = this.ctx;
    const scale = Math.min(this.w, this.h * 1.7) / 1340;
    const bob = Math.sin(time * 2.1) * 3 * scale;
    ctx.save();
    ctx.translate(this.cx, this.cy + this.h * 0.155 + bob);
    ctx.rotate(plane.roll * 0.52);
    ctx.scale(scale, scale);
    const S = (pts, fill) => {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    };
    // Propeller blur disc at the nose (far end, top of frame).
    const propR = 96;
    const pg = ctx.createRadialGradient(0, -196, 8, 0, -196, propR);
    pg.addColorStop(0, 'rgba(40,42,52,0.06)');
    pg.addColorStop(0.82, 'rgba(40,42,52,0.16)');
    pg.addColorStop(0.97, 'rgba(30,32,42,0.34)');
    pg.addColorStop(1, 'rgba(30,32,42,0)');
    ctx.fillStyle = pg;
    ctx.beginPath(); ctx.ellipse(0, -196, propR, propR * 0.94, 0, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 3; i++) {
      const a = plane.propPhase + (i * Math.PI * 2) / 3;
      ctx.strokeStyle = 'rgba(34,36,46,0.4)'; ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, -196);
      ctx.lineTo(Math.cos(a) * propR * 0.94, -196 + Math.sin(a) * propR * 0.88); ctx.stroke();
    }
    // Main wing (behind fuselage root), scarlet tips and cream panels.
    for (const side of [-1, 1]) {
      const g = ctx.createLinearGradient(0, 0, side * 330, 0);
      g.addColorStop(0, '#f3ead8'); g.addColorStop(0.72, '#e9dcc2'); g.addColorStop(1, '#c8402e');
      S([[side * 26, -62], [side * 330, -18], [side * 336, 14], [side * 30, 36]], g);
      S([[side * 238, -30], [side * 330, -18], [side * 336, 14], [side * 242, 8]], 'rgba(200,64,46,0.9)');
      // Aileron hinge line + registration stripe.
      ctx.strokeStyle = 'rgba(90,70,50,0.35)'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(side * 70, 24); ctx.lineTo(side * 328, 4); ctx.stroke();
      ctx.fillStyle = 'rgba(38,64,104,0.85)';
      ctx.fillRect(side > 0 ? 118 : -194, -28, 76, 11);
    }
    // Fuselage: tapering from tail (near) to cowling (far).
    const fg = ctx.createLinearGradient(-46, 0, 46, 0);
    fg.addColorStop(0, '#c9b995');
    fg.addColorStop(0.32, '#f6efdd'); fg.addColorStop(0.55, '#fffaf0');
    fg.addColorStop(0.8, '#e6d7ba'); fg.addColorStop(1, '#bfae8c');
    ctx.beginPath();
    ctx.moveTo(-17, -206);
    ctx.bezierCurveTo(-34, -150, -40, -70, -34, 30);
    ctx.bezierCurveTo(-30, 96, -20, 150, -9, 186);
    ctx.lineTo(9, 186);
    ctx.bezierCurveTo(20, 150, 30, 96, 34, 30);
    ctx.bezierCurveTo(40, -70, 34, -150, 17, -206);
    ctx.closePath(); ctx.fillStyle = fg; ctx.fill();
    // Scarlet cheatline sweeping to the tail.
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 15, -196);
      ctx.bezierCurveTo(side * 33, -120, side * 36, -20, side * 26, 84);
      ctx.bezierCurveTo(side * 21, 130, side * 15, 160, side * 9, 182);
      ctx.lineTo(side * 3, 182);
      ctx.bezierCurveTo(side * 14, 110, side * 22, 0, side * 20, -110);
      ctx.bezierCurveTo(side * 19, -152, side * 15, -180, side * 9, -196);
      ctx.closePath(); ctx.fillStyle = '#c8402e'; ctx.fill();
    }
    // Canopy glass with sky reflection.
    const cg = ctx.createLinearGradient(0, -150, 0, -52);
    cg.addColorStop(0, '#bfe0f2'); cg.addColorStop(0.45, '#5f93b8'); cg.addColorStop(1, '#2e4d68');
    ctx.beginPath(); ctx.ellipse(0, -102, 23, 52, 0, 0, Math.PI * 2); ctx.fillStyle = cg; ctx.fill();
    ctx.beginPath(); ctx.ellipse(-7, -122, 8, 26, -0.25, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fill();
    ctx.strokeStyle = 'rgba(60,44,30,0.55)'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.ellipse(0, -102, 23, 52, 0, 0, Math.PI * 2); ctx.stroke();
    // Cowling + spinner.
    ctx.beginPath(); ctx.ellipse(0, -200, 19, 15, 0, 0, Math.PI * 2); ctx.fillStyle = '#a93424'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, -204, 8, 7, 0, 0, Math.PI * 2); ctx.fillStyle = '#f2e7cf'; ctx.fill();
    // Tailplane and fin (nearest the camera).
    for (const side of [-1, 1]) {
      S([[side * 8, 138], [side * 128, 158], [side * 132, 186], [side * 10, 184]], '#e9dcc2');
      S([[side * 92, 152], [side * 128, 158], [side * 132, 186], [side * 96, 182]], '#c8402e');
    }
    S([[-6, 96], [0, 128], [6, 96], [7, 188], [-7, 188]], '#c8402e');
    ctx.fillStyle = '#fff6e2';
    ctx.font = '700 17px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.save(); ctx.translate(0, 152); ctx.fillText('S', 0, 6); ctx.restore();
    // Exhaust stubs + wheel spats peeking below the wing.
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#8a6a4a';
      ctx.beginPath(); ctx.ellipse(side * 30, -168, 6, 13, side * 0.4, 0, Math.PI * 2); ctx.fill();
      const wg = ctx.createLinearGradient(0, 18, 0, 74);
      wg.addColorStop(0, '#e9dcc2'); wg.addColorStop(1, '#a93424');
      ctx.beginPath(); ctx.ellipse(side * 84, 38, 11, 21, side * 0.1, 0, Math.PI * 2); ctx.fillStyle = wg; ctx.fill();
    }
    // Navigation lights: port red, starboard green, white tail strobe.
    const blink = (time % 1.4) < 0.09;
    const lights = [[-336, -2, '#ff3b30', 1], [336, -2, '#2ee66b', 1], [0, 190, '#ffffff', blink ? 1 : 0.25]];
    for (const [x, y, col, a] of lights) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, 26);
      g.addColorStop(0, col); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = a; ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, 26, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1; ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  drawCockpit(plane, time) {
    const ctx = this.ctx, { w, h } = this;
    // Nose and propeller ahead of the windscreen.
    const noseY = h * 0.745;
    const propR = h * 0.34;
    const pg = ctx.createRadialGradient(w / 2, noseY - h * 0.05, 10, w / 2, noseY - h * 0.05, propR);
    pg.addColorStop(0, 'rgba(40,42,52,0.05)');
    pg.addColorStop(0.9, 'rgba(40,42,52,0.15)');
    pg.addColorStop(1, 'rgba(40,42,52,0)');
    ctx.fillStyle = pg;
    ctx.beginPath(); ctx.ellipse(w / 2, noseY - h * 0.05, propR, propR * 0.96, 0, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 3; i++) {
      const a = plane.propPhase + (i * Math.PI * 2) / 3;
      ctx.strokeStyle = 'rgba(34,36,46,0.34)'; ctx.lineWidth = Math.max(3, h * 0.008); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(w / 2, noseY - h * 0.05);
      ctx.lineTo(w / 2 + Math.cos(a) * propR * 0.95, noseY - h * 0.05 + Math.sin(a) * propR * 0.92); ctx.stroke();
    }
    const ng = ctx.createLinearGradient(0, noseY - h * 0.16, 0, h);
    ng.addColorStop(0, '#d84a34'); ng.addColorStop(0.5, '#b23a28'); ng.addColorStop(1, '#7e281a');
    ctx.beginPath();
    ctx.moveTo(w / 2 - w * 0.085, h);
    ctx.bezierCurveTo(w / 2 - w * 0.075, noseY - h * 0.1, w / 2 - w * 0.03, noseY - h * 0.15, w / 2, noseY - h * 0.155);
    ctx.bezierCurveTo(w / 2 + w * 0.03, noseY - h * 0.15, w / 2 + w * 0.075, noseY - h * 0.1, w / 2 + w * 0.085, h);
    ctx.closePath(); ctx.fillStyle = ng; ctx.fill();
    ctx.fillStyle = 'rgba(255,240,210,0.85)';
    ctx.beginPath(); ctx.ellipse(w / 2, noseY - h * 0.15, w * 0.012, h * 0.016, 0, 0, Math.PI * 2); ctx.fill();

    // Windscreen pillars and coaming.
    ctx.fillStyle = '#232733';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(w / 2 + side * w * 0.5, 0);
      ctx.lineTo(w / 2 + side * w * 0.455, 0);
      ctx.lineTo(w / 2 + side * w * 0.345, h * 0.72);
      ctx.lineTo(w / 2 + side * w * 0.385, h * 0.72);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillRect(0, 0, w, h * 0.035);

    // Instrument panel.
    const panelY = h * 0.7;
    const panelGrad = ctx.createLinearGradient(0, panelY, 0, h);
    panelGrad.addColorStop(0, '#31384a'); panelGrad.addColorStop(0.12, '#262c3c'); panelGrad.addColorStop(1, '#171b26');
    ctx.beginPath();
    ctx.moveTo(0, h); ctx.lineTo(0, panelY + h * 0.05);
    ctx.quadraticCurveTo(w / 2, panelY - h * 0.055, w, panelY + h * 0.05);
    ctx.lineTo(w, h); ctx.closePath(); ctx.fillStyle = panelGrad; ctx.fill();
    ctx.strokeStyle = 'rgba(255,214,150,0.35)'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, panelY + h * 0.05);
    ctx.quadraticCurveTo(w / 2, panelY - h * 0.055, w, panelY + h * 0.05);
    ctx.stroke();

    const gauge = (gx, gy, r, label, drawFace) => {
      const g = ctx.createRadialGradient(gx - r * 0.3, gy - r * 0.35, r * 0.2, gx, gy, r);
      g.addColorStop(0, '#2c3448'); g.addColorStop(1, '#11141e');
      ctx.beginPath(); ctx.arc(gx, gy, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = '#c8b490'; ctx.lineWidth = Math.max(2, r * 0.055); ctx.stroke();
      ctx.save();
      ctx.beginPath(); ctx.arc(gx, gy, r * 0.92, 0, Math.PI * 2); ctx.clip();
      drawFace(gx, gy, r * 0.92);
      ctx.restore();
      ctx.fillStyle = 'rgba(255,238,200,0.9)';
      ctx.font = `600 ${Math.max(9, r * 0.24)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, gx, gy + r * 0.76);
      // Glass glint.
      ctx.beginPath(); ctx.ellipse(gx - r * 0.34, gy - r * 0.42, r * 0.42, r * 0.2, -0.6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(200,230,255,0.13)'; ctx.fill();
    };
    const needle = (gx, gy, r, angle, col = '#ffd977') => {
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(2, r * 0.07); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(gx, gy);
      ctx.lineTo(gx + Math.sin(angle) * r * 0.78, gy - Math.cos(angle) * r * 0.78); ctx.stroke();
      ctx.fillStyle = '#e8e2cf';
      ctx.beginPath(); ctx.arc(gx, gy, r * 0.1, 0, Math.PI * 2); ctx.fill();
    };
    const ticks = (gx, gy, r, n, from, to, labels) => {
      ctx.fillStyle = 'rgba(240,236,220,0.92)';
      ctx.font = `600 ${Math.max(8, r * 0.26)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i <= n; i++) {
        const a = from + (to - from) * (i / n);
        const x1 = gx + Math.sin(a) * r * 0.82, y1 = gy - Math.cos(a) * r * 0.82;
        const x2 = gx + Math.sin(a) * r * 0.96, y2 = gy - Math.cos(a) * r * 0.96;
        ctx.strokeStyle = 'rgba(240,236,220,0.85)'; ctx.lineWidth = Math.max(1.4, r * 0.035);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        if (labels && labels[i] !== undefined) {
          ctx.fillText(String(labels[i]), gx + Math.sin(a) * r * 0.62, gy - Math.cos(a) * r * 0.62);
        }
      }
    };

    const gy = h * 0.855, gr = Math.min(h * 0.105, w * 0.062);
    const spacing = gr * 2.42;
    const cx0 = w / 2;
    // Airspeed (knots).
    gauge(cx0 - spacing * 2, gy, gr, 'KNOTS', (gx, gy2, r) => {
      ticks(gx, gy2, r, 8, -2.35, 2.35, [0, 20, 40, 60, 80, 100, 120, 140, 160]);
      ctx.strokeStyle = 'rgba(90,220,130,0.8)'; ctx.lineWidth = r * 0.09;
      ctx.beginPath(); ctx.arc(gx, gy2, r * 0.88, -Math.PI / 2 - 1.15, -Math.PI / 2 + 1.5); ctx.stroke();
      needle(gx, gy2, r, -2.35 + clamp(knots(plane.speed) / 160, 0, 1) * 4.7);
    });
    // Artificial horizon.
    gauge(cx0 - spacing, gy, gr, 'HORIZON', (gx, gy2, r) => {
      ctx.save(); ctx.translate(gx, gy2); ctx.rotate(-plane.roll);
      const pitchPx = plane.pitch * r * 1.5;
      ctx.fillStyle = '#4a90c8'; ctx.fillRect(-r * 1.4, -r * 1.4 + pitchPx, r * 2.8, r * 1.4);
      ctx.fillStyle = '#8a6a44'; ctx.fillRect(-r * 1.4, pitchPx, r * 2.8, r * 1.4);
      ctx.strokeStyle = '#fff6e2'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(-r * 1.4, pitchPx); ctx.lineTo(r * 1.4, pitchPx); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#ffd977'; ctx.lineWidth = Math.max(2.4, r * 0.07); ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(gx - r * 0.55, gy2); ctx.lineTo(gx - r * 0.18, gy2); ctx.lineTo(gx - r * 0.18, gy2 + r * 0.14);
      ctx.moveTo(gx + r * 0.55, gy2); ctx.lineTo(gx + r * 0.18, gy2); ctx.lineTo(gx + r * 0.18, gy2 + r * 0.14);
      ctx.stroke();
      ctx.fillStyle = '#ffd977';
      ctx.beginPath(); ctx.arc(gx, gy2, r * 0.07, 0, Math.PI * 2); ctx.fill();
    });
    // Altimeter (feet, hundreds needle + thousands drum).
    gauge(cx0, gy, gr, 'FEET', (gx, gy2, r) => {
      ticks(gx, gy2, r, 9, 0, Math.PI * 2 * 0.9, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      const altFt = feet(Math.max(0, plane.y));
      needle(gx, gy2, r, (altFt % 1000) / 1000 * Math.PI * 2);
      ctx.fillStyle = '#ffd977';
      ctx.font = `700 ${r * 0.34}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(String(Math.floor(altFt)).padStart(4, '0'), gx, gy2 + r * 0.34);
    });
    // Heading gyro.
    gauge(cx0 + spacing, gy, gr, 'HEADING', (gx, gy2, r) => {
      const hdg = headingDeg(plane.heading);
      ctx.fillStyle = 'rgba(240,236,220,0.95)';
      ctx.font = `700 ${r * 0.3}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const cards = ['N', '3', '6', 'E', '12', '15', 'S', '21', '24', 'W', '30', '33'];
      cards.forEach((label, i) => {
        const a = (i * 30 - hdg) * Math.PI / 180;
        ctx.fillText(label, gx + Math.sin(a) * r * 0.63, gy2 - Math.cos(a) * r * 0.63);
      });
      ctx.fillStyle = '#ffd977';
      ctx.beginPath();
      ctx.moveTo(gx, gy2 - r * 0.94); ctx.lineTo(gx - r * 0.11, gy2 - r * 0.74); ctx.lineTo(gx + r * 0.11, gy2 - r * 0.74);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,217,119,0.9)'; ctx.lineWidth = Math.max(2, r * 0.06);
      ctx.beginPath();
      ctx.moveTo(gx - r * 0.4, gy2 + r * 0.18); ctx.lineTo(gx, gy2 - r * 0.3); ctx.lineTo(gx + r * 0.4, gy2 + r * 0.18);
      ctx.stroke();
    });
    // Vertical speed.
    gauge(cx0 + spacing * 2, gy, gr, 'CLIMB', (gx, gy2, r) => {
      ticks(gx, gy2, r, 8, -2.35, 2.35, [-20, '', -10, '', 0, '', 10, '', 20]);
      needle(gx, gy2, r, clamp(plane.vy / 10, -1, 1) * 2.35);
    });
    // Throttle quadrant + RPM arc at the sides.
    for (const side of [-1, 1]) {
      const qx = cx0 + side * spacing * 3.15;
      if (qx < gr || qx > w - gr) continue;
      gauge(qx, gy, gr * 0.82, side < 0 ? 'THROTTLE' : 'RPM', (gx, gy2, r) => {
        ticks(gx, gy2, r, 4, -2.2, 2.2, null);
        const v = side < 0 ? plane.throttle : 0.12 + plane.throttle * 0.85;
        needle(gx, gy2, r, -2.2 + clamp(v, 0, 1) * 4.4, side < 0 ? '#ff9a5c' : '#ffd977');
      });
    }
    // Panel placard.
    ctx.fillStyle = 'rgba(255,238,200,0.75)';
    ctx.font = `600 ${Math.max(10, h * 0.016)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('KESTREL · SOLMERE SKIES', w / 2, h * 0.985);
  }

  panel(x, y, w, h, radius = 12) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(16,22,36,0.62)';
    ctx.strokeStyle = 'rgba(255,220,160,0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); ctx.fill(); ctx.stroke();
  }

  drawHUD(state) {
    const ctx = this.ctx, { w, h } = this;
    const { plane, course, elapsed, view, message, wind } = state;
    const altFt = Math.round(feet(Math.max(0, plane.y - PLANE.gearHeight)));
    const spdKt = Math.round(knots(plane.speed));
    const hdg = Math.round(headingDeg(plane.heading)) % 360;

    // Compass ribbon, top centre.
    const ribbonW = Math.min(460, w * 0.42), ribbonX = (w - ribbonW) / 2;
    this.panel(ribbonX, 14, ribbonW, 44, 12);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let raw = Math.floor((hdg - 70) / 5) * 5; raw <= hdg + 70; raw += 5) {
      const deg = ((raw % 360) + 360) % 360;
      const d = raw - hdg;
      const x = w / 2 + d * (ribbonW / 130);
      if (x < ribbonX + 16 || x > ribbonX + ribbonW - 16) continue;
      if (deg % 30 === 0) {
        const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[deg] || String(deg / 10).padStart(2, '0');
        ctx.fillStyle = deg === 0 ? '#ffd977' : 'rgba(245,242,230,0.95)';
        ctx.font = `700 ${deg % 90 === 0 ? 17 : 13}px system-ui, sans-serif`;
        ctx.fillText(label, x, 33);
        ctx.fillRect(x - 1, 46, 2, 7);
      } else if (deg % 10 === 0) {
        ctx.fillStyle = 'rgba(245,242,230,0.55)';
        ctx.fillRect(x - 0.75, 42, 1.5, 8);
      }
    }
    ctx.fillStyle = '#ffd977';
    ctx.beginPath();
    ctx.moveTo(w / 2, 58); ctx.lineTo(w / 2 - 7, 46); ctx.lineTo(w / 2 + 7, 46);
    ctx.closePath(); ctx.fill();

    // Flight data, top right: altitude / speed / heading always on show.
    const fdW = 196, fdX = w - fdW - 16;
    this.panel(fdX, 14, fdW, 118, 14);
    const rows = [
      ['ALT', `${altFt.toLocaleString('en-US')} ft`, '#9fd8ff'],
      ['SPD', `${spdKt} kt`, plane.stalled ? '#ff7a66' : '#ffe2a0'],
      ['HDG', `${String(hdg).padStart(3, '0')}°`, '#b8f0c8'],
    ];
    rows.forEach(([label, value, col], i) => {
      const y = 14 + 26 + i * 36;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(220,228,244,0.75)';
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.fillText(label, fdX + 16, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = col;
      ctx.font = '700 23px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(value, fdX + fdW - 16, y);
    });

    // Score block, top left.
    this.panel(16, 14, 218, 118, 14);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(220,228,244,0.78)';
    ctx.font = '700 11.5px system-ui, sans-serif';
    ctx.fillText(course.name.toUpperCase(), 32, 34);
    ctx.fillStyle = '#ffd977';
    ctx.font = '800 30px ui-monospace, monospace';
    ctx.fillText(course.score.toLocaleString('en-US'), 32, 66);
    ctx.fillStyle = 'rgba(245,242,230,0.92)';
    ctx.font = '600 14.5px system-ui, sans-serif';
    const ringText = course.next < course.rings.length
      ? `Ring ${course.next + 1} of ${course.rings.length}`
      : 'Land on runway 36';
    ctx.fillText(ringText, 32, 96);
    const mm = Math.floor(elapsed / 60), ss = Math.floor(elapsed % 60);
    ctx.textAlign = 'right';
    ctx.fillStyle = elapsed > course.par ? '#ffb08a' : 'rgba(245,242,230,0.92)';
    ctx.font = '700 16px ui-monospace, monospace';
    ctx.fillText(`${mm}:${String(ss).padStart(2, '0')}`, 218, 96);
    // Ring pips.
    course.rings.forEach((ring, i) => {
      const x = 34 + i * 15, y = 118;
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2);
      if (ring.state === 'cleared') { ctx.fillStyle = '#69e39a'; ctx.fill(); }
      else if (ring.state === 'missed') { ctx.fillStyle = '#f0715f'; ctx.fill(); }
      else if (i === course.next) { ctx.strokeStyle = '#ffd977'; ctx.lineWidth = 2.4; ctx.stroke(); }
      else { ctx.strokeStyle = 'rgba(200,220,245,0.5)'; ctx.lineWidth = 1.6; ctx.stroke(); }
    });

    // Throttle + wind, bottom left (above the cockpit panel in cockpit view).
    const baseY = view === 'cockpit' ? h * 0.665 : h - 24;
    this.panel(16, baseY - 64, 210, 64, 12);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(220,228,244,0.8)';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText('THROTTLE', 30, baseY - 48);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath(); ctx.roundRect(30, baseY - 38, 182, 11, 5); ctx.fill();
    const tg = ctx.createLinearGradient(30, 0, 212, 0);
    tg.addColorStop(0, '#ffb35c'); tg.addColorStop(1, '#ff7a4d');
    ctx.fillStyle = tg;
    ctx.beginPath(); ctx.roundRect(30, baseY - 38, Math.max(10, 182 * plane.throttle), 11, 5); ctx.fill();
    ctx.fillStyle = 'rgba(245,242,230,0.92)';
    ctx.font = '600 13px system-ui, sans-serif';
    const windKt = Math.round(knots(Math.hypot(wind.x, wind.z)));
    ctx.fillText(`Wind W ${windKt} kt${Math.abs(wind.gust) > 0.72 ? ' · gusting' : ''}`, 30, baseY - 14);

    // Objective arrow + distance, bottom right.
    const target = course.rings[course.next];
    this.panel(w - 226, baseY - 64, 210, 64, 12);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(220,228,244,0.8)';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText(target ? 'NEXT RING' : 'RUNWAY 36', w - 212, baseY - 48);
    const tx = target ? target.x : 0, ty = target ? target.y : 0, tz = target ? target.z : 0;
    const dist = Math.hypot(tx - plane.x, ty - plane.y, tz - plane.z);
    const bearing = Math.atan2(tx - plane.x, tz - plane.z);
    const rel = wrapAngle(bearing - plane.heading);
    ctx.save();
    ctx.translate(w - 196, baseY - 20);
    ctx.rotate(rel);
    ctx.fillStyle = '#ffd977';
    ctx.beginPath();
    ctx.moveTo(0, -13); ctx.lineTo(8, 8); ctx.lineTo(0, 3); ctx.lineTo(-8, 8);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#ffe9b8';
    ctx.font = '700 19px ui-monospace, monospace';
    ctx.fillText(dist >= 1000 ? `${(dist / 1000).toFixed(2)} km` : `${Math.round(dist)} m`, w - 172, baseY - 20);

    // Flight-path marker at screen centre.
    ctx.strokeStyle = 'rgba(255,240,200,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 9, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(w / 2 - 22, h / 2); ctx.lineTo(w / 2 - 12, h / 2);
    ctx.moveTo(w / 2 + 12, h / 2); ctx.lineTo(w / 2 + 22, h / 2);
    ctx.moveTo(w / 2, h / 2 - 18); ctx.lineTo(w / 2, h / 2 - 12);
    ctx.stroke();

    // Off-screen target indicator: chevron clamped to the screen edge.
    if (target) {
      const p = this.project(target.x, target.y, target.z);
      const off = !p || p.x < 40 || p.x > w - 40 || p.y < 80 || p.y > h - 40;
      if (off) {
        const ang = Math.atan2(Math.sin(rel), Math.cos(rel));
        const ex = clamp(w / 2 + Math.sin(ang) * w * 0.42, 46, w - 46);
        const ey = clamp(h / 2 - Math.cos(ang) * h * 0.34, 86, h - 90);
        ctx.save(); ctx.translate(ex, ey); ctx.rotate(ang);
        ctx.fillStyle = 'rgba(255,201,77,0.95)';
        ctx.beginPath();
        ctx.moveTo(0, -16); ctx.lineTo(11, 10); ctx.lineTo(0, 4); ctx.lineTo(-11, 10);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }

    // Stall warning + transient message.
    if (plane.stalled && Math.floor(state.time * 3) % 2 === 0) {
      ctx.fillStyle = 'rgba(180,30,24,0.88)';
      ctx.beginPath(); ctx.roundRect(w / 2 - 92, h * 0.2, 184, 42, 10); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '800 21px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('⚠ STALL', w / 2, h * 0.2 + 22);
    }
    if (message && message.until > state.time) {
      const a = clamp((message.until - state.time) / 0.5, 0, 1);
      ctx.globalAlpha = a;
      ctx.font = '800 34px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(14,18,30,0.55)';
      const tw = ctx.measureText(message.text).width;
      ctx.beginPath(); ctx.roundRect(w / 2 - tw / 2 - 22, h * 0.27 - 28, tw + 44, 56, 16); ctx.fill();
      ctx.fillStyle = message.color || '#ffe9b8';
      ctx.fillText(message.text, w / 2, h * 0.27);
      ctx.globalAlpha = 1;
    }
    // View hint, bottom centre.
    ctx.fillStyle = 'rgba(245,242,230,0.66)';
    ctx.font = '600 12.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    if (view !== 'cockpit') ctx.fillText('C cockpit · H help · P pause', w / 2, h - 16);
  }

  drawParticles(particles) {
    const ctx = this.ctx;
    for (const pt of particles) {
      const p = this.project(pt.x, pt.y, pt.z);
      if (!p) continue;
      const r = Math.min(26, pt.size * p.s * (1 + pt.age * 1.6));
      if (r < 0.6) continue;
      ctx.fillStyle = pt.color.replace('A', String(clamp(pt.alpha * (1 - pt.age / pt.life), 0, 1)));
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    }
  }

  drawSpeedLines(plane, time) {
    if (plane.speed < 58 || plane.onGround) return;
    const ctx = this.ctx, { w, h } = this;
    const strength = clamp((plane.speed - 58) / 55, 0, 1);
    ctx.strokeStyle = `rgba(255,250,238,${0.24 * strength})`;
    ctx.lineWidth = 2;
    for (let i = 0; i < 26; i++) {
      const a = hash2(i, 7, 3) * Math.PI * 2;
      const phase = (time * (1.6 + strength) + hash2(i, 11, 4)) % 1;
      const r0 = (0.34 + phase * 0.62) * Math.max(w, h) * 0.62;
      const r1 = r0 + 26 + strength * 70;
      const x0 = w / 2 + Math.cos(a) * r0, y0 = h / 2 + Math.sin(a) * r0 * 0.72;
      const x1 = w / 2 + Math.cos(a) * r1, y1 = h / 2 + Math.sin(a) * r1 * 0.72;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
  }

  vignette() {
    const ctx = this.ctx, { w, h } = this;
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.52, w / 2, h / 2, Math.max(w, h) * 0.78);
    g.addColorStop(0, 'rgba(20,16,28,0)');
    g.addColorStop(1, 'rgba(20,16,28,0.34)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Warm grade wash.
    ctx.fillStyle = 'rgba(255,190,110,0.05)';
    ctx.fillRect(0, 0, w, h);
  }

  /** Full frame. state: {plane, course, scatter, particles, view, time, elapsed, message, wind} */
  draw(state) {
    const { plane, view, time } = state;
    let cam;
    if (view === 'cockpit') {
      cam = {
        x: plane.x, y: plane.y + 2.4, z: plane.z,
        heading: plane.heading, pitch: plane.pitch * 0.92, roll: plane.roll * 0.94,
      };
    } else {
      const back = 30, up = 10.5;
      const bx = plane.x - Math.sin(plane.heading) * back;
      const bz = plane.z - Math.cos(plane.heading) * back;
      const by = Math.max(plane.y + up, terrainHeight(bx, bz) + 4.5);
      cam = { x: bx, y: by, z: bz, heading: plane.heading, pitch: plane.pitch * 0.55 - 0.055, roll: plane.roll * 0.62 };
    }
    this.setCamera(cam);
    this.drawSky(time);
    this.drawTerrain();
    this.drawAirfield(time);
    this.drawScatter(state.scatter, time);
    this.drawRings(state.course, time);
    this.drawClouds(state.scatter.clouds, time);
    this.drawParticles(state.particles);
    if (view !== 'cockpit') {
      this.drawShadow(plane);
      this.drawPlaneChase(plane, time);
    } else {
      this.drawCockpit(plane, time);
    }
    this.drawSpeedLines(plane, time);
    this.vignette();
    if (!state.hideHud) this.drawHUD(state);
  }
}
