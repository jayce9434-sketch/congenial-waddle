// Vorm - Gorilla Tag style locomotion, following the open-source Gorilla Locomotion player:
// hands stick where they touch, the body moves opposite to the hands, and letting go
// keeps the recent velocity (that is the jump). Your real floor and height are measured,
// so a body point at about hip height rests on the ground and your hands reach it naturally.
(function (V) {
  'use strict';
  const M = V.m;

  const DEF = {
    gravity: 9.8,
    handR: 0.055,        // hand contact sphere (GTag minimumRaycastDistance ~0.05)
    headR: 0.16,
    bodyR: 0.2,
    maxArm: 1.5,
    unstick: 1.0,
    velLimit: 0.35,       // GTag velocityLimit
    jumpMul: 1.25,        // a bit snappier than stock GTag
    maxJump: 7.5,
    historySize: 8,
    standRatio: 0.5,      // virtual eye height = this * your real standing eye height
  };

  class Loco {
    constructor(world, opts = {}) {
      this.w = world;
      this.o = Object.assign({}, DEF, opts);
      this.rigPos = [0, 0, 0];
      this.rigYaw = 0;
      this.vel = [0, 0, 0];
      this.eyeH = 1.55;        // measured standing eye height above your real floor
      this.heightOffset = 0;   // user setting (metres added to the virtual eye height)
      this.armScale = 1;
      this.frozen = true;
      this.hist = [];
      this.lastRig = [0, 0, 0];
      this.lastHead = [0, 0, 0];
      this.lastHand = [[0, 0, 0], [0, 0, 0]];
      this.touching = [false, false];
      this.was = [false, false];
      this.first = [[0, 0, 0], [0, 0, 0]];
      this.headW = [0, 0, 0];
      this.handW = [[0, 0, 0], [0, 0, 0]];
      this.taps = [];           // hand contact events this frame: {hand, speed, pos, kind}
      this.grounded = false;
      this.lastCur = [[0, 0, 0], [0, 0, 0]];
      this.handVel = [[0, 0, 0], [0, 0, 0]];
      this.initialised = false;
      this.settle = 0;
    }

    get virtualEye() { return Math.max(0.35, this.eyeH * this.o.standRatio + this.heightOffset); }
    // height in your real room (local-floor) of the body point that rests on the ground
    get restLocalY() { return this.eyeH - this.virtualEye; }

    toWorld(l, o = [0, 0, 0]) {
      const c = Math.cos(this.rigYaw), s = Math.sin(this.rigYaw);
      o[0] = this.rigPos[0] + l[0] * c + l[2] * s;
      o[1] = this.rigPos[1] + l[1];
      o[2] = this.rigPos[2] - l[0] * s + l[2] * c;
      return o;
    }
    toWorldQ(q, o = [0, 0, 0, 1]) { return M.qmul(M.qyaw(this.rigYaw), q, o); }

    // put the player so their head is over (x,z) and the body point sits on the ground
    spawn(x, z, yaw, headL) {
      this.rigYaw = yaw;
      const hl = headL || [0, this.eyeH, 0];
      this.rigPos = [0, 0, 0];
      const hw = this.toWorld([hl[0], 0, hl[2]]);
      const g = this.w.heightAt(x, z);
      this.rigPos = [x - hw[0], g - this.restLocalY + 0.02, z - hw[2]];
      this.vel = [0, 0, 0];
      this.hist.length = 0;
      M.copy(this.rigPos, this.lastRig);
      this.toWorld(hl, this.lastHead);
      this.resetHands = true;
      this.initialised = true;
      this.settle = 4;
    }

    // snap turns reset the hands; smooth turns carry stuck hands around with you so nothing flings
    turn(angle, headL, smooth) {
      const before = this.toWorld(headL);
      this.rigYaw += angle;
      const after = this.toWorld(headL);
      M.add(this.rigPos, M.sub(before, after), this.rigPos);
      if (smooth) {
        const c = Math.cos(angle), s = Math.sin(angle);
        const rot = (p) => { const dx = p[0] - before[0], dz = p[2] - before[2]; p[0] = before[0] + dx * c + dz * s; p[2] = before[2] - dx * s + dz * c; };
        rot(this.lastHand[0]); rot(this.lastHand[1]);
        M.copy(this.rigPos, this.lastRig);
        this.toWorld(headL, this.lastHead);
        return;
      }
      this.hist.length = 0;
      M.copy(this.rigPos, this.lastRig);
      this.toWorld(headL, this.lastHead);
      this.resetHands = true;
      this.settle = 3;
    }

    currentHand(i, headW, handL, o) {
      this.toWorld(handL, o);
      const dx = (o[0] - headW[0]) * this.armScale, dy = (o[1] - headW[1]) * this.armScale, dz = (o[2] - headW[2]) * this.armScale;
      const d = Math.hypot(dx, dy, dz), k = d > this.o.maxArm ? this.o.maxArm / d : 1;
      o[0] = headW[0] + dx * k; o[1] = headW[1] + dy * k; o[2] = headW[2] + dz * k;
      return o;
    }

    // headL: head position in your real room (metres, floor at y=0). hands: [{pos, ok}] in the same space.
    update(dt, headL, hands) {
      const o = this.o, w = this.w;
      dt = Math.min(Math.max(dt, 1e-4), 1 / 30);
      this.taps.length = 0;
      const cur = [[0, 0, 0], [0, 0, 0]];

      if (this.frozen) {
        this.toWorld(headL, this.headW);
        for (let i = 0; i < 2; i++) { this.currentHand(i, this.headW, hands[i].pos, this.handW[i]); M.copy(this.handW[i], this.lastHand[i]); }
        M.copy(this.headW, this.lastHead);
        return;
      }

      // ---- physics step (rigidbody): gravity, then the resting body point and the head
      this.vel[1] -= o.gravity * dt;
      const sp = M.len(this.vel); if (sp > 25) M.scale(this.vel, 25 / sp, this.vel);
      M.addScaled(this.rigPos, this.vel, dt, this.rigPos);
      this.grounded = false;
      const body = this.toWorld([headL[0], this.restLocalY + o.bodyR, headL[2]]);
      const push = w.pushOut(body, o.bodyR);
      const pl = M.len(push);
      if (pl > 0) {
        M.add(this.rigPos, push, this.rigPos);
        const n = M.scale(push, 1 / pl);
        const vn = M.dot(this.vel, n);
        if (vn < 0) M.addScaled(this.vel, n, -vn, this.vel);
        if (n[1] > 0.5) {
          this.grounded = true;
          const f = Math.exp(-5 * dt);
          this.vel[0] *= f; this.vel[2] *= f;
        }
      }

      const headW = this.toWorld(headL);
      if (this.resetHands) {
        for (let i = 0; i < 2; i++) { this.currentHand(i, headW, hands[i].pos, this.lastHand[i]); this.was[i] = false; }
        M.copy(headW, this.lastHead);
        this.resetHands = false;
      }

      // ---- first pass: where do the hands want to be, and do they touch something
      const bias = 2 * o.gravity * dt * dt;
      for (let i = 0; i < 2; i++) {
        this.touching[i] = false;
        M.set(this.first[i], 0, 0, 0);
        this.currentHand(i, headW, hands[i].pos, cur[i]);
        if (!hands[i].ok) continue;
        const target = [cur[i][0], cur[i][1] - bias, cur[i][2]];
        const hit = w.sphereCast(this.lastHand[i], target, o.handR);
        if (hit.hit && hit.inside && !this.was[i]) this.settle = Math.max(this.settle, 2); // pushed out, not a swing
        if (hit.hit) {
          // stick: while touching, the stuck point is the zero point for that hand
          if (this.was[i]) M.sub(this.lastHand[i], cur[i], this.first[i]);
          else M.sub(hit.pos, cur[i], this.first[i]);
          this.vel[0] = this.vel[1] = this.vel[2] = 0;
          this.touching[i] = true;
        }
      }
      const both = (this.touching[0] || this.was[0]) && (this.touching[1] || this.was[1]);
      const move = both ? M.scale(M.add(this.first[0], this.first[1]), 0.5) : M.add(this.first[0], this.first[1]);

      // ---- the head must not pass through anything
      if (move[0] || move[1] || move[2]) {
        const want = M.add(headW, move);
        const hit = w.sphereCast(this.lastHead, want, o.headR);
        if (hit.hit) M.sub(hit.pos, headW, move);
        M.add(this.rigPos, move, this.rigPos);
      }
      const hw = this.toWorld(headL);
      const hp = w.pushOut(hw, o.headR);
      if (hp[0] || hp[1] || hp[2]) M.add(this.rigPos, hp, this.rigPos);
      this.toWorld(headL, this.headW);
      M.copy(this.headW, this.lastHead);

      // ---- final hand positions (followers)
      for (let i = 0; i < 2; i++) {
        this.currentHand(i, this.headW, hands[i].pos, cur[i]);
        if (!hands[i].ok) { M.copy(cur[i], this.lastHand[i]); this.touching[i] = false; continue; }
        const hit = w.sphereCast(this.lastHand[i], cur[i], o.handR);
        if (hit.hit) { M.copy(hit.pos, this.lastHand[i]); this.touching[i] = true; this.lastKind = hit.kind; this.touchKind = this.touchKind || []; this.touchKind[i] = hit.kind; }
        else M.copy(cur[i], this.lastHand[i]);
      }

      // ---- velocity history and the jump
      const v = M.scale(M.sub(this.rigPos, this.lastRig), 1 / dt);
      M.copy(this.rigPos, this.lastRig);
      if (this.settle > 0) { this.settle--; this.hist.length = 0; } // spawns, turns and push-outs never count as a jump
      else { this.hist.push(v); if (this.hist.length > o.historySize) this.hist.shift(); }
      if ((this.touching[0] || this.touching[1]) && this.hist.length) {
        const avg = [0, 0, 0];
        for (const h of this.hist) M.add(avg, h, avg);
        M.scale(avg, 1 / this.hist.length, avg);
        const s = M.len(avg);
        if (s > o.velLimit) {
          if (s * o.jumpMul > o.maxJump) M.scale(avg, o.maxJump / s, this.vel);
          else M.scale(avg, o.jumpMul, this.vel);
        }
      }

      // ---- unstick a hand that has been pulled far from where it stuck
      for (let i = 0; i < 2; i++) {
        if (this.touching[i] && M.dist(cur[i], this.lastHand[i]) > o.unstick) {
          const clear = !w.sphereCast(this.headW, cur[i], o.handR * 0.9).hit;
          if (clear) { M.copy(cur[i], this.lastHand[i]); this.touching[i] = false; }
        }
        // contact sounds: speed of the controller when it first touches
        M.scale(M.sub(cur[i], this.lastCur[i]), 1 / dt, this.handVel[i]);
        M.copy(cur[i], this.lastCur[i]);
        if (this.touching[i] && !this.was[i]) this.taps.push({ hand: i, speed: M.len(this.handVel[i]), pos: M.copy(this.lastHand[i]), kind: (this.touchKind && this.touchKind[i]) || 'ground' });
        this.was[i] = this.touching[i];
        M.copy(this.lastHand[i], this.handW[i]);
      }

      if (this.rigPos[1] < -60) this.spawn(this.w.spawn[0], this.w.spawn[2], this.rigYaw, headL);
    }
  }

  V.Loco = Loco;
  V.LOCO_DEFAULTS = DEF;
})(globalThis.V || (globalThis.V = {}));
