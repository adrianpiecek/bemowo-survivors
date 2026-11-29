import { config } from '../config.js';

// Walkers around water (Fort Bema's moat, systems/map.js walls). A walker with a clear line to Bartek walks straight at
// him; one with water in the way follows a flow field instead: a grid of config.pathing.cell px around Bartek where
// every cell knows its steps to him (breadth first from his cell, 8 ways, never into water nor across a corner of it),
// made again every everyMs. Water counts clearance px wider, so a walker keeps off the edge and fits a bridge.
// Without water near Bartek there is no field, so other maps pay nothing.
export function createPathing(scene) {
  const c = config.pathing, cell = c.cell, half = Math.ceil(c.radius / cell), size = half * 2 + 1, n = size * size;
  const dist = new Int32Array(n), blocked = new Uint8Array(n), queue = new Int32Array(n);
  const to = { x: 0, y: 0 }; // steer's answer, reused
  let rects = [], ox = 0, oy = 0, ms = Infinity; // ox, oy: the grid's top left cell
  const steps = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const free = (gx, gy) => gx >= 0 && gy >= 0 && gx < size && gy < size && !blocked[gy * size + gx];
  // A diagonal step needs both cells beside it free, or it would cut the corner of the water.
  const canStep = (gx, gy, dx, dy) => free(gx + dx, gy + dy) && (!dx || !dy || (free(gx + dx, gy) && free(gx, gy + dy)));

  function rebuild() {
    const p = scene.player;
    ox = Math.floor(p.x / cell) - half;
    oy = Math.floor(p.y / cell) - half;
    const x0 = ox * cell, y0 = oy * cell, x1 = x0 + size * cell, y1 = y0 + size * cell, k = c.clearance;
    rects = [];
    for (const z of scene.map.walls.getChildren()) {
      const b = z.body;
      if (!b.enable) continue;
      const r = [b.x - k, b.y - k, b.x + b.width + k, b.y + b.height + k];
      if (r[2] > x0 && r[0] < x1 && r[3] > y0 && r[1] < y1) rects.push(r);
    }
    if (!rects.length) return;
    blocked.fill(0);
    dist.fill(-1);
    for (const [ax, ay, bx, by] of rects) {
      const gx0 = Math.max(0, Math.floor(ax / cell) - ox), gx1 = Math.min(size - 1, Math.ceil(bx / cell) - 1 - ox);
      const gy0 = Math.max(0, Math.floor(ay / cell) - oy), gy1 = Math.min(size - 1, Math.ceil(by / cell) - 1 - oy);
      for (let gy = gy0; gy <= gy1; gy++) blocked.fill(1, gy * size + gx0, gy * size + gx1 + 1);
    }
    // Breadth first from Bartek's cell (his own cell counts even at the water's edge).
    let head = 0, tail = 0;
    const start = half * size + half;
    dist[start] = 0;
    queue[tail++] = start;
    while (head < tail) {
      const i = queue[head++], gx = i % size, gy = (i - gx) / size;
      for (const [dx, dy] of steps) {
        const j = (gy + dy) * size + gx + dx;
        if (!canStep(gx, gy, dx, dy) || dist[j] >= 0) continue;
        dist[j] = dist[i] + 1;
        queue[tail++] = j;
      }
    }
  }

  // The part [t0, t1] of a segment's 0..1 inside a slab lo..hi along one axis (from a, moving d), cut from [t0, t1].
  const slab = (a, d, lo, hi, t0, t1, out) => {
    if (d === 0) return a >= lo && a <= hi;
    const u = (lo - a) / d, v = (hi - a) / d;
    out[0] = Math.max(t0, Math.min(u, v));
    out[1] = Math.min(t1, Math.max(u, v));
    return out[0] <= out[1];
  };
  const span = [0, 1];
  // Does the segment from (ax, ay) to (bx, by) touch water (with its clearance)?
  function blockedLine(ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    for (const [x0, y0, x1, y1] of rects) {
      span[0] = 0;
      span[1] = 1;
      if (slab(ax, dx, x0, x1, span[0], span[1], span) && slab(ay, dy, y0, y1, span[0], span[1], span)) return true;
    }
    return false;
  }

  return {
    update(delta) {
      ms += delta;
      if (ms < c.everyMs) return;
      ms = 0;
      rebuild();
    },
    // Where the walker z should head to reach Bartek: null for straight at him, else the middle of the next cell.
    steer(z) {
      const p = scene.player;
      if (!rects.length || !blockedLine(z.x, z.y, p.x, p.y)) return null;
      const gx = Math.floor(z.x / cell) - ox, gy = Math.floor(z.y / cell) - oy;
      if (gx < 0 || gy < 0 || gx >= size || gy >= size) return null; // beyond the field: on its way in
      const here = dist[gy * size + gx], wx = p.x - z.x, wy = p.y - z.y;
      let best = here >= 0 ? here : Infinity, bestDot = -Infinity, found = false;
      for (const [dx, dy] of steps) {
        if (!canStep(gx, gy, dx, dy)) continue;
        const d = dist[(gy + dy) * size + gx + dx];
        if (d < 0) continue;
        const dot = (dx * wx + dy * wy) / Math.hypot(dx, dy); // of the cells as close, the one most toward Bartek
        if (d < best || (found && d === best && dot > bestDot)) {
          best = d;
          bestDot = dot;
          found = true;
          to.x = (ox + gx + dx + 0.5) * cell;
          to.y = (oy + gy + dy + 0.5) * cell;
        }
      }
      return found ? to : null;
    },
  };
}
