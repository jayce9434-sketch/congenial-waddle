// Vorm - the Big Grassland: terrain, props, and the collision world (pure JS, no GPU).
(function (V) {
  'use strict';
  const M = V.m;

  // ---------- value noise
  function makeNoise(seed) {
    const r = M.rng(seed), P = new Uint8Array(512), G = new Float32Array(256);
    for (let i = 0; i < 256; i++) { P[i] = i; G[i] = r(); }
    for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = P[i]; P[i] = P[j]; P[j] = t; }
    for (let i = 0; i < 256; i++) P[i + 256] = P[i];
    const h = (x, y) => G[P[(P[x & 255] + y) & 511]];
    return (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
  }
  V.makeNoise = makeNoise;

  // ---------- geometry builder
  class Builder {
    constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
    get vc() { return this.p.length / 3; }
    vert(p, n, u, v, col) { this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.u.push(u, v); this.c.push(col[0], col[1], col[2]); return this.vc - 1; }
    tri(a, b, c) { this.i.push(a, b, c); }
    done() {
      return { pos: new Float32Array(this.p), nrm: new Float32Array(this.n), uv: new Float32Array(this.u), col: new Float32Array(this.c),
        idx: this.vc > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), count: this.i.length };
    }
  }
  V.Builder = Builder;

  // icosphere (subdivided once) used for foliage blobs and rocks
  const ICO = (() => {
    const t = (1 + Math.sqrt(5)) / 2;
    let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((a) => M.norm(a));
    let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const mid = new Map();
    const m = (a, b) => { const k = a < b ? a + '_' + b : b + '_' + a; if (!mid.has(k)) { v.push(M.norm(M.lerp(v[a], v[b], 0.5))); mid.set(k, v.length - 1); } return mid.get(k); };
    const f2 = [];
    for (const [a, b, c] of f) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); f2.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
    return { v, f: f2 };
  })();

  function addBlob(B, center, radius, squash, rnd, col, uvScale, jitter) {
    const base = B.vc;
    const pts = ICO.v.map((d) => {
      const k = 1 + (rnd() - 0.5) * jitter;
      return [center[0] + d[0] * radius * k, center[1] + d[1] * radius * k * squash, center[2] + d[2] * radius * k];
    });
    // flat-ish shading: per-face verts keep the low-poly look
    for (const [a, b, c] of ICO.f) {
      const pa = pts[a], pb = pts[b], pc = pts[c];
      const n = M.norm(M.cross(M.sub(pb, pa), M.sub(pc, pa)));
      const shade = (p) => { const k = 0.72 + 0.28 * M.clamp((p[1] - center[1]) / (radius * squash) * 0.5 + 0.5, 0, 1); return [col[0] * k, col[1] * k, col[2] * k]; };
      // stretched planar UVs (Kord-style smear)
      const uvp = (p) => [(p[0] + p[2] * 0.3) * uvScale, p[1] * uvScale * 0.35];
      const A = uvp(pa), Bv = uvp(pb), C = uvp(pc);
      const ia = B.vert(pa, n, A[0], A[1], shade(pa)), ib = B.vert(pb, n, Bv[0], Bv[1], shade(pb)), ic = B.vert(pc, n, C[0], C[1], shade(pc));
      B.tri(ia, ib, ic);
    }
    return base;
  }

  function addCylinder(B, a, b, r0, r1, sides, col, uvU, uvV) {
    const axis = M.sub(b, a), L = M.len(axis), d = M.norm(axis);
    let ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const x = M.norm(M.cross(ref, d)), y = M.cross(d, x);
    const ring = [];
    for (let s = 0; s <= sides; s++) {
      const ang = (s / sides) * Math.PI * 2, cs = Math.cos(ang), sn = Math.sin(ang);
      const n = [x[0] * cs + y[0] * sn, x[1] * cs + y[1] * sn, x[2] * cs + y[2] * sn];
      const pa = M.addScaled(a, n, r0), pb = M.addScaled(b, n, r1);
      const u = (s / sides) * uvU;
      ring.push([B.vert(pa, n, u, 0, [col[0] * 0.7, col[1] * 0.7, col[2] * 0.7]), B.vert(pb, n, u, L * uvV, col)]);
    }
    for (let s = 0; s < sides; s++) { const [a0, b0] = ring[s], [a1, b1] = ring[s + 1]; B.tri(a0, a1, b1); B.tri(a0, b1, b0); }
    // caps
    const ca = B.vert(a, M.scale(d, -1), 0.5, 0.5, col), cb = B.vert(b, d, 0.5, 0.5, col);
    for (let s = 0; s < sides; s++) { B.tri(ca, ring[s + 1][0], ring[s][0]); B.tri(cb, ring[s][1], ring[s + 1][1]); }
  }

  function addBox(B, center, half, q, col, uvs) {
    const faces = [[[1, 0, 0], [0, 1, 0]], [[-1, 0, 0], [0, 1, 0]], [[0, 1, 0], [0, 0, -1]], [[0, -1, 0], [0, 0, 1]], [[0, 0, 1], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]]];
    for (const [n, up] of faces) {
      const rt = M.cross(up, n); // rt x up = n, so corners below wind counter-clockwise
      const nn = M.qrot(q, n);
      const corner = (sx, sy) => {
        const lp = [0, 0, 0];
        for (let k = 0; k < 3; k++) lp[k] = (n[k] + rt[k] * sx + up[k] * sy) * half[k];
        return M.add(center, M.qrot(q, lp));
      };
      const i0 = B.vert(corner(-1, -1), nn, 0, 0, col), i1 = B.vert(corner(1, -1), nn, uvs, 0, col);
      const i2 = B.vert(corner(1, 1), nn, uvs, uvs * 0.5, col), i3 = B.vert(corner(-1, 1), nn, 0, uvs * 0.5, col);
      B.tri(i0, i1, i2); B.tri(i0, i2, i3);
    }
  }

  // ---------- the map
  function buildWorld(seed = 1987) {
    const rnd = M.rng(seed);
    const noise = makeNoise(seed + 7), noise2 = makeNoise(seed + 13);
    const SIZE = 640, N = 160, CELL = SIZE / N, HALF = SIZE / 2;
    const WALL = 186; // invisible boundary radius
    const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];

    function rawHeight(x, z) {
      const r = Math.hypot(x, z);
      let h = 1.7 * Math.sin(x * 0.019 + ph[0]) * Math.cos(z * 0.016 + ph[1])
        + 0.9 * Math.sin(x * 0.043 + z * 0.031 + ph[2])
        + 0.45 * Math.sin(-x * 0.087 + z * 0.069 + ph[3])
        + 2.2 * (noise(x * 0.012, z * 0.012) - 0.5)
        + 0.6 * (noise(x * 0.05, z * 0.05) - 0.5);
      h *= 0.35 + 0.65 * M.smooth(8, 45, r); // gentle and flat-ish around spawn
      h += 9 * M.smooth(150, 235, r) + 4 * M.smooth(235, 300, r) * noise2(x * 0.02, z * 0.02); // hills rise toward the edge
      return h;
    }
    const H = new Float32Array((N + 1) * (N + 1));
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) H[j * (N + 1) + i] = rawHeight(-HALF + i * CELL, -HALF + j * CELL);
    const h0 = rawHeight(0, 0);
    for (let k = 0; k < H.length; k++) H[k] -= h0; // spawn ground at y = 0

    // exact triangle height (matches the rendered mesh)
    function heightAt(x, z) {
      let fx = (x + HALF) / CELL, fz = (z + HALF) / CELL;
      fx = M.clamp(fx, 0, N - 1e-4); fz = M.clamp(fz, 0, N - 1e-4);
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const a = H[j * (N + 1) + i], b = H[j * (N + 1) + i + 1], c = H[(j + 1) * (N + 1) + i + 1], d = H[(j + 1) * (N + 1) + i];
      return u >= v ? a + u * (b - a) + v * (c - b) : a + v * (d - a) + u * (c - d);
    }
    function normalAt(x, z, o = [0, 1, 0]) {
      let fx = (x + HALF) / CELL, fz = (z + HALF) / CELL;
      fx = M.clamp(fx, 0, N - 1e-4); fz = M.clamp(fz, 0, N - 1e-4);
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const a = H[j * (N + 1) + i], b = H[j * (N + 1) + i + 1], c = H[(j + 1) * (N + 1) + i + 1], d = H[(j + 1) * (N + 1) + i];
      let dx, dz;
      if (u >= v) { dx = (b - a) / CELL; dz = (c - b) / CELL; } else { dz = (d - a) / CELL; dx = (c - d) / CELL; }
      return M.norm(M.set(o, -dx, 1, -dz), o);
    }

    // ----- terrain mesh: stretched UVs and patchy vertex colour
    const T = new Builder();
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const x = -HALF + i * CELL, z = -HALF + j * CELL, y = H[j * (N + 1) + i];
      const n = normalAt(x + 0.01, z + 0.02);
      const pat = noise(x * 0.035 + 40, z * 0.035) * 0.6 + noise(x * 0.11, z * 0.11 + 9) * 0.4;
      const dry = M.smooth(0.55, 0.8, pat);
      const col = [0.8 + 0.3 * dry, 0.92 + 0.1 * dry, 0.78 - 0.12 * dry].map((c) => c * (0.8 + 0.3 * pat));
      T.vert([x, y, z], n, x / 7.5, z / 26, col); // smeared along Z like a stretched Unity terrain
    }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 2, d = a + N + 1;
      T.tri(a, c, b); T.tri(a, d, c);
    }

    // ----- colliders (capsules: a, b, r). Spheres are capsules with a == b.
    const caps = [];
    const addCap = (a, b, r, kind) => caps.push({ a, b, r, kind });

    const Bark = new Builder(), Leaf = new Builder(), Rock = new Builder(), Wood = new Builder();
    const trees = [];
    const occupied = [];
    const free = (x, z, d) => occupied.every((o) => Math.hypot(o[0] - x, o[1] - z) > d + o[2]);

    function tree(x, z, scale, detail) {
      const g = heightAt(x, z);
      const Ht = (detail ? 3.4 + rnd() * 3.2 : 3.8 + rnd() * 2.6) * scale, r0 = (0.3 + rnd() * 0.2) * scale;
      const lean = [(rnd() - 0.5) * 0.6 * scale, 0, (rnd() - 0.5) * 0.6 * scale];
      const base = [x, g - 0.8, z], top = [x + lean[0], g + Ht, z + lean[2]];
      addCylinder(Bark, base, top, r0, r0 * 0.55, detail ? 7 : 5, [0.75, 0.72, 0.66], 2, 0.35);
      addCap(base, [top[0], top[1] - 0.4, top[2]], r0 * 0.9, 'trunk');
      // a couple of branches on big field trees
      if (detail && rnd() < 0.8) {
        const nb = 1 + ((rnd() * 2) | 0);
        for (let k = 0; k < nb; k++) {
          const t = 0.45 + rnd() * 0.3, ang = rnd() * 6.28;
          const p = M.lerp(base, top, t), L = (1.5 + rnd() * 1.5) * scale;
          const e = [p[0] + Math.cos(ang) * L, p[1] + L * 0.6, p[2] + Math.sin(ang) * L];
          addCylinder(Bark, p, e, r0 * 0.38, r0 * 0.18, 5, [0.75, 0.72, 0.66], 1, 0.35);
          addCap(p, e, r0 * 0.35, 'branch');
        }
      }
      const blobs = detail ? 4 + ((rnd() * 3) | 0) : 3 + ((rnd() * 2) | 0);
      const leafCol = detail ? [0.62 + rnd() * 0.15, 0.78 + rnd() * 0.15, 0.55] : [0.5, 0.6, 0.45];
      for (let k = 0; k < blobs; k++) {
        const R = (2.0 + rnd() * 1.3) * scale;
        const c = [top[0] + (rnd() - 0.5) * 3.4 * scale, top[1] + (rnd() - 0.45) * 2.0 * scale, top[2] + (rnd() - 0.5) * 3.4 * scale];
        if (k === 0) { c[0] = top[0]; c[2] = top[2]; c[1] = top[1] + 0.4 * scale; }
        addBlob(Leaf, c, R, 0.8, rnd, leafCol, 0.22, 0.35);
        addCap(c, c, R * 0.78, 'leaves');
      }
      trees.push({ x, z, top: top[1] });
      occupied.push([x, z, r0 + 0.5]);
    }

    // scattered field trees, some in loose clumps
    let tries = 0, placed = 0;
    while (placed < 64 && tries++ < 5000) {
      const ang = rnd() * Math.PI * 2, r = 24 + Math.sqrt(rnd()) * 140;
      const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
      if (!free(x, z, 7)) continue;
      tree(x, z, 0.85 + rnd() * 0.5, true); placed++;
      if (rnd() < 0.35) { // clump partner
        const a2 = rnd() * 6.28, x2 = x + Math.cos(a2) * 4.5, z2 = z + Math.sin(a2) * 4.5;
        if (free(x2, z2, 3.5) && Math.hypot(x2, z2) < 168) { tree(x2, z2, 0.7 + rnd() * 0.4, true); placed++; }
      }
    }
    // dense ring of trees at the edge of the field
    for (let k = 0; k < 170; k++) {
      const ang = (k / 170) * Math.PI * 2 + (rnd() - 0.5) * 0.03, r = WALL + 1.5 + rnd() * 16;
      tree(Math.cos(ang) * r, Math.sin(ang) * r, 0.9 + rnd() * 0.6, false);
    }

    // rocks
    for (let k = 0; k < 34; k++) {
      const ang = rnd() * 6.28, r = 12 + Math.sqrt(rnd()) * 160;
      const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
      if (!free(x, z, 2.5)) continue;
      const R = 0.5 + rnd() * rnd() * 2.2, g = heightAt(x, z);
      const c = [x, g + R * 0.15, z];
      addBlob(Rock, c, R, 0.62, rnd, [0.82, 0.8, 0.74], 0.6, 0.45);
      addCap([x, g - R * 0.2, z], [x, g + R * 0.05, z], R * 0.7, 'rock');
      occupied.push([x, z, R]);
    }
    // fallen logs
    for (let k = 0; k < 9; k++) {
      const ang = rnd() * 6.28, r = 18 + rnd() * 140;
      const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
      if (!free(x, z, 4)) continue;
      const L = 3 + rnd() * 4, R = 0.3 + rnd() * 0.25, d = rnd() * 6.28;
      const ax = Math.cos(d) * L / 2, az = Math.sin(d) * L / 2;
      const a = [x - ax, heightAt(x - ax, z - az) + R * 0.8, z - az], b = [x + ax, heightAt(x + ax, z + az) + R * 0.8, z + az];
      addCylinder(Bark, a, b, R, R * 0.9, 7, [0.66, 0.63, 0.58], 2, 0.5);
      addCap(a, b, R, 'log');
      occupied.push([x, z, L / 2]);
    }

    // signpost at spawn (text board added by the renderer)
    const sx = 2.6, sz = -5.5, sg = heightAt(sx, sz);
    addCylinder(Wood, [sx, sg - 0.4, sz], [sx, sg + 1.9, sz], 0.07, 0.06, 6, [0.7, 0.62, 0.52], 1, 0.6);
    addCap([sx, sg - 0.4, sz], [sx, sg + 1.9, sz], 0.08, 'post');
    const signBoard = { center: [sx, sg + 1.6, sz + 0.07], w: 1.25, h: 0.42, yaw: 0 };
    addBox(Wood, [sx, sg + 1.6, sz + 0.03], [0.65, 0.24, 0.03], [0, 0, 0, 1], [0.62, 0.55, 0.46], 1);
    addCap([sx - 0.6, sg + 1.6, sz + 0.03], [sx + 0.6, sg + 1.6, sz + 0.03], 0.2, 'sign');

    // stump with a broken radio on it
    const rx = -21, rz = -27, rg = heightAt(rx, rz);
    addCylinder(Bark, [rx, rg - 0.5, rz], [rx, rg + 0.55, rz], 0.55, 0.5, 8, [0.72, 0.66, 0.58], 2, 0.6);
    addCap([rx, rg - 0.5, rz], [rx, rg + 0.45, rz], 0.55, 'stump');
    const radio = { pos: [rx, rg + 0.55 + 0.17, rz], yaw: 0.6 };
    addBox(Wood, radio.pos, [0.3, 0.17, 0.11], M.qyaw(radio.yaw), [0.36, 0.33, 0.3], 1);
    addCap([rx - 0.25, radio.pos[1], rz], [rx + 0.25, radio.pos[1], rz], 0.17, 'radio');
    occupied.push([rx, rz, 1]);

    // ----- spatial hash for colliders
    const GCELL = 10, grid = new Map();
    const key = (i, j) => i * 73856093 ^ j * 19349663;
    caps.forEach((c, ci) => {
      const minx = Math.min(c.a[0], c.b[0]) - c.r, maxx = Math.max(c.a[0], c.b[0]) + c.r;
      const minz = Math.min(c.a[2], c.b[2]) - c.r, maxz = Math.max(c.a[2], c.b[2]) + c.r;
      c.miny = Math.min(c.a[1], c.b[1]) - c.r; c.maxy = Math.max(c.a[1], c.b[1]) + c.r;
      for (let i = Math.floor(minx / GCELL); i <= Math.floor(maxx / GCELL); i++)
        for (let j = Math.floor(minz / GCELL); j <= Math.floor(maxz / GCELL); j++) {
          const k = key(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(ci);
        }
    });
    let stamp = 1; const marks = new Uint32Array(caps.length);
    const tmp = [0, 0, 0], tmpN = [0, 1, 0];

    // deepest penetration of a sphere into the world, or null
    function penetration(p, r, out = { d: 0, n: [0, 1, 0], kind: '' }) {
      let best = 0;
      // ground
      const g = heightAt(p[0], p[2]);
      if (p[1] - r < g + 2) {
        normalAt(p[0], p[2], tmpN);
        const s = (p[1] - g) * tmpN[1];
        const d = r - s;
        if (d > best) { best = d; M.copy(tmpN, out.n); out.kind = 'ground'; }
      }
      // capsules
      stamp++;
      const i0 = Math.floor((p[0] - r) / GCELL), i1 = Math.floor((p[0] + r) / GCELL);
      const j0 = Math.floor((p[2] - r) / GCELL), j1 = Math.floor((p[2] + r) / GCELL);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const list = grid.get(key(i, j)); if (!list) continue;
        for (const ci of list) {
          if (marks[ci] === stamp) continue; marks[ci] = stamp;
          const c = caps[ci];
          if (p[1] + r < c.miny || p[1] - r > c.maxy) continue;
          const abx = c.b[0] - c.a[0], aby = c.b[1] - c.a[1], abz = c.b[2] - c.a[2];
          const L2 = abx * abx + aby * aby + abz * abz;
          let t = L2 > 1e-9 ? ((p[0] - c.a[0]) * abx + (p[1] - c.a[1]) * aby + (p[2] - c.a[2]) * abz) / L2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          tmp[0] = p[0] - (c.a[0] + abx * t); tmp[1] = p[1] - (c.a[1] + aby * t); tmp[2] = p[2] - (c.a[2] + abz * t);
          const dist = Math.hypot(tmp[0], tmp[1], tmp[2]);
          const d = r + c.r - dist;
          if (d > best) {
            best = d;
            if (dist > 1e-6) M.set(out.n, tmp[0] / dist, tmp[1] / dist, tmp[2] / dist); else M.set(out.n, 0, 1, 0);
            out.kind = c.kind;
          }
        }
      }
      // invisible boundary wall
      const R = Math.hypot(p[0], p[2]);
      if (R + r > WALL) { const d = R + r - WALL; if (d > best) { best = d; M.set(out.n, -p[0] / R, 0, -p[2] / R); out.kind = 'wall'; } }
      out.d = best;
      return best > 0 ? out : null;
    }

    // move a sphere out of everything it overlaps; returns total push
    const pen = { d: 0, n: [0, 1, 0], kind: '' };
    function pushOut(p, r, iters = 4) {
      const push = [0, 0, 0];
      for (let k = 0; k < iters; k++) {
        const h = penetration(p, r, pen);
        if (!h) break;
        const d = h.d + 1e-4;
        p[0] += h.n[0] * d; p[1] += h.n[1] * d; p[2] += h.n[2] * d;
        push[0] += h.n[0] * d; push[1] += h.n[1] * d; push[2] += h.n[2] * d;
      }
      return push;
    }

    // sweep a sphere from a to b; stops at first contact
    const pc = [0, 0, 0], pen2 = { d: 0, n: [0, 1, 0], kind: '' };
    function sphereCast(a, b, r) {
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const L = Math.hypot(dx, dy, dz);
      const start = penetration(a, r, pen2);
      if (start && start.d > r * 0.02) {
        // already inside: resolve out from the start point
        const p = M.copy(a); pushOut(p, r);
        return { hit: true, pos: p, n: M.copy(pen2.n), kind: pen2.kind, t: 0, inside: true };
      }
      const steps = Math.min(96, Math.max(1, Math.ceil(L / (r * 0.5))));
      let tPrev = 0;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        pc[0] = a[0] + dx * t; pc[1] = a[1] + dy * t; pc[2] = a[2] + dz * t;
        if (penetration(pc, r, pen2)) {
          let lo = tPrev, hi = t;
          for (let k = 0; k < 10; k++) {
            const m = (lo + hi) / 2;
            pc[0] = a[0] + dx * m; pc[1] = a[1] + dy * m; pc[2] = a[2] + dz * m;
            if (penetration(pc, r, pen2)) hi = m; else lo = m;
          }
          pc[0] = a[0] + dx * hi; pc[1] = a[1] + dy * hi; pc[2] = a[2] + dz * hi;
          const h = penetration(pc, r, pen2);
          return { hit: true, pos: [a[0] + dx * lo, a[1] + dy * lo, a[2] + dz * lo], n: h ? M.copy(h.n) : [0, 1, 0], kind: h ? h.kind : '', t: lo };
        }
        tPrev = t;
      }
      return { hit: false, pos: [b[0], b[1], b[2]], n: null, kind: '', t: 1 };
    }

    return {
      seed, SIZE, N, CELL, HALF, WALL, H, heightAt, normalAt, penetration, pushOut, sphereCast, caps, trees,
      spawn: [0, 0, 0], signBoard, radio,
      meshes: { ground: T.done(), bark: Bark.done(), leaves: Leaf.done(), rock: Rock.done(), wood: Wood.done() },
    };
  }

  V.buildWorld = buildWorld;
})(globalThis.V || (globalThis.V = {}));
