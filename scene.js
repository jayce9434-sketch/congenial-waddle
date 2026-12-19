// Vorm - puts the grassland, the players and the little UI quads on the GPU and draws a view.
(function (V) {
  'use strict';
  const M = V.m;

  class Scene {
    constructor(gfx, world, rigTpl) {
      this.g = gfx; this.w = world; this.tpl = rigTpl;
      const G = gfx;
      const T = V.makeTextures();
      this.tex = {
        ground: G.texture(T.ground),
        bark: G.texture(T.bark, { nearest: true }),
        leaves: G.texture(T.leaves, { nearest: true }),
        rock: G.texture(T.rock, { nearest: true }),
        wood: G.texture(T.wood, { nearest: true }),
        tuft: G.texture(T.tuft, { nearest: true }),
        clouds: G.texture(T.clouds),
        treeline: G.texture(T.treeline, { clampT: true }),
        sign: G.texture(T.sign, { nearest: true, clamp: true }),
      };
      const m = world.meshes;
      this.meshes = {
        ground: G.mesh(m.ground), bark: G.mesh(m.bark), leaves: G.mesh(m.leaves), rock: G.mesh(m.rock), wood: G.mesh(m.wood),
        treeline: G.mesh(treeRing(world)),
        box: G.mesh(unitBox()),
      };
      this.hTex = G.floatTexture(world.N + 1, world.N + 1, world.H);
      this.grass = [G.mesh(grassField(6500, 64, 0.5, 1.0, 101)), G.mesh(grassField(1700, 22, 0.35, 0.75, 202))];
      this.grassTile = [64, 22];
      this.grassFade = [30, 10.5];
      const sb = world.signBoard;
      this.signModel = M.m4compose([sb.center[0], sb.center[1], sb.center[2] + 0.005], M.qyaw(sb.yaw), [sb.w, sb.h, 1]);
      this.ident = M.m4();
      this.tmp = new Float32Array(16);
      this.sets = {};
      this.ready = this.addRig('vorm', rigTpl);
    }

    // a skinned character set (meshes merged per material + its textures)
    addRig(name, tpl) {
      const G = this.g;
      this.sets[name] = { tpl, tex: [], color: tpl.materials.map((m) => m.color), meshes: tpl.meshes.map((mm) => ({ mesh: G.mesh({ pos: mm.pos, nrm: mm.nrm, uv: mm.uv, jnt: mm.jnt, wgt: mm.wgt, idx: mm.idx }), mat: mm.mat })) };
      return this.loadRigTextures(name);
    }

    async loadRigTextures(name = 'vorm') {
      const G = this.g, set = this.sets[name], tpl = set.tpl;
      const imgs = await Promise.all(tpl.images.map(async (im) => {
        try {
          const blob = new Blob([im.bytes], { type: im.mime });
          if (self.createImageBitmap) return await createImageBitmap(blob);
          const url = URL.createObjectURL(blob);
          const el = new Image(); el.src = url; await el.decode(); return el;
        } catch (e) { return null; }
      }));
      set.tex = tpl.materials.map((mt) => (mt.image >= 0 && imgs[mt.image] ? G.texture(imgs[mt.image], { nearest: true }) : G.white));
    }

    // view: {vp, cam}. players: [{rig: RigPose, tint:[r,g,b]}]. extras: {tags, boxes, quads}
    draw(vp, cam, players, extras) {
      const G = this.g, gl = G.gl, tx = this.tex, ms = this.meshes;
      // sky
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      let u = G.use('sky', vp, cam);
      G.bindTex(u, tx.clouds);
      G.draw(G.sky);
      gl.depthMask(true);

      // static world
      u = G.use('world', vp, cam);
      gl.uniformMatrix4fv(u.uModel, false, this.ident);
      gl.uniform1f(u.uCut, 0.0);
      gl.uniform1f(u.uUnlit, 0.0);
      gl.enable(gl.CULL_FACE);
      const piece = (mesh, tex, tint) => { G.bindTex(u, tex); gl.uniform3fv(u.uTint, tint); G.draw(mesh); };
      piece(ms.ground, tx.ground, [1.0, 1.0, 1.0]);
      piece(ms.bark, tx.bark, [1.0, 1.0, 1.0]);
      gl.disable(gl.CULL_FACE);
      piece(ms.rock, tx.rock, [1.0, 1.0, 1.0]);
      piece(ms.leaves, tx.leaves, [1.05, 1.0, 0.95]);
      piece(ms.wood, tx.wood, [1.0, 1.0, 1.0]);
      gl.uniform1f(u.uCut, 0.5);
      gl.uniform1f(u.uUnlit, 0.7);
      piece(ms.treeline, tx.treeline, [0.95, 1.0, 0.9]);
      // sign text board
      gl.uniformMatrix4fv(u.uModel, false, this.signModel);
      gl.uniform1f(u.uCut, 0.0);
      gl.uniform1f(u.uUnlit, 0.55);
      piece(G.quad, tx.sign, [1, 1, 1]);
      // simple boxes (laser pointer etc.)
      if (extras && extras.boxes) for (const b of extras.boxes) {
        gl.uniformMatrix4fv(u.uModel, false, b.model);
        gl.uniform1f(u.uUnlit, 1.0);
        piece(ms.box, G.white, b.color);
      }
      gl.uniform1f(u.uUnlit, 0.0);

      // grass (instanced, wraps around the camera)
      u = G.use('grass', vp, cam);
      G.bindTex(u, tx.tuft, 0);
      G.bindTex(u, this.hTex, 1, 'uH');
      gl.uniform3f(u.uHInfo, -this.w.HALF, this.w.CELL, this.w.N + 1);
      for (let k = 0; k < this.grass.length; k++) {
        gl.uniform1f(u.uTile, this.grassTile[k]);
        gl.uniform1f(u.uFade, this.grassFade[k]);
        G.draw(this.grass[k]);
      }

      // players
      if (players && players.length) {
        u = G.use('skin', vp, cam);
        for (const pl of players) {
          const set = this.sets[pl.set || 'vorm']; if (!set) continue;
          gl.uniformMatrix4fv(u.uBones, false, pl.bones || pl.rig.bones);
          for (const rm of set.meshes) {
            G.bindTex(u, set.tex[rm.mat] || G.white);
            const c = set.color[rm.mat] || [1, 1, 1];
            const t = rm.mat === 0 && pl.tint ? pl.tint : [1, 1, 1];
            gl.uniform3f(u.uTint, c[0] * t[0], c[1] * t[1], c[2] * t[2]);
            G.draw(rm.mesh);
          }
        }
      }

      // billboards (name tags) and flat UI quads, blended
      if (extras && (extras.tags || extras.quads)) {
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        u = G.use('sprite', vp, cam);
        for (const t of extras.tags || []) {
          G.bindTex(u, t.tex);
          gl.uniform3fv(u.uCenter, t.pos); gl.uniform3fv(u.uRight, t.right); gl.uniform3fv(u.uUp, t.up);
          gl.uniform2f(u.uSize, t.w, t.h); gl.uniform1f(u.uAlpha, t.alpha === undefined ? 1 : t.alpha);
          G.draw(G.quad);
        }
        for (const q of extras.quads || []) {
          if (q.noDepth) gl.disable(gl.DEPTH_TEST);
          G.bindTex(u, q.tex);
          gl.uniform3fv(u.uCenter, q.pos); gl.uniform3fv(u.uRight, q.right); gl.uniform3fv(u.uUp, q.up);
          gl.uniform2f(u.uSize, q.w, q.h); gl.uniform1f(u.uAlpha, q.alpha === undefined ? 1 : q.alpha);
          G.draw(G.quad);
          if (q.noDepth) gl.enable(gl.DEPTH_TEST);
        }
        gl.disable(gl.BLEND);
      }
    }
  }

  // crossed-quad grass tufts scattered over a square tile
  function grassField(count, tile, smin, smax, seed) {
    const r = M.rng(seed);
    const pos = [], uv = [], idx = [], inst = new Float32Array(count * 4);
    const W = 0.55, H = 0.36;
    for (let k = 0; k < 2; k++) {
      const a = k * Math.PI / 2, c = Math.cos(a) * W / 2, s = Math.sin(a) * W / 2, b = pos.length / 3;
      pos.push(-c, 0, -s, c, 0, s, c, H, s, -c, H, -s);
      uv.push(0, 1, 1, 1, 1, 0, 0, 0);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    for (let i = 0; i < count; i++) {
      inst[i * 4] = r() * tile; inst[i * 4 + 1] = r() * tile;
      inst[i * 4 + 2] = smin + (smax - smin) * r() * r() + (r() < 0.06 ? 0.5 : 0);
      inst[i * 4 + 3] = r() * Math.PI * 2;
    }
    return { pos: new Float32Array(pos), uv: new Float32Array(uv), idx: new Uint16Array(idx), inst };
  }

  // far ring of tree silhouettes on the horizon
  function treeRing(w) {
    const B = new V.Builder(), seg = 72, R = 300;
    const ring = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, x = Math.cos(a) * R, z = Math.sin(a) * R;
      const g = w.heightAt(x * 0.95, z * 0.95) - 3;
      const n = M.norm([-x, 0, -z]);
      const top = g + 30 + 6 * Math.sin(a * 7.0) + 4 * Math.sin(a * 13.0 + 1);
      ring.push([B.vert([x, g, z], n, (i / seg) * 18, 1, [1, 1, 1]), B.vert([x, top, z], n, (i / seg) * 18, 0, [1, 1, 1])]);
    }
    for (let i = 0; i < seg; i++) { const [a0, b0] = ring[i], [a1, b1] = ring[i + 1]; B.tri(a0, a1, b1); B.tri(a0, b1, b0); }
    return B.done();
  }

  function unitBox() {
    const B = new V.Builder();
    const s = 0.5, f = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
    for (const n of f) {
      const up = Math.abs(n[1]) > 0.5 ? [0, 0, 1] : [0, 1, 0], rt = M.cross(up, n);
      const c = (a, b) => [n[0] * s + rt[0] * a * s + up[0] * b * s, n[1] * s + rt[1] * a * s + up[1] * b * s, n[2] * s + rt[2] * a * s + up[2] * b * s - 0.5];
      const i0 = B.vert(c(-1, -1), n, 0, 0, [1, 1, 1]), i1 = B.vert(c(1, -1), n, 1, 0, [1, 1, 1]), i2 = B.vert(c(1, 1), n, 1, 1, [1, 1, 1]), i3 = B.vert(c(-1, 1), n, 0, 1, [1, 1, 1]);
      B.tri(i0, i1, i2); B.tri(i0, i2, i3);
    }
    return B.done();
  }

  V.Scene = Scene;
})(globalThis.V || (globalThis.V = {}));
