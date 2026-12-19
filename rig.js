// Vorm - poses the Vorm rig from a head pose, two controller grip poses and finger values.
// Head follows the headset, the body hangs under it and turns with you, the arms use
// two-bone IK, hands follow the controllers, and fingers blend the rig's own clips.
(function (V) {
  'use strict';
  const M = V.m;
  const FLIP = M.qyaw(Math.PI); // the rig faces +Z, cameras look down -Z

  // Work out each hand's frame from the rig itself: which way the fingers point, which way
  // they curl (that is the palm), and whether the thumb sits on the anatomically right side.
  // A mirrored hand is fixed by reflecting the hand bones (and the wrist ring is handed to the forearm).
  function analyseHands(tpl) {
    if (tpl.hands) return tpl.hands;
    const J = tpl.joints, B = tpl.byName;
    const clip = (name, j, t) => { for (const c of tpl.clips[name] || []) if (c.j === j) return t ? c.b : c.a; return J[j].r; };
    tpl.hands = ['L', 'R'].map((S, k) => {
      const hd = B['Hand_' + S], g = B['Grip_' + S], gt = B['GripTip_' + S], ix = B['Index_' + S], it = B['IndexTip_' + S], th = B['Thumb_' + S];
      const sub = J.map((_, j) => j).filter((j) => { let q = j; while (q >= 0) { if (q === hd) return true; q = J[q].parent; } return false; });
      let f = [0, 1, 0], p = [k === 0 ? 1 : -1, 0, 0], centroid = [0, 0.25, 0], mirror = false, n = [1, 0, 0];
      if (g !== undefined && gt !== undefined) {
        const qa1 = clip('Grip_' + S, g, 1), qb1 = clip('Grip_' + S, gt, 1);
        const ext = (qa, qb) => M.add(M.add(J[g].t, M.qrot(qa, J[gt].t)), M.qrot(M.qmul(qa, qb), [0, 0.06, 0]));
        const endOpen = ext(J[g].r, J[gt].r), endClosed = ext(qa1, qb1);
        f = M.norm(endOpen);
        const curl = M.sub(endClosed, endOpen);
        p = M.norm(M.addScaled(curl, f, -M.dot(curl, f)));
        const tipClosed = M.add(J[g].t, M.qrot(qa1, J[gt].t));
        centroid = M.scale(M.add(M.add(J[g].t, tipClosed), endClosed), 1 / 3);
        if (ix !== undefined && it !== undefined) {
          const qi = clip('Trigger_' + S, ix, 1);
          const iClosed = M.add(J[ix].t, M.qrot(qi, J[it].t));
          centroid = M.scale(M.add(M.scale(centroid, 3), M.add(J[ix].t, iClosed)), 1 / 5);
        }
        if (th !== undefined) {
          // a real left hand has its thumb toward cross(palm, fingers); a right hand the opposite
          const want = k === 0 ? M.cross(p, f) : M.cross(f, p);
          const t = J[th].t;
          const side = M.dot(M.addScaled(t, f, -M.dot(t, f)), want);
          n = M.norm(want);
          if (side < 0) {
            mirror = true;
            centroid = M.addScaled(centroid, n, -2 * M.dot(centroid, n));
          }
        }
      }
      if (mirror) {
        // hand the wrist ring of the arm skin to the forearm so the reflection never blends into it
        const fa = J[hd].parent, inSub = new Set(sub);
        for (const m of tpl.meshes) {
          if (m.names.some((nm) => /palm|grip|index|thumb/i.test(nm))) continue;
          for (let v = 0; v < m.count; v++) for (let c = 0; c < 4; c++) if (inSub.has(m.jnt[v * 4 + c]) && m.wgt[v * 4 + c] > 0) m.jnt[v * 4 + c] = fa;
        }
      }
      return { f, p, centroid, mirror, n, sub };
    });
    return tpl.hands;
  }

  class RigPose {
    constructor(tpl) {
      this.tpl = tpl;
      analyseHands(tpl);
      const J = tpl.joints, n = J.length, B = tpl.byName;
      this.n = n;
      this.lr = J.map((j) => j.r.slice());
      this.wp = J.map(() => [0, 0, 0]);
      this.wq = J.map(() => [0, 0, 0, 1]);
      this.ws = new Float32Array(n).fill(1);
      this.bones = new Float32Array(n * 16);
      this.tmpM = new Float32Array(16);

      // rest pose in model space (scale 1)
      const rp = [], rq = [];
      for (const j of tpl.order) {
        const jt = J[j];
        if (jt.parent < 0) { rp[j] = jt.t.slice(); rq[j] = jt.r.slice(); }
        else { rq[j] = M.qmul(rq[jt.parent], jt.r); rp[j] = M.add(rp[jt.parent], M.qrot(rq[jt.parent], jt.t)); }
      }
      this.rp = rp; this.rq = rq;
      const need = (name) => { if (B[name] === undefined) throw new Error('Rig is missing bone ' + name); return B[name]; };
      this.iRoot = need('Root'); this.iBody = need('Body'); this.iHead = need('Head');
      const eyeL = B.Eye_L !== undefined ? rp[B.Eye_L] : M.add(rp[this.iHead], [0.1, 0.3, 0.3]);
      const eyeR = B.Eye_R !== undefined ? rp[B.Eye_R] : M.add(rp[this.iHead], [-0.1, 0.3, 0.3]);
      this.eyeMid = M.lerp(eyeL, eyeR, 0.5);
      this.eyeFromHead = M.sub(this.eyeMid, rp[this.iHead]);
      this.eyeHeight = this.eyeMid[1]; // rig "ground" is y = 0

      this.side = ['L', 'R'].map((S, k) => {
        const ua = need('UpperArm_' + S), fa = need('Forearm_' + S), hd = need('Hand_' + S);
        const L1 = M.len(J[fa].t), L2 = M.len(J[hd].t);
        const hRest = M.norm(M.cross(M.sub(rp[fa], rp[ua]), M.sub(rp[hd], rp[fa])));
        const axUA = M.norm(J[fa].t), axFA = M.norm(J[hd].t);
        const hUA = M.qrot(M.qconj(rq[ua]), hRest), hFA = M.qrot(M.qconj(rq[fa]), hRest);
        const chan = (clip) => (tpl.clips[clip + '_' + S] || []);
        const fingers = { trigger: chan('Trigger'), grip: chan('Grip'), thumb: chan('Thumb') };

        const hf = tpl.hands[k];
        const f = hf.f, p = hf.p, centroid = hf.centroid;
        const fx = M.cross(f, p);
        const qL = M.qfromBasis(f, p, fx);
        const fg = [0, -1, 0], pg = [k === 0 ? 1 : -1, 0, 0];
        const qG = M.qfromBasis(fg, pg, M.cross(fg, pg));
        const roff = M.qmul(qG, M.qconj(qL));
        return { S, k, ua, fa, hd, L1, L2, axUA, axFA, hUA, hFA, fingers, roff, centroidHand: centroid, poleSide: k === 0 ? 1 : -1, tilt: [0, 0, 0, 1], mirror: hf.mirror, mirrorN: hf.n, sub: hf.sub };
      });
      // head and its children vanish in first person
      this.headSet = [this.iHead].concat(J.map((_, j) => j).filter((j) => { let q = J[j].parent; while (q >= 0) { if (q === this.iHead) return true; q = J[q].parent; } return false; }));
      this.bodyYaw = null;
      this.handTilt = 0;
    }

    clipValue(chans, j, t) {
      for (const c of chans) if (c.j === j) return t <= 0 ? c.a : t >= 1 ? c.b : M.qslerp(c.a, c.b, t);
      return this.tpl.joints[j].r;
    }

    setHandTilt(deg) {
      this.handTilt = deg;
      // tilt the hand around the palm-normal axis of the grip (positive = fingers toward the thumb/rod)
      for (const sd of this.side) sd.tilt = M.qaxis([sd.k === 0 ? 1 : -1, 0, 0], (deg * Math.PI) / 180);
    }

    // p: {head:[x,y,z], headQ, hands:[{pos, q}, {pos, q}], fingers:[[trig,grip,thumb],[...]], scale, hideHead, dt}
    pose(p) {
      const J = this.tpl.joints, s = p.scale, lr = this.lr, wp = this.wp, wq = this.wq, ws = this.ws;
      // ---- head and body
      const qh = M.qmul(p.headQ, FLIP);
      const headPos = M.sub(p.head, M.qrot(qh, M.scale(this.eyeFromHead, s)));
      const yaw = M.yawOf(p.headQ);
      if (this.bodyYaw === null || p.snapBody) this.bodyYaw = yaw;
      const dy = M.angWrap(yaw - this.bodyYaw), dt = p.dt || 1 / 60;
      const rate = Math.abs(dy) > 0.9 ? 9 : Math.abs(dy) > 0.35 ? 3 : 0.8;
      this.bodyYaw = M.angWrap(this.bodyYaw + dy * Math.min(1, rate * dt));
      const fwd = M.qrot(p.headQ, [0, 0, -1]);
      const pitch = Math.asin(M.clamp(fwd[1], -1, 1));
      const lean = M.clamp(-pitch * 0.4, -0.25, 0.55);
      const qb = M.qmul(M.qmul(M.qyaw(this.bodyYaw), FLIP), M.qaxis([1, 0, 0], lean));
      const headT = J[this.iHead].t, bodyT = J[this.iBody].t;
      const bodyPos = M.sub(headPos, M.qrot(qb, M.scale(headT, s)));
      const rootPos = M.sub(bodyPos, M.qrot(qb, M.scale(bodyT, s)));
      ws.fill(s);
      // root carries the body rotation; body is identity under it
      for (let j = 0; j < this.n; j++) M.qcopy(J[j].r, lr[j]);
      M.qcopy(qb, lr[this.iRoot]);
      lr[this.iBody] = [0, 0, 0, 1];
      lr[this.iHead] = M.qmul(M.qconj(qb), qh);
      // fingers
      for (const sd of this.side) {
        const fv = p.fingers ? p.fingers[sd.k] : [0, 0, 0];
        const blend = (chans, t) => { for (const c of chans) lr[c.j] = t <= 0.001 ? c.a.slice() : M.qslerp(c.a, c.b, Math.min(1, t)); };
        blend(sd.fingers.trigger, fv[0]); blend(sd.fingers.grip, fv[1]); blend(sd.fingers.thumb, fv[2]);
      }
      // forward kinematics for root/body/head (+ everything as a first pass)
      this.fk(rootPos);

      // ---- arms
      for (const sd of this.side) {
        const hand = p.hands[sd.k];
        const gq = M.qmul(hand.q, sd.tilt);
        const qHand = M.qmul(gq, sd.roff);
        // wrist target: the grip pose is the centre of the fist
        const wristT = M.sub(hand.pos, M.qrot(qHand, M.scale(sd.centroidHand, s)));
        const S = wp[sd.ua], L1 = sd.L1 * s, L2 = sd.L2 * s;
        let toW = M.sub(wristT, S), d = M.len(toW);
        const dir = d > 1e-6 ? M.scale(toW, 1 / d) : M.qrot(qb, [0, -1, 0]);
        d = M.clamp(d, Math.abs(L1 - L2) + 0.02 * (L1 + L2), (L1 + L2) * 0.999);
        const pole = M.qrot(qb, [sd.poleSide * 0.75, -0.35, -0.6]);
        let perp = M.addScaled(pole, dir, -M.dot(pole, dir));
        if (M.len(perp) < 1e-4) perp = M.qrot(qb, [0, -1, 0]);
        M.norm(perp, perp);
        const cosA = M.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
        const E = M.add(S, M.add(M.scale(dir, L1 * cosA), M.scale(perp, L1 * sinA)));
        const W = M.add(S, M.scale(dir, d));
        let h = M.norm(M.cross(perp, dir));
        const aim = (axLocal, hingeLocal, dirW, hingeW) => {
          const hl = M.norm(M.addScaled(hingeLocal, axLocal, -M.dot(hingeLocal, axLocal)));
          const hw = M.norm(M.addScaled(hingeW, dirW, -M.dot(hingeW, dirW)));
          const qa = M.qfromBasis(axLocal, hl, M.cross(axLocal, hl));
          const qw = M.qfromBasis(dirW, hw, M.cross(dirW, hw));
          return M.qmul(qw, M.qconj(qa));
        };
        const qUA = aim(sd.axUA, sd.hUA, M.norm(M.sub(E, S)), h);
        const qFA = aim(sd.axFA, sd.hFA, M.norm(M.sub(W, E)), h);
        const parentQ = wq[J[sd.ua].parent];
        lr[sd.ua] = M.qmul(M.qconj(parentQ), qUA);
        lr[sd.fa] = M.qmul(M.qconj(qUA), qFA);
        lr[sd.hd] = M.qmul(M.qconj(qFA), qHand);
      }
      this.fk(rootPos);
      if (p.hideHead) for (const j of this.headSet) ws[j] = 0.0001;
      this.writeBones();
    }

    fk(rootPos) {
      const J = this.tpl.joints, lr = this.lr, wp = this.wp, wq = this.wq, ws = this.ws;
      for (const j of this.tpl.order) {
        const par = J[j].parent;
        if (par < 0) { M.copy(rootPos, wp[j]); M.qcopy(lr[j], wq[j]); }
        else {
          M.qmul(wq[par], lr[j], wq[j]);
          const t = M.qrot(wq[par], J[j].t);
          wp[j][0] = wp[par][0] + t[0] * ws[par]; wp[j][1] = wp[par][1] + t[1] * ws[par]; wp[j][2] = wp[par][2] + t[2] * ws[par];
        }
      }
    }

    writeBones() {
      const ibm = this.tpl.ibm;
      for (let j = 0; j < this.n; j++) {
        M.m4compose(this.wp[j], this.wq[j], this.ws[j], this.tmpM);
        const o = this.bones.subarray(j * 16, j * 16 + 16);
        M.m4mul(this.tmpM, ibm.subarray(j * 16, j * 16 + 16), o);
      }
      // reflect mirrored hands across the plane through the wrist that holds the fingers and palm
      for (const sd of this.side) {
        if (!sd.mirror) continue;
        const w = this.wp[sd.hd], nw = M.qrot(this.wq[sd.hd], sd.mirrorN);
        const R = this.reflM || (this.reflM = new Float32Array(16));
        const nx = nw[0], ny = nw[1], nz = nw[2], d = M.dot(nw, w);
        R[0] = 1 - 2 * nx * nx; R[1] = -2 * ny * nx; R[2] = -2 * nz * nx; R[3] = 0;
        R[4] = -2 * nx * ny; R[5] = 1 - 2 * ny * ny; R[6] = -2 * nz * ny; R[7] = 0;
        R[8] = -2 * nx * nz; R[9] = -2 * ny * nz; R[10] = 1 - 2 * nz * nz; R[11] = 0;
        R[12] = 2 * d * nx; R[13] = 2 * d * ny; R[14] = 2 * d * nz; R[15] = 1;
        for (const j of sd.sub) { const o = this.bones.subarray(j * 16, j * 16 + 16); M.m4mul(R, o, o); }
      }
    }
  }

  V.RigPose = RigPose;
  V.analyseHands = analyseHands;
  V.RIG_FLIP = FLIP;
})(globalThis.V || (globalThis.V = {}));
