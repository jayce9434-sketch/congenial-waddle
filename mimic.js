// Vorm - the Mimic.
// Every 200-280 s a "vorm" walks in that looks like a player, wears a player's name, moves with the
// same Gorilla Tag physics as you, looks at whoever is talking, waits for you to finish, and answers.
// It notices staring, hitting, people wandering off alone, accusations and insults. Disrespect makes it
// drop the disguise and hunt whoever said it; so does patience running out (120 s) or a good moment
// (someone alone, close, looking away). A kill sends it away until the next spawn.
(function (V) {
  'use strict';
  const M = V.m;
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  // ---------- snapshot buffer for anything sent over the network (positions lerp, listed quats slerp)
  class Interp {
    constructor(len, quatAt = [], angleAt = []) { this.len = len; this.q = quatAt; this.a = angleAt; this.s = []; this.offs = []; this.off = null; this.out = new Array(len).fill(0); }
    push(t, p) {
      if (!Array.isArray(p) || p.length < this.len) return;
      const r = performance.now();
      this.offs.push(r - t); if (this.offs.length > 40) this.offs.shift();
      this.off = Math.min(...this.offs);
      if (this.s.length && t <= this.s[this.s.length - 1].t) return;
      this.s.push({ t, p: p.slice(0, this.len) }); if (this.s.length > 30) this.s.shift();
    }
    clear() { this.s.length = 0; }
    sample(delay = 110) {
      const s = this.s; if (!s.length) return null;
      const t = performance.now() - this.off - delay;
      let a = s[0], b = s[s.length - 1];
      if (t <= a.t) return a.p; if (t >= b.t) return b.p;
      for (let i = s.length - 2; i >= 0; i--) if (s[i].t <= t) { a = s[i]; b = s[i + 1]; break; }
      const k = (t - a.t) / Math.max(1, b.t - a.t), o = this.out;
      for (let i = 0; i < this.len; i++) o[i] = a.p[i] + (b.p[i] - a.p[i]) * k;
      for (const i of this.a) o[i] = a.p[i] + M.angWrap(b.p[i] - a.p[i]) * k;
      for (const qi of this.q) { const q = M.qslerp(a.p.slice(qi, qi + 4), b.p.slice(qi, qi + 4), k); o[qi] = q[0]; o[qi + 1] = q[1]; o[qi + 2] = q[2]; o[qi + 3] = q[3]; }
      return o;
    }
  }

  // ---------- the revealed form (Mimic.glb), animated procedurally
  function extractClip(ab, tpl, name) {
    const { json, accessor } = V.parseGLB(ab);
    const an = (json.animations || []).find((a) => a.name.toLowerCase().includes(name)) || (json.animations || [])[0];
    if (!an) return null;
    const nodeToJoint = new Map(json.skins[0].joints.map((n, j) => [n, j]));
    const chans = []; let dur = 0;
    for (const ch of an.channels) {
      if (ch.target.path !== 'rotation' || !nodeToJoint.has(ch.target.node)) continue;
      const s = an.samplers[ch.sampler], times = accessor(s.input, true), vals = accessor(s.output, true);
      if (times.length < 3) continue;
      const cubic = s.interpolation === 'CUBICSPLINE';
      const v = new Float32Array(times.length * 4);
      for (let k = 0; k < times.length; k++) for (let c = 0; c < 4; c++) v[k * 4 + c] = vals[(cubic ? 3 * k + 1 : k) * 4 + c];
      chans.push({ j: nodeToJoint.get(ch.target.node), times, v });
      dur = Math.max(dur, times[times.length - 1]);
    }
    return { dur, chans };
  }

  class MonsterPose {
    constructor(tpl, clip) {
      this.tpl = tpl; this.clip = clip;
      const J = tpl.joints, B = tpl.byName;
      this.n = J.length;
      this.lr = J.map((j) => j.r.slice());
      this.mq = J.map(() => [0, 0, 0, 1]); this.mp = J.map(() => [0, 0, 0]);
      this.wp = J.map(() => [0, 0, 0]); this.wq = J.map(() => [0, 0, 0, 1]);
      this.E = J.map(() => null);
      this.bones = new Float32Array(this.n * 16); this.tmp = new Float32Array(16);
      const f = (n) => (B[n] !== undefined ? B[n] : -1);
      this.b = {
        root: f('root'), pelvis: f('pelvis'), spine: f('spine'), chest: f('chest'), neck1: f('neck.01'), neck2: f('neck.02'), head: f('head'),
        uaL: f('upper_arm.L'), faL: f('forearm.L'), uaR: f('upper_arm.R'), faR: f('forearm.R'),
        thL: f('thigh.L'), shL: f('shin.L'), thR: f('thigh.R'), shR: f('shin.R'),
      };
      // rest pose in model space, to know where the face points and how tall it is
      this.fk([0, 0, 0], false);
      let top = 0; for (const m of tpl.meshes) for (let i = 1; i < m.pos.length; i += 3) top = Math.max(top, m.pos[i]);
      this.height = top || 5.7;
      this.headFwdLocal = this.b.head >= 0 ? M.qrot(M.qconj(this.mq[this.b.head]), [0, 0, 1]) : [0, 0, 1];
      this.headUpLocal = this.b.head >= 0 ? M.qrot(M.qconj(this.mq[this.b.head]), [0, 1, 0]) : [0, 1, 0];
    }
    sampleIdle(t) {
      const J = this.tpl.joints;
      for (let j = 0; j < this.n; j++) M.qcopy(J[j].r, this.lr[j]);
      const c = this.clip; if (!c || !c.dur) return;
      const tt = t % c.dur;
      for (const ch of c.chans) {
        const T = ch.times; let k = 0;
        while (k < T.length - 2 && T[k + 1] < tt) k++;
        const u = M.clamp((tt - T[k]) / Math.max(1e-5, T[k + 1] - T[k]), 0, 1);
        const a = [ch.v[k * 4], ch.v[k * 4 + 1], ch.v[k * 4 + 2], ch.v[k * 4 + 3]], b = [ch.v[k * 4 + 4], ch.v[k * 4 + 5], ch.v[k * 4 + 6], ch.v[k * 4 + 7]];
        this.lr[ch.j] = M.qslerp(a, b, u);
      }
    }
    // model-space FK; E[j] is an extra rotation applied at bone j (pivot = its own joint)
    fk(rootOff, useE = true) {
      const J = this.tpl.joints;
      for (const j of this.tpl.order) {
        const par = J[j].parent;
        if (par < 0) { M.copy(J[j].t, this.mp[j]); M.add(this.mp[j], rootOff, this.mp[j]); M.qcopy(this.lr[j], this.mq[j]); }
        else { M.qmul(this.mq[par], this.lr[j], this.mq[j]); M.add(this.mp[par], M.qrot(this.mq[par], J[j].t), this.mp[j]); }
        if (useE && this.E[j]) M.qmul(this.E[j], this.mq[j], this.mq[j]);
      }
    }
    // p: {pos, yaw, scale, t, run 0..1, phase, look [x,y,z]|null, twitch 0..1, climb 0..1, lunge 0..1}
    pose(p) {
      const b = this.b, E = this.E, run = p.run || 0, ph = (p.phase || 0) * Math.PI * 2, tw = p.twitch || 0, cl = p.climb || 0, lu = p.lunge || 0;
      this.sampleIdle(p.t || 0);
      E.fill(null);
      const X = (a) => M.qaxis([1, 0, 0], a), Y = (a) => M.qaxis([0, 1, 0], a), Z = (a) => M.qaxis([0, 0, 1], a);
      const s = Math.sin(ph);
      const set = (j, q) => { if (j >= 0) E[j] = E[j] ? M.qmul(q, E[j]) : q; };
      // body lean and sway
      set(b.spine, X(0.22 * run + 0.15 * lu));
      set(b.chest, M.qmul(X(0.25 * run + 0.25 * lu), Y(0.18 * s * run)));
      // legs
      set(b.thL, X(-0.8 * s * run)); set(b.thR, X(0.8 * s * run));
      set(b.shL, X(run * (0.2 + 1.0 * Math.max(0, -Math.cos(ph))))); set(b.shR, X(run * (0.2 + 1.0 * Math.max(0, Math.cos(ph)))));
      // arms: reach out toward the prey while running, claw upward while climbing
      const reach = -1.05 * run - 0.55 * lu, swing = 0.35 * s * run;
      set(b.uaL, X(reach + swing - 2.2 * cl * (0.8 + 0.3 * Math.sin(ph * 2))));
      set(b.uaR, X(reach - swing - 2.2 * cl * (0.8 - 0.3 * Math.sin(ph * 2))));
      set(b.faL, X(-0.35 * run)); set(b.faR, X(-0.35 * run));
      // twitching: sudden jerks of the head and shoulders
      if (tw > 0) {
        const k = Math.floor((p.t || 0) * 9), r = M.rng(k * 7919);
        set(b.neck2, M.qmul(Z((r() - 0.5) * 0.9 * tw), Y((r() - 0.5) * 0.8 * tw)));
        set(b.uaL, Z((r() - 0.5) * 0.5 * tw)); set(b.uaR, Z((r() - 0.5) * 0.5 * tw));
      }
      const bob = Math.abs(Math.cos(ph)) * 0.18 * run;
      this.fk([0, bob, 0]);
      // aim the head at the target
      const qy = M.qyaw(p.yaw || 0), sc = p.scale;
      if (p.look && b.head >= 0) {
        const hw = M.add(p.pos, M.qrot(qy, M.scale(this.mp[b.head], sc)));
        const dm = M.norm(M.qrot(M.qconj(qy), M.sub(p.look, hw)));
        const fm = M.qrot(this.mq[b.head], this.headFwdLocal);
        let q = M.qfromUnit(fm, dm);
        const ang = 2 * Math.acos(M.clamp(q[3], -1, 1));
        if (ang > 1.1) q = M.qslerp([0, 0, 0, 1], q, 1.1 / ang);
        E[b.head] = q;
        this.fk([0, bob, 0]);
      }
      for (let j = 0; j < this.n; j++) {
        M.add(p.pos, M.qrot(qy, M.scale(this.mp[j], sc)), this.wp[j]);
        M.qmul(qy, this.mq[j], this.wq[j]);
        M.m4compose(this.wp[j], this.wq[j], sc, this.tmp);
        M.m4mul(this.tmp, this.tpl.ibm.subarray(j * 16, j * 16 + 16), this.bones.subarray(j * 16, j * 16 + 16));
      }
      return this.bones;
    }
    headPos(o = [0, 0, 0]) { return M.copy(this.wp[this.b.head >= 0 ? this.b.head : 0], o); }
  }

  // ---------- the disguise: drives a Gorilla Tag body exactly like a player's hands would
  class Puppet {
    constructor(world) {
      this.w = world;
      this.loco = new V.Loco(world, { jumpMul: 1.15 });
      this.loco.eyeH = 1.58 + Math.random() * 0.08; this.loco.frozen = false;
      this.headL = [0, this.loco.eyeH, 0]; this.headQL = [0, 0, 0, 1];
      this.hands = [{ pos: [-0.25, 0.8, -0.15], ok: true }, { pos: [0.25, 0.8, -0.15], ok: true }];
      this.gripQ = [[0, 0, 0, 1], [0, 0, 0, 1]];
      this.fingers = [[1, 1, 1], [1, 1, 1]];
      this.phase = 0; this.t = 0; this.lookYaw = 0; this.lookPitch = 0; this.sacc = [0, 0]; this.saccT = 0; this.jumpT = 0; this.stuck = 0; this.speed = 0;
      this.fidget = [0, 0]; this.fidgetT = 0;
    }
    spawn(x, z, yaw) { this.loco.spawn(x, z, yaw, this.headL); }
    // goal: world point or null; run 0..1; look: world point or null; talk: 0..1 loudness of its own voice
    update(dt, goal, run, look, talk) {
      const L = this.loco;
      this.t += dt;
      const head = L.headW;
      // desired heading and speed
      let speed = 0, want = null;
      if (goal) {
        const dx = goal[0] - head[0], dz = goal[2] - head[2], d = Math.hypot(dx, dz);
        if (d > 0.6) { want = Math.atan2(-dx, -dz); speed = M.clamp(run, 0, 1) * M.clamp((d - 0.6) / 2.5, 0.25, 1); }
      }
      // steer around trunks/rocks: test a little ahead at body height
      if (want !== null) {
        const probe = (a) => { const p = [head[0] - Math.sin(a) * 1.6, head[1] - 0.25, head[2] - Math.cos(a) * 1.6]; return !this.w.penetration(p, 0.35); };
        if (!probe(want)) { for (const o of [0.5, -0.5, 1.0, -1.0, 1.5, -1.5]) if (probe(want + o)) { want += o; break; } }
      }
      this.speed += (speed - this.speed) * Math.min(1, dt * 3);
      // turn the body toward where it wants to go (like a smooth turn), head leads
      if (want !== null) {
        const diff = M.angWrap(want - L.rigYaw);
        const step = M.clamp(diff, -2.6 * dt, 2.6 * dt) * (Math.abs(diff) > 0.15 ? 1 : 0.4);
        if (Math.abs(step) > 1e-4) L.turn(step, this.headL, true);
      }
      // stuck (pushing but not moving): jump
      const hs = Math.hypot(L.vel[0], L.vel[2]);
      this.stuck = this.speed > 0.4 && hs < 0.4 ? this.stuck + dt : 0;
      this.jumpT -= dt;
      if ((this.stuck > 0.8 || (this.speed > 0.8 && Math.random() < dt * 0.08)) && this.jumpT <= 0) { this.jumpT = 0.45; this.stuck = 0; }

      // hands: GTag strokes. Room-local space: forward is -Z, the ground sits at restLocalY.
      const gy = L.restLocalY;
      const sp = this.speed, f = 1.2 + 1.9 * sp;
      this.phase += dt * f;
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1, hp = this.hands[i].pos;
        let x = side * (0.27 + 0.05 * sp), y, z;
        if (this.jumpT > 0) { // both hands slam down and back, then fling
          const q = 1 - this.jumpT / 0.45;
          if (q < 0.55) { z = -0.35 + q * 1.1; y = gy - 0.04 - q * 0.6; } else { z = 0.25; y = gy + 0.55; }
        } else if (sp > 0.08) {
          const ph = (this.phase + i * 0.5) % 1;
          if (ph < 0.5) { const u = ph / 0.5; z = -0.5 - 0.15 * sp + u * (0.75 + 0.2 * sp); y = gy - 0.05; }
          else { const u = (ph - 0.5) / 0.5; z = 0.25 + 0.05 * sp - u * (0.75 + 0.2 * sp); y = gy + 0.04 + Math.sin(u * Math.PI) * (0.25 + 0.15 * sp); }
        } else {
          // idle: knuckles resting on the ground, now and then a hand lifts or scratches
          this.fidgetT -= dt;
          if (this.fidgetT <= 0) { this.fidgetT = rand(1.5, 5); this.fidget = [Math.random() < 0.3 ? rand(0.15, 0.6) : 0, Math.random() < 0.25 ? rand(0.15, 0.6) : 0]; }
          const lift = this.fidget[i];
          z = -0.18 + 0.03 * Math.sin(this.t * 0.7 + i); y = gy + 0.02 + lift; x += 0.02 * Math.sin(this.t * 0.9 + i * 2);
          if (talk > 0.02 && i === 1) { y = gy + 0.45 + talk * 0.4; z = -0.3; } // talks with its hand like people do
        }
        // smooth so a hand never teleports
        const k = Math.min(1, dt * (this.jumpT > 0 ? 30 : 18));
        hp[0] += (x - hp[0]) * k; hp[1] += (y - hp[1]) * k; hp[2] += (z - hp[2]) * k;
        this.gripQ[i] = sp > 0.08 && hp[1] > gy + 0.1 ? M.qaxis([1, 0, 0], -0.6) : [0, 0, 0, 1];
        const fist = hp[1] < gy + 0.08 ? 1 : 0.35;
        this.fingers[i] = [fist, fist, fist];
      }
      // head: crouch and lean when running, bob, look at things
      const bobv = Math.sin(this.phase * Math.PI * 2) * 0.025 * sp;
      this.headL[0] = 0.03 * Math.sin(this.t * 0.37);
      this.headL[1] = L.eyeH - 0.15 * sp + bobv + 0.01 * Math.sin(this.t * 1.3);
      this.headL[2] = -0.12 * sp + 0.02 * Math.sin(this.t * 0.29);
      let ly = 0, lp = -0.1;
      if (look) {
        const d = M.sub(look, head), yawW = Math.atan2(-d[0], -d[2]);
        ly = M.clamp(M.angWrap(yawW - L.rigYaw), -1.3, 1.3);
        lp = Math.asin(M.clamp(d[1] / (M.len(d) || 1), -1, 1));
      }
      this.saccT -= dt;
      if (this.saccT <= 0) { this.saccT = rand(0.4, 2.2); this.sacc = [(Math.random() - 0.5) * 0.18, (Math.random() - 0.5) * 0.1]; }
      this.lookYaw += (ly + this.sacc[0] - this.lookYaw) * Math.min(1, dt * 6);
      this.lookPitch += (lp + this.sacc[1] + (talk > 0.02 ? Math.sin(this.t * 11) * talk * 0.25 : 0) - this.lookPitch) * Math.min(1, dt * 7);
      this.headQL = M.qmul(M.qmul(M.qyaw(this.lookYaw), M.qaxis([1, 0, 0], M.clamp(this.lookPitch, -1.1, 0.9))), M.qaxis([0, 0, 1], 0.04 * Math.sin(this.t * 0.5)));
      L.update(dt, this.headL, this.hands);
    }
    // world pose for drawing and sending
    out() {
      const L = this.loco;
      return {
        head: M.copy(L.headW), headQ: L.toWorldQ(this.headQL),
        hands: [0, 1].map((i) => ({ pos: M.copy(L.handW[i]), q: L.toWorldQ(this.gripQ[i]) })),
        fingers: this.fingers.map((f) => f.slice()), scale: 0,
      };
    }
  }

  // ---------- the brain (runs on one player's headset, everyone else follows its broadcast)
  class MimicBrain {
    constructor(world, lines) {
      this.w = world; this.lines = lines;
      this.byId = Object.fromEntries(lines.map((l) => [l.id, l]));
      this.state = 'dormant'; this.timer = rand(200, 280);
      this.lineSeq = 0; this.killSeq = 0; this.line = null; this.queue = [];
      this.grudge = {};
      this.reset();
    }
    reset() {
      this.age = 0; this.strikes = {}; this.accused = {}; this.hits = {}; this.stare = {}; this.stares = {}; this.greeted = {};
      this.cool = {}; this.recent = []; this.pendingReveal = null; this.target = null; this.buddy = null; this.waitUntil = 0;
      this.lastLineEnd = 0; this.nextChatter = rand(18, 35); this.lookAway = null; this.followUntil = 0; this.unseen = {};
      this.expect = null; this.lastHeard = {}; this.arrived = false; this.prevD = {}; this.away = {}; this.invited = false; this.chaseLine = false; this.refuseUntil = 0;
    }
    durOf(id) { const l = this.byId[id]; return (l && l.dur) || 1.4; }

    // pick a line from tags, never the same one twice in a row
    choose(tags) {
      const pool = this.lines.filter((l) => tags.some((t) => l.tags.includes(t)) && !this.recent.includes(l.id));
      const list = pool.length ? pool : this.lines.filter((l) => tags.some((t) => l.tags.includes(t)));
      return list.length ? pick(list).id : null;
    }
    // weighted pick between named lines ({ yeah: 0.6, okay: 0.4 }), going easy on ones it just said
    weigh(opts) {
      const ids = Object.keys(opts).filter((k) => this.byId[k]);
      const w = ids.map((k) => opts[k] * (this.recent.includes(k) ? 0.15 : 1));
      let r = Math.random() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < ids.length; i++) { r -= w[i]; if (r <= 0) return ids[i]; }
      return ids[ids.length - 1] || null;
    }
    say(idOrTags, now, delay = 0, prio = 1) {
      const id = Array.isArray(idOrTags) ? this.choose(idOrTags) : typeof idOrTags === 'object' && idOrTags ? this.weigh(idOrTags) : idOrTags;
      if (!id || !this.byId[id]) return;
      if (this.queue.length && prio <= 1) return; // already about to say something
      this.queue.push({ id, at: now + delay * 1000, prio });
      this.queue.sort((a, b) => b.prio - a.prio);
    }
    // start saying a line right now (and remember what answer it is waiting for)
    speakNow(id, now) {
      if (!this.byId[id]) return;
      this.line = { id, seq: ++this.lineSeq, start: now, end: now + this.durOf(id) * 1000 };
      this.recent.push(id); if (this.recent.length > 5) this.recent.shift();
      this.nextChatter = this.age + rand(20, 45);
      const ex = this.byId[id].expect;
      this.expect = ex ? { kind: ex, from: now + 250, end: this.line.end, until: this.line.end + 7000, done: false } : null;
      if (id === 'wanna_hop') this.invited = true;
    }
    // the payoff to "so guess what": usually nonsense, sometimes it just forgot
    punchline(now, delay) {
      const o = { i_forgot: 0.2, rory: 0.12, pickle: 0.14, claudes_plan: 0.12, le_gilla: 0.12, i_cant_code: 0.15, i_dont_know: 0.06 };
      if (!this.invited) o.wanna_hop = 0.09;
      this.say(o, now, delay, 2);
    }
    canTalk(now, players) { return !this.line && now - this.lastLineEnd > 400 && !players.some((p) => p.talking); }
    cooled(key, now, sec) { if ((this.cool[key] || 0) > now) return false; this.cool[key] = now + sec * 1000; return true; }

    update(dt, now, players) {
      this.now = now;
      // the line it is saying
      if (this.line && now > this.line.end) { this.lastLineEnd = now; this.line = null; }
      for (const p of players) for (const ev of p.events) this.hear(p, ev, now, players);
      if (this.state === 'dormant') {
        if (players.length) this.timer -= dt;
        if (this.timer <= 0 && players.length) this.spawn(players, now);
      } else if (this.state === 'disguise') this.mingle(dt, now, players);
      else if (this.state === 'reveal') this.revealing(dt, now, players);
      else if (this.state === 'chase') this.chase(dt, now, players);
      else if (this.state === 'kill') this.killing(dt, now, players);
      // speak queued lines when nobody is talking
      if (this.queue.length && this.state !== 'dormant' && this.state !== 'chase' && this.state !== 'kill') {
        const q = this.queue[0];
        if (now >= q.at && (this.state !== 'disguise' || this.age > 2.5) && (this.canTalk(now, players) || q.prio > 2)) {
          this.queue.shift();
          this.speakNow(q.id, now);
        }
      }
      // waiting for an answer that never came
      const ex = this.expect;
      if (ex && this.state === 'disguise' && !this.line && !this.queue.length) {
        const quiet = now - ex.end;
        if (ex.kind === 'guess' && quiet > 3000 && this.canTalk(now, players)) { this.expect = null; this.punchline(now, 0); }
        else if ((ex.kind === 'greet' || ex.kind === 'talk' || ex.kind === 'invite') && quiet > 6500) {
          this.expect = null;
          const mh = this.myHead();
          const near = players.some((p) => M.dist(p.head, mh) < 8);
          // ignored: "...hello?"
          if (near && Math.random() < 0.4 && this.cooled('ignored', now, 45)) this.say('hello', now, 0, 1);
        } else if (now > ex.until) this.expect = null;
      }
    }

    // ----- appearing: out of sight, a little way off, then it walks in like someone who just joined
    spawn(players, now) {
      this.reset();
      const names = players.map((p) => p.name);
      this.name = players.length === 1 ? players[0].name : pick(players.filter((p) => !p.local).map((p) => p.name).concat(names));
      const c = players.reduce((a, p) => M.add(a, p.head), [0, 0, 0]).map((v) => v / players.length);
      let best = null, bestScore = -1e9;
      for (let k = 0; k < 40; k++) {
        const a = Math.random() * Math.PI * 2, r = rand(26, 42);
        const x = c[0] + Math.cos(a) * r, z = c[2] + Math.sin(a) * r;
        if (Math.hypot(x, z) > this.w.WALL - 6) continue;
        const pt = [x, this.w.heightAt(x, z) + 0.8, z];
        if (this.w.penetration(pt, 0.6)) continue;
        let score = 0;
        for (const p of players) {
          const d = M.norm(M.sub(pt, p.head)), f = M.qrot(p.headQ, [0, 0, -1]);
          score -= Math.max(0, M.dot(d, f)) * 10; // nobody should see it pop in
        }
        // hiding behind a tree is best
        for (const p of players) if (this.w.sphereCast(p.head, pt, 0.3).hit) score += 4;
        if (score > bestScore) { bestScore = score; best = pt; }
      }
      if (!best) best = [c[0] + 35, this.w.heightAt(c[0] + 35, c[2]) + 0.8, c[2]];
      this.puppet = new Puppet(this.w);
      const toC = Math.atan2(-(c[0] - best[0]), -(c[2] - best[2]));
      this.puppet.spawn(best[0], best[2], toC);
      this.state = 'disguise';
      // grudges from insults said while it was gone
      for (const [id, g] of Object.entries(this.grudge)) this.strikes[id] = Math.min(1, g);
      this.grudge = {};
    }

    gaze(p, point, cosMin) { const d = M.norm(M.sub(point, p.head)), f = M.qrot(p.headQ, [0, 0, -1]); return M.dot(d, f) > cosMin; }
    myHead() { return this.state === 'disguise' && this.puppet ? this.puppet.loco.headW : this.monster ? M.add(this.monster.pos, [0, 1.9, 0]) : [0, -999, 0]; }

    // ----- hearing
    hear(p, ev, now, players) {
      const sev = ev.sev || 0, I = new Set(ev.intents || []);
      if (this.state === 'dormant') {
        // it heard that. it will come back sooner, and it will remember who said it
        if (sev > 0) { this.grudge[p.id] = (this.grudge[p.id] || 0) + sev; this.timer = Math.max(10, this.timer - 45 * sev); }
        return;
      }
      if (this.state !== 'disguise') return;
      const mh = this.myHead(), dist = M.dist(mh, p.head);
      if (dist > 45) return;
      if (dist < 25) this.lastHeard[p.id] = now;
      const solo = players.length === 1;
      const addressed = solo ? dist < 25 : dist < 5 || (dist < 14 && this.gaze(p, mh, 0.88)) || I.has('name');
      const reply = rand(0.45, 1.2);
      if (addressed) this.lastAddr = { id: p.id, t: now };
      const S = (o, prio = 2, d = reply) => this.say(o, now, d, prio);
      // disrespect
      if (sev >= 2) { if (Math.random() < 0.4) S('i_hate_you', 3, 0.3); this.reveal(p, now, 'insult', !!this.queue.length); return; }
      if (sev === 1 || (ev.peak > 0.3 && ev.dur > 0.6 && addressed && I.size === 1 && I.has('speech'))) {
        this.strikes[p.id] = (this.strikes[p.id] || 0) + 1;
        if (this.strikes[p.id] >= 2) { if (Math.random() < 0.5) S(['rude'], 3, 0.25); this.reveal(p, now, 'insult', !!this.queue.length); }
        else if (I.has('leave')) { S({ i_dont_want_to: 0.7, why: 0.3 }); this.refuseUntil = now + 15000; }
        else S({ what_did_i_do: 0.35, why: 0.2, shut_up: 0.25, i_hate_you: 0.2 });
        return;
      }
      // being called out
      if (I.has('accuse')) {
        if (!addressed && Math.random() < 0.5) { S({ one_of_us: 0.5, i_know: 0.25, yeah: 0.25 }); return; }
        const n = (this.accused[p.id] = (this.accused[p.id] || 0) + 1);
        if (n === 1) S({ not_mimic: 0.35, what_did_i_do: 0.2, what_do_you_mean: 0.15, no: 0.15, one_of_us: 0.15 });
        else if (n === 2) S({ not_mimic: 0.3, one_of_us: 0.25, why: 0.2, i_cant_answer_that: 0.25 });
        else { S('i_know'); if (dist < 12) this.pendingReveal = { id: p.id, why: 'found out' }; }
        return;
      }
      // things it has its own strange answer for
      if (I.has('pickle')) return S('pickle');
      if (I.has('rory')) return S('rory');
      if (I.has('claude')) return S('claudes_plan');
      if (I.has('code')) return S('i_cant_code');
      if (I.has('games') && !this.invited && Math.random() < 0.7) return S('wanna_hop');
      if (I.has('gilla') && Math.random() < 0.6) return S('le_gilla');
      // carrying on a conversation it started
      const ex = this.expect;
      if (ex && now > ex.from && now < ex.until && (addressed || dist < 12) && this.followUp(ex, p, I, now, reply)) { this.expect = null; return; }
      if (!addressed) { if (Math.random() < 0.12 && this.cooled('chime', now, 25)) S(Math.random() < 0.3 ? ['random'] : { thats_crazy: 0.4, oh: 0.2, yeah: 0.2, i_know: 0.2 }, 1, reply + 0.5); return; }
      this.expect = null;
      if (I.has('sorry')) return S({ okay: 0.55, alright: 0.45 });
      if (I.has('howareyou')) return S({ im_fine: 0.72, i_dont_know: 0.14, i_cant_answer_that: 0.14 });
      if (I.has('hear')) return S({ yeah: 0.45, yes: 0.35, hello: 0.2 });
      if (I.has('greet')) {
        const first = !this.greeted[p.id]; this.greeted[p.id] = 1;
        return S(first ? { hello: 0.35, hey: 0.3, lets_talk: 0.25, oh: 0.1 } : { oh: 0.4, hey: 0.35, yeah: 0.25 });
      }
      if (I.has('prove')) return S({ i_cant_answer_that: 0.45, what_do_you_mean: 0.3, why: 0.25 });
      if (I.has('identity')) return S({ i_forgot: 0.35, what: 0.2, i_cant_answer_that: 0.25, what_do_you_mean: 0.2 });
      if (I.has('leave')) { S({ i_dont_want_to: 0.6, why: 0.25, no: 0.15 }); this.refuseUntil = now + 15000; return; }
      if (I.has('where')) {
        if (dist > 8) { S({ im_coming: 0.55, come_here: 0.45 }); if (Math.random() < 0.6) { this.buddy = p.id; this.followUntil = now + 15000; } }
        else S({ what: 0.4, oh: 0.3, i_dont_know: 0.3 });
        return;
      }
      if (I.has('command')) {
        const r = Math.random();
        if (r < 0.12) { S('i_dont_want_to'); this.refuseUntil = now + 10000; return; }
        if (r < 0.2) S('why'); else if (dist > 10) S({ hold_on: 0.5, im_coming: 0.5 }); else S({ okay: 0.4, alright: 0.35, im_coming: 0.25 });
        this.buddy = p.id; this.followUntil = now + 20000; this.refuseUntil = 0;
        return;
      }
      if (I.has('wait')) { S({ okay: 0.45, alright: 0.4, hold_on: 0.15 }); this.waitUntil = now + 6000; return; }
      if (I.has('look')) { S({ what_is_that: 0.45, i_dont_know: 0.25, what: 0.3 }); this.lookAway = { until: now + 2500, dir: Math.random() * 6.28 }; return; }
      if (I.has('doing')) return S({ i_dont_know: 0.5, oh: 0.2, im_fine: 0.15, i_cant_answer_that: 0.15 });
      if (I.has('mean')) return S({ i_dont_know: 0.4, i_forgot: 0.3, i_cant_answer_that: 0.3 });
      if (I.has('bye')) return S({ wait_for_me: 0.4, hold_on: 0.25, why: 0.2, no: 0.15 });
      if (I.has('laugh')) return S({ pranked: 0.2, thats_crazy: 0.25, oh: 0.3, yeah: 0.25 });
      if (I.has('name')) return S({ what: 0.5, yeah: 0.3, yes: 0.2 });
      if (I.has('why')) return S({ i_dont_know: 0.5, i_cant_answer_that: 0.3, i_forgot: 0.2 });
      if (I.has('ynq')) return S({ yeah: 0.24, yes: 0.16, no: 0.18, nah: 0.14, i_dont_know: 0.18, i_cant_answer_that: 0.1 });
      if (I.has('question')) return S({ i_dont_know: 0.4, i_forgot: 0.25, what_do_you_mean: 0.25, i_cant_answer_that: 0.1 });
      if (I.has('yes')) { if (Math.random() < 0.45) S({ yeah: 0.35, okay: 0.35, alright: 0.3 }); return; }
      if (I.has('no')) { if (Math.random() < 0.45) S({ why: 0.4, oh: 0.3, okay: 0.3 }); return; }
      if (I.has('ack')) { if (Math.random() < 0.5) S(['ack']); return; }
      // just talking (or words not understood): answer most of the time, sometimes with nonsense
      if (Math.random() < 0.72) S(Math.random() < 0.12 ? ['random'] : { thats_crazy: 0.2, yeah: 0.17, oh: 0.15, okay: 0.1, what: 0.1, i_dont_know: 0.1, what_do_you_mean: 0.09, i_know: 0.09 });
    }

    // what it says next, given what it just said and what you answered
    followUp(ex, p, I, now, reply) {
      const S = (o) => this.say(o, now, reply, 2);
      const said = I.size > 0;
      // a clear request of its own always gets its own answer
      const strong = ['leave', 'howareyou', 'identity', 'where', 'command', 'wait', 'look', 'hear', 'prove', 'bye', 'doing', 'mean', 'greet', 'sorry'].some((k) => I.has(k));
      switch (ex.kind) {
        case 'guess': // "so guess what" - whatever you say, here it comes
          if (I.has('no')) { S({ okay: 0.4, oh: 0.3, why: 0.3 }); return true; }
          if (strong && !I.has('prompt')) return false;
          this.punchline(now, reply); return true;
        case 'invite': // "wanna hop on gilla or lethal ape after this?"
          if (I.has('yes')) { S({ alright: 0.4, yeah: 0.35, okay: 0.25 }); return true; }
          if (I.has('no')) { S({ why: 0.55, okay: 0.25, oh: 0.2 }); return true; }
          if (strong) return false;
          if (I.has('why') || I.has('question') || I.has('prompt')) { S({ i_dont_know: 0.5, what_do_you_mean: 0.2, i_forgot: 0.3 }); return true; }
          return false;
        case 'talk': // "let's talk"
          if (I.has('no')) { S({ why: 0.5, oh: 0.3, okay: 0.2 }); return true; }
          if (strong) return false;
          if (said) { S(Math.random() < 0.65 ? 'so_guess_what' : { oh: 0.4, okay: 0.3, yeah: 0.3 }); return true; }
          return false;
        case 'greet': // it said hi first
          if (strong && !I.has('greet') && !I.has('hear')) return false;
          if (I.has('greet') || I.has('hear') || I.has('yes') || I.has('speech')) {
            this.greeted[p.id] = 1;
            if (Math.random() < 0.45) S(Math.random() < 0.55 ? 'so_guess_what' : 'lets_talk');
            return true;
          }
          return false;
        case 'where': // "where are you?" - you answered, so it comes to you
          if (strong && !I.has('command') && !I.has('where')) return false;
          if (said) { S({ im_coming: 0.6, hold_on: 0.15, oh: 0.25 }); this.buddy = p.id; this.followUntil = now + 15000; return true; }
          return false;
        case 'notice': // "what is that?"
          if (I.has('question') || I.has('prompt') || I.has('where') || I.has('look')) { S({ i_dont_know: 0.55, what_do_you_mean: 0.15, oh: 0.15, i_forgot: 0.15 }); return true; }
          if (I.has('no')) { S({ okay: 0.5, oh: 0.5 }); return true; }
          return false;
        case 'asked': // it said "what?" and you explained
          if (I.has('sorry')) { S({ okay: 0.55, alright: 0.45 }); return true; }
          if (strong || I.has('question')) return false;
          if (said) { S({ oh: 0.3, okay: 0.25, thats_crazy: 0.25, i_dont_know: 0.2 }); return true; }
          return false;
        case 'accuse': // "I think one of us might be the mimic"
          if (strong) return false;
          if (I.has('question') || I.has('prompt')) { S({ i_dont_know: 0.45, i_cant_answer_that: 0.3, what_do_you_mean: 0.25 }); return true; }
          if (I.has('yes')) { S({ i_know: 0.6, yeah: 0.4 }); return true; }
          if (I.has('no')) { S({ okay: 0.4, what_do_you_mean: 0.3, i_dont_know: 0.3 }); return true; }
          return false;
      }
      return false;
    }

    // ----- disguised: acting like a player
    mingle(dt, now, players) {
      this.age += dt;
      const P = this.puppet, mh = P.loco.headW;
      const info = players.map((p) => ({ p, d: M.dist(p.head, mh), looking: this.gaze(p, mh, 0.9) }));
      info.sort((a, b) => a.d - b.d);
      const nearest = info[0];
      // who to stick with
      let buddy = info.find((x) => x.p.id === this.buddy) || nearest;
      if (!buddy) return;
      if (now > this.followUntil && Math.random() < dt * 0.03 && info.length > 1) this.buddy = pick(info).p.id;
      const alone = (x) => !players.some((o) => o !== x.p && M.dist(o.head, x.p.head) < 14);

      // staring
      for (const x of info) {
        // looking at someone you are talking with is not staring
        const chatting = x.p.talking || now - (this.lastHeard[x.p.id] || -1e9) < 9000 || this.line || now - this.lastLineEnd < 4000;
        if (x.looking && x.d < 9 && !chatting) this.stare[x.p.id] = (this.stare[x.p.id] || 0) + dt; else this.stare[x.p.id] = Math.max(0, (this.stare[x.p.id] || 0) - dt * 2);
        if (this.stare[x.p.id] > 5 && this.cooled('stare' + x.p.id, now, 18)) {
          this.stares[x.p.id] = (this.stares[x.p.id] || 0) + 1;
          this.say(this.stares[x.p.id] >= 2 ? { what: 0.4, i_know: 0.35, why: 0.25 } : 'what', now, 0.2, 2);
          if (this.stares[x.p.id] >= 3 && alone(x)) this.pendingReveal = { id: x.p.id, why: 'stared' };
        }
      }
      // being hit
      const chest = M.add(mh, [0, -0.35, 0]);
      for (const x of info) {
        if (x.d > 3) continue;
        for (const h of x.p.hands) {
          if ((M.dist(h, mh) < 0.32 || M.dist(h, chest) < 0.4) && (x.p.handSpeed || 0) > 1.5 && this.cooled('hit' + x.p.id, now, 0.8)) {
            const n = (this.hits[x.p.id] = (this.hits[x.p.id] || 0) + 1);
            if (n === 1) this.say({ what: 0.45, what_did_i_do: 0.35, why: 0.2 }, now, 0.15, 2);
            else if (n === 2) this.say({ shut_up: 0.35, what_did_i_do: 0.35, i_hate_you: 0.3 }, now, 0.15, 2);
            else this.reveal(x.p, now, 'hit');
          }
        }
      }
      if (this.state !== 'disguise') return;
      // walking up to people like someone who just joined: "hey"
      if (!this.arrived && nearest.d < 7 && this.age > 2.5) {
        this.arrived = true;
        if (Math.random() < 0.6) this.say({ hey: 0.5, hello: 0.5 }, now, rand(0.2, 0.8), 1);
      }
      // someone running away from it
      for (const x of info) {
        // their own movement away from it (not the gap growing because it walked off)
        const prev = this.prevD[x.p.id]; this.prevD[x.p.id] = x.p.head.slice();
        if (!prev || dt <= 0) continue;
        const v = M.scale(M.sub(x.p.head, prev), 1 / dt), out = M.norm(M.sub(x.p.head, mh));
        const rate = v[0] * out[0] + v[2] * out[2];
        this.away[x.p.id] = x.d < 16 && rate > 3 ? (this.away[x.p.id] || 0) + dt : Math.max(0, (this.away[x.p.id] || 0) - dt * 2);
        if (this.away[x.p.id] > 0.6 && this.age > 6 && this.cooled('run' + x.p.id, now, 35)) {
          this.say('why_running', now, 0.15, 2);
          this.buddy = x.p.id; this.followUntil = now + 8000; this.refuseUntil = 0;
        }
      }
      // falling behind / losing people
      if (buddy.d > 14 && buddy.d < 32 && this.cooled('follow', now, 25)) this.say('wait_for_me', now, 0.3, 1);
      if (buddy.d >= 32 && this.cooled('lost', now, 30)) this.say('where_are_you', now, 0.3, 1);
      if (buddy.d > 9 && buddy.d < 18 && alone(buddy) && !buddy.looking && this.cooled('lure', now, 40) && Math.random() < 0.5) this.say('come_here', now, 0.4, 1);
      // chatter when it is quiet
      if (this.age > this.nextChatter && this.canTalk(now, players)) {
        const r = Math.random();
        if (r < 0.24) this.say(['random'], now, 0, 1);
        else if (r < 0.4) this.say('so_guess_what', now, 0, 1);
        else if (r < 0.46 && !this.invited) this.say('wanna_hop', now, 0, 1);
        else if (r < 0.58 && players.length > 1) this.say('one_of_us', now, 0, 1);
        else if (r < 0.7) { this.say('what_is_that', now, 0, 1); this.lookAway = { until: now + 2500, dir: Math.random() * 6.28 }; }
        else if (r < 0.8) this.say('lets_talk', now, 0, 1);
        else this.say({ oh: 0.3, i_dont_know: 0.25, yeah: 0.2, okay: 0.25 }, now, 0, 1);
        this.nextChatter = this.age + rand(22, 48);
      }
      // the right moment: someone on their own, close by, looking away
      for (const x of info) this.unseen[x.p.id] = this.gaze(x.p, mh, 0.5) ? 0 : (this.unseen[x.p.id] || 0) + dt;
      if (this.age > 45 && !this.pendingReveal) {
        for (const x of info) if (x.d < 6 && this.unseen[x.p.id] > 4 && alone(x) && Math.random() < dt * 0.035) { this.pendingReveal = { id: x.p.id, why: 'ambush' }; break; }
      }
      // out of patience
      if (this.age > 120) this.pendingReveal = this.pendingReveal || { id: nearest.p.id, why: 'impatient' };
      if (this.pendingReveal && !this.line && !this.queue.length) {
        const t = players.find((p) => p.id === this.pendingReveal.id) || nearest.p;
        this.reveal(t, now, this.pendingReveal.why);
        return;
      }
      // move: stay a few metres from the buddy, run if they get away, stop when asked to wait
      let goal = null, run = 0;
      const bd = buddy.d;
      if (now < this.waitUntil) goal = null;
      else if (bd < 1.6) { goal = M.addScaled(mh, M.norm(M.sub(mh, buddy.p.head)), 2); run = 0.3; } // personal space
      else if (bd > 4.5 || ((now < this.followUntil || now < this.refuseUntil) && bd > 2.2)) {
        const dir = M.norm(M.sub(mh, buddy.p.head));
        goal = M.addScaled(buddy.p.head, dir, now < this.followUntil ? 1.8 : 3.0);
        run = bd > 12 ? 1 : bd > 7 ? 0.7 : 0.35;
      } else if (Math.random() < dt * 0.16) {
        // shuffle around near them like a bored player: a few steps to a new spot, sometimes a hop
        const a = Math.atan2(mh[0] - buddy.p.head[0], mh[2] - buddy.p.head[2]) + rand(-0.8, 0.8), r = rand(2.4, 4.2);
        this.wander = { until: now + rand(1.5, 3.5), to: [buddy.p.head[0] + Math.sin(a) * r, mh[1], buddy.p.head[2] + Math.cos(a) * r] };
        if (Math.random() < 0.15 && bd > 3) P.jumpT = 0.45;
      }
      if (!goal && this.wander && now < this.wander.until) { goal = this.wander.to; run = 0.2; }
      // look at whoever is talking, otherwise its buddy, sometimes at nothing at all
      let look = buddy.p.head;
      const talker = info.find((x) => x.p.talking && x.d < 25);
      if (talker) look = talker.p.head;
      if (this.lookAway && now < this.lookAway.until) look = M.add(mh, [-Math.sin(this.lookAway.dir) * 10, 0.5, -Math.cos(this.lookAway.dir) * 10]);
      P.update(dt, goal, run, look, this.voice || 0);
    }

    reveal(p, now, why, afterLine) {
      if (this.state !== 'disguise') return;
      this.state = 'reveal'; this.target = p.id; this.why = why; this.rt = afterLine ? -this.durOf((this.queue[0] || {}).id || 'oh') : 0;
      this.pendingReveal = null;
    }
    revealing(dt, now, players) {
      this.rt += dt;
      const P = this.puppet;
      const t = players.find((p) => p.id === this.target) || players[0];
      if (this.rt < 0.9) { if (t) P.update(dt, null, 0, t.head, 0); this.twitch = Math.max(0, this.rt) / 0.9; return; }
      if (!this.monster) {
        // the disguise comes off: same spot, the real thing
        const h = P.loco.headW;
        this.monster = { pos: [h[0], this.w.heightAt(h[0], h[2]), h[2]], yaw: P.loco.rigYaw, vel: [0, 0, 0], phase: 0, run: 0, climb: 0, lunge: 0, t: 0 };
        this.queue.length = 0; this.line = null;
        this.screechSeq = (this.screechSeq || 0) + 1;
      }
      const m = this.monster; m.t += dt;
      if (t) m.yaw = Math.atan2(t.head[0] - m.pos[0], t.head[2] - m.pos[2]);
      if (this.rt > 1.6) { this.state = 'chase'; this.chaseT = 0; }
    }
    chase(dt, now, players) {
      const m = this.monster; m.t += dt; this.chaseT += dt;
      let t = players.find((p) => p.id === this.target);
      if (!t) { t = players.slice().sort((a, b) => M.dist(a.head, m.pos) - M.dist(b.head, m.pos))[0]; if (t) this.target = t.id; }
      if (!t) return this.vanish(now);
      const dx = t.head[0] - m.pos[0], dz = t.head[2] - m.pos[2], dh = Math.hypot(dx, dz);
      const ground = this.w.heightAt(m.pos[0], m.pos[2]);
      const want = Math.atan2(dx, dz);
      m.yaw += M.angWrap(want - m.yaw) * Math.min(1, dt * 14);
      // unescapable on purpose: always far faster than you, and faster still the faster you go
      const top = Math.max(17, (t.speed || 0) * 1.6 + 8) + Math.min(4, this.chaseT * 0.5);
      const acc = Math.min(1, dt * 6);
      const sp = dh > 1.2 ? top : 4;
      m.vel[0] += (Math.sin(m.yaw) * sp - m.vel[0]) * acc; m.vel[2] += (Math.cos(m.yaw) * sp - m.vel[2]) * acc;
      m.pos[0] += m.vel[0] * dt; m.pos[2] += m.vel[2] * dt;
      // around trunks and rocks
      const body = [m.pos[0], m.pos[1] + 1.1, m.pos[2]];
      const push = this.w.pushOut(body, 0.42);
      // never stuck behind a trunk: slide round it, never back
      if (M.dot([push[0], 0, push[2]], [Math.sin(want), 0, Math.cos(want)]) < -0.01) { const side = Math.sign(M.angWrap(want - Math.atan2(push[0], push[2]))) || 1; m.pos[0] += Math.cos(want) * side * top * dt * 0.5; m.pos[2] -= Math.sin(want) * side * top * dt * 0.5; }
      m.pos[0] += push[0]; m.pos[2] += push[2];
      // climbing after someone up a tree
      const above = t.head[1] - this.w.heightAt(t.head[0], t.head[2]);
      const climbing = above > 1.9 && dh < 3.5;
      m.climb += ((climbing ? 1 : 0) - m.climb) * Math.min(1, dt * 8);
      const g2 = this.w.heightAt(m.pos[0], m.pos[2]);
      const wantY = climbing ? Math.max(g2, t.head[1] - 1.8) : g2;
      m.pos[1] += (wantY - m.pos[1]) * Math.min(1, dt * (climbing ? 7 : 12));
      void ground;
      const hs = Math.hypot(m.vel[0], m.vel[2]);
      m.run = M.clamp(hs / 6, 0, 1) * (1 - m.climb * 0.7);
      // longer strides as it speeds up (about 8 steps a second flat out)
      m.phase += dt * (0.8 + Math.min(hs, 7) * 0.3 + Math.max(0, hs - 7) * 0.12) * (1 + m.climb);
      m.lunge = M.clamp(1 - (M.dist(t.head, [m.pos[0], m.pos[1] + 1.8, m.pos[2]]) - 1) / 3, 0, 1);
      m.look = t.head;
      // caught
      const reach = M.dist(t.head, [m.pos[0], m.pos[1] + 1.8, m.pos[2]]);
      if (reach < 2.0 || (dh < 1.7 && Math.abs(t.head[1] - (m.pos[1] + 1.5)) < 2.4)) {
        this.kill = { id: t.id, seq: ++this.killSeq };
        this.state = 'kill'; this.killT = 0;
        return;
      }
      // it talks while it hunts you, once
      if (!this.chaseLine && this.chaseT > 2.2 && dh > 12 && !this.line) {
        this.chaseLine = true;
        const r = Math.random();
        if (r < 0.55) this.speakNow('why_running', now); else if (r < 0.8) this.speakNow('come_here', now);
      }
      // got away for long enough
      if (this.chaseT > 75) { this.vanish(now); this.speakNow('pranked', now); this.expect = null; }
    }
    // it lands on whoever it caught, then it is gone
    killing(dt, now, players) {
      const m = this.monster; this.killT += dt; m.t += dt;
      const t = players.find((p) => p.id === (this.kill && this.kill.id));
      if (t) {
        const dx = t.head[0] - m.pos[0], dz = t.head[2] - m.pos[2], d = Math.hypot(dx, dz) || 1;
        m.yaw = Math.atan2(dx, dz);
        const k = Math.min(1, dt * 14), stop = 0.55;
        if (d > stop) { m.pos[0] += dx / d * (d - stop) * k; m.pos[2] += dz / d * (d - stop) * k; }
        m.pos[1] += (Math.max(this.w.heightAt(m.pos[0], m.pos[2]), t.head[1] - 1.9) - m.pos[1]) * k;
        m.look = t.head;
      }
      m.vel = [0, 0, 0]; m.run *= 0.8; m.lunge = 1;
      if (this.killT > 0.45) this.vanish(now, true);
    }
    vanish(now, killed) {
      this.state = 'dormant'; this.timer = rand(200, 280); this.monster = null; this.puppet = null; this.twitch = 0; this.expect = null;
      if (!killed) this.goodbye = true;
      this.queue.length = 0;
    }

    // what to draw and send
    packet() {
      const o = { s: this.state[0], n: this.name || '' };
      if (this.state === 'disguise' || (this.state === 'reveal' && !this.monster)) { o.f = 'v'; o.v = this.puppet ? this.puppet.out() : null; o.tw = this.twitch || 0; }
      else if (this.monster) { const m = this.monster; o.f = 'm'; o.q = [m.pos[0], m.pos[1], m.pos[2], m.yaw, m.phase, m.run, m.climb, m.lunge, (m.look || m.pos)[0], (m.look || m.pos)[1], (m.look || m.pos)[2], this.state === 'reveal' ? 1 : 0]; }
      if (this.line) o.l = [this.line.id, this.line.seq];
      if (this.kill) o.k = [this.kill.id, this.kill.seq];
      o.sc = this.screechSeq || 0;
      return o;
    }
  }

  V.Interp = Interp;
  V.MonsterPose = MonsterPose;
  V.extractClip = extractClip;
  V.Puppet = Puppet;
  V.MimicBrain = MimicBrain;
})(globalThis.V || (globalThis.V = {}));
