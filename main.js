// Vorm - VR only. Black loading screen with a tree, then straight into the headset.
(function () {
  'use strict';
  const V = globalThis.V, M = V.m;
  const $ = (id) => document.getElementById(id);

  // ---------- settings (kept on this device)
  const DEFAULTS = { name: '', room: 'vorm', height: 0, eyeH: 0, turn: 'snap', handTilt: 0, arm: 1, vol: 0.8, vrRes: 0.8 };
  const S = Object.assign({}, DEFAULTS);
  try { Object.assign(S, JSON.parse(localStorage.getItem('vorm.settings') || '{}')); } catch (e) {}
  if (!S.name) S.name = 'ВОРМ' + ((Math.random() * 900 + 100) | 0);
  // a room code can ride on the link: .../index.html#myroom
  const hashRoom = (location.hash || '').replace('#', '');
  S.room = hashRoom ? V.cleanRoom(hashRoom) : 'vorm';
  const save = () => { try { localStorage.setItem('vorm.settings', JSON.stringify(S)); } catch (e) {} };

  const app = { S };
  const msg = (t) => { const el = $('msg'); el.textContent = t || ''; el.classList.toggle('hide', !t); };

  // ---------- the loading screen: one still tree on black
  function drawTree() {
    const c = $('tree'), x = c.getContext('2d'), W = c.width, H = c.height;
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    const r = M.rng(1987);
    x.strokeStyle = x.fillStyle = '#b9b2a2';
    x.lineCap = 'round';
    const leaves = [];
    const branch = (px, py, ang, len, w, depth) => {
      const ex = px + Math.cos(ang) * len, ey = py + Math.sin(ang) * len;
      x.lineWidth = w; x.beginPath(); x.moveTo(px, py);
      x.quadraticCurveTo((px + ex) / 2 + (r() - 0.5) * len * 0.25, (py + ey) / 2, ex, ey); x.stroke();
      if (depth <= 0 || len < 6) { leaves.push([ex, ey]); return; }
      const n = depth > 3 ? 2 : 2 + (r() < 0.5 ? 1 : 0);
      for (let i = 0; i < n; i++) branch(ex, ey, ang + (r() - 0.5) * 1.3 + (i - (n - 1) / 2) * 0.55, len * (0.66 + r() * 0.14), w * 0.66, depth - 1);
    };
    branch(W / 2, H * 0.92, -Math.PI / 2 + (r() - 0.5) * 0.06, H * 0.2, W * 0.032, 7);
    for (const [lx, ly] of leaves) { x.beginPath(); x.arc(lx, ly, 2.2 + r() * 3.2, 0, Math.PI * 2); x.fill(); }
    x.fillRect(W * 0.3, H * 0.92, W * 0.4, 2); // a strip of ground
  }

  async function loadRigBytes() {
    try {
      const r = await fetch('Vorm_Rig.glb', { cache: 'no-cache' });
      if (r.ok) { const b = await r.arrayBuffer(); if (new DataView(b).getUint32(0, true) === 0x46546c67) return b; }
    } catch (e) {}
    // fall back to the copy embedded in rig_data.js (used where .glb files cannot be served)
    if (!self.VORM_RIG_B64) {
      await new Promise((res) => { const s = document.createElement('script'); s.src = 'rig_data.js'; s.onload = res; s.onerror = res; document.head.appendChild(s); });
    }
    if (self.VORM_RIG_B64) return V.b64ToBuffer(self.VORM_RIG_B64);
    throw new Error('Could not load Vorm_Rig.glb');
  }

  async function boot() {
    drawTree();
    if (!navigator.xr) { msg('Vorm is VR only. Open this page in the Meta Quest browser.'); return; }
    let gfx;
    try { gfx = new V.GFX($('c')); } catch (e) { msg('This browser cannot run WebGL2.'); return; }
    let tpl;
    try { tpl = V.buildRig(await loadRigBytes()); V.analyseHands(tpl); } catch (e) { msg('The rig failed to load.'); return; }
    await new Promise((r) => setTimeout(r, 20));
    const world = V.buildWorld(1987);
    const scene = new V.Scene(gfx, world, tpl);
    await scene.ready;
    Object.assign(app, { gfx, world, scene, tpl });
    await loadMimic();
    app.localRig = new V.RigPose(tpl);
    app.localRig.setHandTilt(S.handTilt);
    app.loco = new V.Loco(world);
    if (S.eyeH) app.loco.eyeH = S.eyeH;
    app.loco.heightOffset = S.height; app.loco.armScale = S.arm;
    app.sound = new V.Sound(); app.sound.vol = S.vol;
    app.panel = new V.Panel(gfx, app);
    app.hud = new V.Hud(gfx);
    app.remoteRigs = new Map();
    startNet();
    app.ears = new V.Ears();
    await app.ears.request(); // asks for the microphone here, on the black screen, not inside VR
    app.ready = true;
    if (V.TEST_MODE) V.app = app;
    let ok = false;
    try { ok = await navigator.xr.isSessionSupported('immersive-vr'); } catch (e) {}
    if (!ok) { msg('Vorm is VR only. Open this page in the Meta Quest browser.'); return; }
    goIn();
  }


  // ---------- the mimic's body, its true form and its voice
  async function loadBytes(file, b64name, script) {
    try { const r = await fetch(file, { cache: 'no-cache' }); if (r.ok) { const b = await r.arrayBuffer(); if (b.byteLength > 12 && new DataView(b).getUint32(0, true) === 0x46546c67) return b; } } catch (e) {}
    if (!self[b64name] && script) await new Promise((res) => { const s = document.createElement('script'); s.src = script; s.onload = res; s.onerror = res; document.head.appendChild(s); });
    return self[b64name] ? V.b64ToBuffer(self[b64name]) : null;
  }
  async function loadMimic() {
    app.mimicRig = new V.RigPose(app.tpl);
    app.lines = V.MIMIC_LINES.map((l) => Object.assign({}, l));
    app.lineBuf = {};
    app.brain = new V.MimicBrain(app.world, app.lines);
    app.mimV = new V.Interp(29, [3, 10, 17]);
    app.mimQ = new V.Interp(12, [], [3]);
    app.seen = { line: '', screech: '', kill: '', xT: 0 };
    app.evSeen = {};
    app.sfxBytes = await Promise.all(Object.values(V.SFX).map((f) => fetch(f).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)));
    app.lineBytes = await Promise.all(app.lines.map((l) => fetch(l.file).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)));
    try {
      const mb = await loadBytes('Mimic.glb', 'VORM_MIMIC_B64', 'mimic_data.js');
      if (mb) {
        app.monTpl = V.buildRig(mb);
        await app.scene.addRig('monster', app.monTpl);
        app.monPose = new V.MonsterPose(app.monTpl, V.extractClip(mb, app.monTpl, 'idle'));
        app.monScale = 2.5 / app.monPose.height;
      }
    } catch (e) { app.monPose = null; }
  }
  // decode the voicelines once sound is allowed to start
  function decodeLines() {
    const c = app.sound.ctx; if (!c || app.decoded) return;
    app.decoded = true;
    app.lines.forEach((l, i) => {
      const b = app.lineBytes[i]; if (!b) return;
      c.decodeAudioData(b.slice(0)).then((buf) => { app.lineBuf[l.id] = buf; l.dur = buf.duration; }).catch(() => {});
    });
    Object.keys(V.SFX).forEach((name, i) => {
      const b = app.sfxBytes && app.sfxBytes[i]; if (!b) return;
      c.decodeAudioData(b.slice(0)).then((buf) => app.sound.loaded(name, buf)).catch(() => {});
    });
  }
  const solidTex = (col) => { const c = V.canvas(4, 4), x = c.getContext('2d'); x.fillStyle = col; x.fillRect(0, 0, 4, 4); return app.gfx.texture(c, { mips: false, clamp: true }); };

  // ---------- getting into the headset
  // Browsers only open VR from a press, so: try straight away (works when the page was opened
  // from inside VR), let the browser offer its own VR prompt where it can, and otherwise any
  // press anywhere on the black screen goes in. No buttons, no menu.
  let granted = false, pressArmed = false;
  if (navigator.xr && navigator.xr.addEventListener) navigator.xr.addEventListener('sessiongranted', () => { granted = true; if (app.ready && !app.vr) enterVR(); });
  async function goIn() {
    if (app.vr) return;
    if (await enterVR(true)) return;
    if (navigator.xr.offerSession && !app.offered) {
      app.offered = true;
      navigator.xr.offerSession('immersive-vr', sessionOpts()).then((s) => startSession(s)).catch(() => {});
    }
    armPress();
  }
  function armPress() {
    if (pressArmed) return;
    pressArmed = true;
    const go = () => { if (!app.vr && app.ready) enterVR(false); };
    addEventListener('pointerdown', go);
    addEventListener('keydown', go);
    $('tree').style.cursor = 'pointer';
  }
  const sessionOpts = () => ({ requiredFeatures: ['local-floor'], optionalFeatures: ['bounded-floor'] });
  async function enterVR(quiet) {
    if (app.vr || app.starting) return !!app.vr;
    app.starting = true;
    if (!quiet) app.sound.start();
    let session = null;
    try { session = await navigator.xr.requestSession('immersive-vr', sessionOpts()); }
    catch (e) {
      try { session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] }); } catch (e2) { session = null; }
    }
    app.starting = false;
    if (!session) return false;
    await startSession(session);
    return true;
  }
  async function startSession(session) {
    if (app.vr) { session.end(); return; }
    const gl = app.gfx.gl;
    try { await gl.makeXRCompatible(); } catch (e) {}
    let layer;
    try { layer = new XRWebGLLayer(session, gl, { antialias: false, depth: true, framebufferScaleFactor: S.vrRes }); }
    catch (e) { layer = new XRWebGLLayer(session, gl); }
    session.updateRenderState({ baseLayer: layer, depthNear: 0.03, depthFar: 900 });
    try { if ('fixedFoveation' in layer) layer.fixedFoveation = 1; } catch (e) {}
    let ref, floorShift = 0;
    try { ref = await session.requestReferenceSpace('local-floor'); }
    catch (e) { ref = await session.requestReferenceSpace('local'); floorShift = null; } // floor unknown: guessed from your first head height
    app.vr = { session, ref, floorShift, last: 0, prevButtons: [[], []], snapArmed: true };
    // sound needs a press to start; a trigger pull in VR counts
    app.sound.start();
    session.addEventListener('select', () => { app.sound.start(); decodeLines(); if (app.sound.ctx) app.ears.attach(app.sound.ctx); });
    decodeLines();
    if (app.sound.ctx) { app.ears.attach(app.sound.ctx); app.sound.mimicSetup(); }
    app.cal = { start: null, samples: [] };
    app.loco.frozen = true;
    app.hud.say('Stand up straight and look ahead... measuring your height', 2400);
    session.addEventListener('end', () => { app.vr = null; app.loco.initialised = false; armPress(); });
    session.requestAnimationFrame(xrFrame);
  }

  // ---------- settings actions (used by the VR panel)
  Object.assign(app, {
    setHeight(v) { S.height = M.clamp(Math.round(v * 100) / 100, -0.3, 0.45); app.loco.heightOffset = S.height; save(); if (app.vr) app.loco.spawnHere = true; },
    cycleTurn(d) { const o = ['snap', 'smooth', 'off']; S.turn = o[(o.indexOf(S.turn) + d + 3) % 3]; save(); },
    setHandTilt(v) { S.handTilt = M.clamp(v, -40, 40); app.localRig.setHandTilt(S.handTilt); save(); },
    setArm(v) { S.arm = M.clamp(Math.round(v * 100) / 100, 0.8, 1.3); app.loco.armScale = S.arm; save(); },
    setVol(v) { S.vol = M.clamp(Math.round(v * 10) / 10, 0, 1); app.sound.setVolume(S.vol); save(); },
    respawn() { if (app.vr) app.loco.spawn(app.world.spawn[0], app.world.spawn[2], 0, app.headL); },
    recalibrate() { if (app.vr) { app.cal = { start: null, samples: [] }; app.loco.frozen = true; app.hud.say('Stand up straight and look ahead... measuring your height', 2400); } },
  });

  // ---------- networking
  function startNet() {
    app.net = new V.Net({
      room: S.room, name: S.name, color: '#e8e2d0',
      onStatus: () => { app.panel.dirty = true; },
      onLeave: (id) => app.remoteRigs.delete(id),
    });
    app.net.start();
  }

  // pose array that goes over the network
  const poseBuf = new Array(29).fill(0);
  function packPose(head, headQ, hands, fingers, scale, vr) {
    const p = poseBuf;
    p[0] = head[0]; p[1] = head[1]; p[2] = head[2]; p[3] = headQ[0]; p[4] = headQ[1]; p[5] = headQ[2]; p[6] = headQ[3];
    for (let i = 0; i < 2; i++) {
      const b = 7 + i * 7; p[b] = hands[i].pos[0]; p[b + 1] = hands[i].pos[1]; p[b + 2] = hands[i].pos[2];
      p[b + 3] = hands[i].q[0]; p[b + 4] = hands[i].q[1]; p[b + 5] = hands[i].q[2]; p[b + 6] = hands[i].q[3];
    }
    p[21] = fingers[0][0]; p[22] = fingers[0][1]; p[23] = fingers[0][2]; p[24] = fingers[1][0]; p[25] = fingers[1][1]; p[26] = fingers[1][2];
    p[27] = scale; p[28] = vr ? 1 : 0;
    return p;
  }

  // remote players to draw this frame (everyone wears the rig's own colours)
  function remotePlayers(dt, camPos, camRight) {
    const list = [], tags = [], infos = [];
    app.net.tick();
    const tnow = performance.now();
    for (const [id, r] of app.net.remotes) {
      const p = r.sample();
      if (!p) continue;
      let e = app.remoteRigs.get(id);
      if (!e) { e = { rig: new V.RigPose(app.tpl), tag: null, tagName: '' }; app.remoteRigs.set(id, e); }
      e.rig.pose({ head: [p[0], p[1], p[2]], headQ: M.qnorm([p[3], p[4], p[5], p[6]]), hands: [{ pos: [p[7], p[8], p[9]], q: M.qnorm([p[10], p[11], p[12], p[13]]) }, { pos: [p[14], p[15], p[16]], q: M.qnorm([p[17], p[18], p[19], p[20]]) }], fingers: [[p[21], p[22], p[23]], [p[24], p[25], p[26]]], scale: M.clamp(p[27], 0.15, 0.8), dt });
      list.push({ rig: e.rig, tint: null });
      // what the mimic knows about this player
      const head = [p[0], p[1], p[2]], hands = [[p[7], p[8], p[9]], [p[14], p[15], p[16]]];
      let speed = 0, handSpeed = 0;
      if (e.prev && dt > 0) { speed = Math.hypot(head[0] - e.prev.head[0], head[2] - e.prev.head[2]) / dt; handSpeed = Math.max(M.dist(hands[0], e.prev.hands[0]), M.dist(hands[1], e.prev.hands[1])) / dt; }
      e.prev = { head, hands };
      const xs = r.x || {}, evs = [];
      for (const ev of Array.isArray(xs.e) ? xs.e : []) {
        if (!ev || typeof ev.s !== 'number' || ev.s <= (app.evSeen[id] || 0)) continue;
        app.evSeen[id] = ev.s;
        evs.push({ seq: ev.s, intents: Array.isArray(ev.i) ? ev.i.filter((k) => typeof k === 'string').slice(0, 12) : ['speech'], sev: M.clamp(ev.v | 0, 0, 2), dur: +ev.d || 0.5, peak: +ev.p || 0.05 });
      }
      if (tnow - r.last < 3000 && p[28] === 1) infos.push({ id, name: r.name, local: false, head, headQ: M.qnorm([p[3], p[4], p[5], p[6]]), hands, speed: Math.min(speed, 20), handSpeed: Math.min(handSpeed, 30), talking: xs.v === 1, events: evs });
      if (!e.tag || r.tagDirty || e.tagName !== r.name) {
        const c = V.nameTag(r.name, '#f2efe4');
        if (e.tag) app.gfx.updateTexture(e.tag, c); else e.tag = app.gfx.texture(c, { mips: false, clamp: true });
        e.tagName = r.name; r.tagDirty = false;
      }
      const d = M.dist(camPos, [p[0], p[1], p[2]]);
      if (d < 40) tags.push({ tex: e.tag, pos: [p[0], p[1] + 0.32, p[2]], right: camRight, up: [0, 1, 0], w: 0.56, h: 0.14, alpha: M.clamp((40 - d) / 10, 0, 1) });
    }
    return { list, tags, infos };
  }

  const view = new Float32Array(16), vpm = new Float32Array(16);
  const xrProj = new Float32Array(16), rigM = new Float32Array(16), tmpM = new Float32Array(16);
  app.headL = [0, 1.6, 0];
  function xrFrame(t, frame) {
    const vr = app.vr; if (!vr) return;
    const session = frame.session;
    session.requestAnimationFrame(xrFrame);
    const dt = vr.last ? Math.min(0.05, (t - vr.last) / 1000) : 1 / 72; vr.last = t;
    const G = app.gfx, gl = G.gl, L = app.loco;
    G.time = t / 1000;
    const pose = frame.getViewerPose(vr.ref);
    if (!pose) return;
    const hp = pose.transform.position, ho = pose.transform.orientation;
    if (vr.floorShift === null) vr.floorShift = 1.55 - hp.y; // 'local' space: assume you started standing
    const fs = vr.floorShift;
    const headL = (app.headL = [hp.x, hp.y + fs, hp.z]);
    const headQL = [ho.x, ho.y, ho.z, ho.w];

    // controllers
    const hands = [{ pos: [0, 0, 0], q: [0, 0, 0, 1], ok: false }, { pos: [0, 0, 0], q: [0, 0, 0, 1], ok: false }];
    const rays = [null, null], pads = [null, null];
    for (const src of session.inputSources) {
      const i = src.handedness === 'left' ? 0 : src.handedness === 'right' ? 1 : -1;
      if (i < 0) continue;
      if (src.gripSpace) {
        const gp = frame.getPose(src.gripSpace, vr.ref);
        if (gp) { const p = gp.transform.position, o = gp.transform.orientation; hands[i] = { pos: [p.x, p.y + fs, p.z], q: [o.x, o.y, o.z, o.w], ok: true }; }
      }
      if (src.targetRaySpace) {
        const rp = frame.getPose(src.targetRaySpace, vr.ref);
        if (rp) { const p = rp.transform.position, o = rp.transform.orientation; rays[i] = { pos: [p.x, p.y + fs, p.z], q: [o.x, o.y, o.z, o.w] }; }
      }
      pads[i] = src.gamepad || null;
      vr.src = vr.src || []; vr.src[i] = src;
    }
    // keep last known hand pose if tracking drops for a moment
    vr.lastHands = vr.lastHands || [null, null];
    for (let i = 0; i < 2; i++) { if (hands[i].ok) vr.lastHands[i] = hands[i]; else if (vr.lastHands[i]) hands[i] = Object.assign({}, vr.lastHands[i], { ok: false }); else hands[i].pos = [headL[0] + (i ? 0.2 : -0.2), headL[1] - 0.6, headL[2] - 0.2]; }

    // buttons: fingers, menu toggle, turning, clicking the panel
    const btn = (i, b) => { const g = pads[i]; return g && g.buttons[b] ? g.buttons[b] : { pressed: false, touched: false, value: 0 }; };
    const edge = (i, b) => { const now = btn(i, b).pressed, was = !!vr.prevButtons[i][b]; vr.prevButtons[i][b] = now; return now && !was; };
    const fingers = [0, 1].map((i) => {
      const trig = btn(i, 0), grip = btn(i, 1);
      const thumb = btn(i, 3).touched || btn(i, 4).touched || btn(i, 5).touched || btn(i, 4).pressed || btn(i, 5).pressed || btn(i, 3).pressed;
      return [Math.max(trig.value, trig.touched ? 0.25 : 0), grip.value, thumb ? 1 : 0];
    });
    vr.fing = vr.fing || [[0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 2; i++) for (let k = 0; k < 3; k++) vr.fing[i][k] += (fingers[i][k] - vr.fing[i][k]) * Math.min(1, dt * 18);
    if (edge(0, 3)) { app.panel.toggle(headL, headQL); app.panel.dirty = true; }
    const rightClick = edge(1, 0);
    edge(0, 0);
    // turning on the right stick (skipped while the menu is open)
    const ax = pads[1] && pads[1].axes ? (pads[1].axes.length >= 4 ? pads[1].axes[2] : pads[1].axes[0]) : 0;
    if (!app.panel.open && L.initialised) {
      if (S.turn === 'snap') {
        if (Math.abs(ax) > 0.75 && vr.snapArmed) { L.turn(ax > 0 ? -Math.PI / 4 : Math.PI / 4, headL); vr.snapArmed = false; }
        if (Math.abs(ax) < 0.35) vr.snapArmed = true;
      } else if (S.turn === 'smooth' && Math.abs(ax) > 0.2) L.turn(-ax * 2.4 * dt, headL, true);
    }

    // height measurement (first seconds in VR, or from the menu)
    if (!L.initialised) L.spawn(app.world.spawn[0], app.world.spawn[2], 0, headL);
    if (app.cal) {
      if (app.cal.start === null) app.cal.start = t;
      app.cal.samples.push(headL[1]);
      if (t - app.cal.start > 1800 && app.cal.samples.length > 20) {
        const sm = app.cal.samples.slice().sort((a, b) => a - b), med = sm[(sm.length * 0.6) | 0];
        const eyeH = M.clamp(med, 0.9, 2.1);
        S.eyeH = eyeH; save(); L.eyeH = eyeH;
        const hw = L.toWorld(headL);
        L.spawn(hw[0], hw[2], L.rigYaw, headL);
        L.frozen = false; app.cal = null;
        app.hud.say(`Height measured (${Math.round(eyeH * 100)} cm eyes). Click the left stick for settings.`, 4500);
      }
    }
    if (L.spawnHere) { const hw = L.toWorld(headL); L.spawn(hw[0], hw[2], L.rigYaw, headL); L.spawnHere = false; }

    L.update(dt, headL, hands);
    for (const tp of L.taps) if (tp.speed > 0.25) { app.sound.tap(tp.kind, tp.speed, tp.hand ? 1 : -1); app.buzz(tp.hand, Math.min(1, 0.15 + tp.speed / 4), 22); }

    // pose the local rig at the followers (hands rest on surfaces instead of sinking in)
    const headW = L.headW, headQW = L.toWorldQ(headQL);
    const handW = [0, 1].map((i) => ({ pos: L.handW[i], q: L.toWorldQ(hands[i].q) }));
    const scale = L.virtualEye / app.localRig.eyeHeight;
    app.localRig.pose({ head: headW, headQ: headQW, hands: handW, fingers: vr.fing, scale, dt, hideHead: true });

    // ---------- the mimic (and dying to it)
    const now = performance.now();
    app.ears.tick(now);
    const mine = app.ears.take(now);
    app.myEvents = (app.myEvents || []).concat(mine.map((e) => ({ s: e.seq, i: e.intents, v: e.sev, d: Math.round(e.dur * 100) / 100, p: Math.round(e.peak * 1000) / 1000 }))).slice(-3);
    const xtra = { v: app.ears.talking ? 1 : 0, e: app.myEvents };
    const myId = app.net.myId();
    const meInfo = { id: myId, name: S.name, local: true, head: L.headW, headQ: headQW, hands: [L.handW[0], L.handW[1]], speed: Math.hypot(L.vel[0], L.vel[2]), handSpeed: Math.max(M.len(L.handVel[0]), M.len(L.handVel[1])), talking: app.ears.talking, events: app.dead ? [] : mine };
    const right0 = M.qrot(headQW, [1, 0, 0]);
    const rp = remotePlayers(dt, headW, right0);
    const everyone = (app.dead ? [] : [meInfo]).concat(rp.infos);
    const ids = [myId].concat(rp.infos.map((p) => p.id)).sort();
    const authority = ids[0];
    let pk = null, live = false;
    if (authority === myId) {
      if (app.lastAuth !== myId && app.lastPk && app.lastPk.s !== 'd') app.brain.timer = Math.min(app.brain.timer, 30); // took over mid-hunt
      app.brain.voice = Math.min(1, app.sound.mimicLevel() * 6);
      app.simT = (app.simT || 0) + dt * 1000; // the brain runs on game time
      app.brain.update(dt, app.simT, everyone);
      pk = app.brain.packet(); live = true;
      if (pk.v) pk.v = packPose(pk.v.head, pk.v.headQ, pk.v.hands, pk.v.fingers, app.brain.puppet.loco.virtualEye / app.mimicRig.eyeHeight, true).slice();
      xtra.m = pk;
    } else {
      const ar = app.net.remotes.get(authority);
      pk = ar && ar.x && ar.x.m ? ar.x.m : null;
      if (pk && ar.xT !== app.seen.xT) { app.seen.xT = ar.xT; if (pk.v) app.mimV.push(ar.xT, pk.v); if (pk.q) app.mimQ.push(ar.xT, pk.q); }
    }
    app.lastAuth = authority; app.lastPk = pk;
    app.net.sendPose(packPose(headW, headQW, handW, vr.fing, scale, true), xtra);
    const mimicDraw = [], mimicTags = [];
    let mimHead = null;
    if (pk && pk.f === 'v') {
      const v = live ? pk.v : app.mimV.sample();
      if (v) {
        app.mimicRig.pose({ head: [v[0], v[1], v[2]], headQ: M.qnorm([v[3], v[4], v[5], v[6]]), hands: [{ pos: [v[7], v[8], v[9]], q: M.qnorm([v[10], v[11], v[12], v[13]]) }, { pos: [v[14], v[15], v[16]], q: M.qnorm([v[17], v[18], v[19], v[20]]) }], fingers: [[v[21], v[22], v[23]], [v[24], v[25], v[26]]], scale: M.clamp(v[27], 0.15, 0.8), dt });
        mimicDraw.push({ rig: app.mimicRig, tint: null });
        mimHead = [v[0], v[1], v[2]];
        if (pk.n) {
          if (!app.mimTag || app.mimTagName !== pk.n) { const c = V.nameTag(pk.n, '#f2efe4'); if (app.mimTag) app.gfx.updateTexture(app.mimTag, c); else app.mimTag = app.gfx.texture(c, { mips: false, clamp: true }); app.mimTagName = pk.n; }
          const d = M.dist(headW, mimHead);
          if (d < 40) mimicTags.push({ tex: app.mimTag, pos: [v[0], v[1] + 0.32, v[2]], right: right0, up: [0, 1, 0], w: 0.56, h: 0.14, alpha: M.clamp((40 - d) / 10, 0, 1) });
          app.ears.names = [pk.n];
        }
      }
    } else if (pk && pk.f === 'm' && app.monPose) {
      const q = live ? pk.q : app.mimQ.sample();
      if (q) {
        app.monT = (app.monT || 0) + dt;
        const bones = app.monPose.pose({ pos: [q[0], q[1], q[2]], yaw: q[3], phase: q[4], run: q[5], climb: q[6], lunge: q[7], look: [q[8], q[9], q[10]], twitch: q[11] ? 1 : 0.15 * q[5], t: app.monT, scale: app.monScale });
        mimicDraw.push({ bones, set: 'monster', tint: null });
        mimHead = app.monPose.headPos();
        // footsteps
        const step = Math.floor(q[4] * 2);
        if (app.lastStep !== undefined && step !== app.lastStep && q[5] > 0.2) app.sound.step(Math.min(1, q[5]));
        app.lastStep = step;
      }
    }
    if (mimHead) app.sound.mimicPos(mimHead);
    if (pk) {
      // lines, the screech and kills arrive as numbered events (so a dropped packet never repeats one)
      if (pk.l) { const key = authority + ':' + pk.l[1]; if (key !== app.seen.line) { app.seen.line = key; const mon = pk.s === 'c' || pk.f === 'm'; app.sound.playLine(app.lineBuf[pk.l[0]], mon); const l = app.lines.find((x) => x.id === pk.l[0]); if (mimHead && M.dist(mimHead, headW) < (mon ? 30 : 10)) app.ears.muteUntil = now + ((l && l.dur) || 1.5) * (mon ? 1.36 : 1) * 1000 + 300; } }
      const sk = authority + ':' + (pk.sc || 0);
      if (pk.sc && sk !== app.seen.screech) { app.seen.screech = sk; app.sound.untransform(mimHead); }
      if (pk.k) { const kk = authority + ':' + pk.k[1]; if (kk !== app.seen.kill) { app.seen.kill = kk; if (pk.k[0] === myId) die(now); } }
    }
    if (app.dead) deathFrame(now);
    if (app.ears.status !== app.lastEarStatus) { app.lastEarStatus = app.ears.status; app.panel.dirty = true; }
    app.sound.listener(headW, headQW);

    // settings panel pointer
    const boxes = [], quads = [];
    if (app.panel.open) {
      const r = rays[1];
      if (r) {
        const o = L.toWorld(r.pos), d = M.qrot(L.toWorldQ(r.q), [0, 0, -1]);
        const hit = app.panel.pointer(L, o, d, rightClick);
        const len = hit ? hit.t : 1.2;
        boxes.push({ model: M.m4compose(o, L.toWorldQ(r.q), [0.004, 0.004, len], new Float32Array(16)), color: [0.9, 0.12, 0.08] });
        if (hit) quadsDot(quads, hit.hit, headW);
      }
      quads.unshift(app.panel.quad(L));
    }
    const hq = app.hud.quad(headW, headQW, dt);
    if (hq) quads.push(hq);
    if (app.fade > 0.001) {
      // full view wash (red flash / black) just in front of the eyes
      const f = M.qrot(headQW, [0, 0, -1]), up = M.qrot(headQW, [0, 1, 0]);
      quads.push({ tex: app.fadeRed ? app.texRed : app.texBlack, pos: M.addScaled(headW, f, 0.12), right: right0, up, w: 1.2, h: 1.2, alpha: Math.min(1, app.fade), noDepth: true });
      if (hq && app.dead) quads.push(Object.assign({}, hq, { pos: M.addScaled(headW, f, 0.11) }));
    }

    // render both eyes
    const layer = session.renderState.baseLayer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    gl.clearColor(G.fog[0], G.fog[1], G.fog[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    M.m4compose([L.rigPos[0], L.rigPos[1] + fs, L.rigPos[2]], M.qyaw(L.rigYaw), 1, rigM);
    const players = [{ rig: app.localRig, tint: null }].concat(rp.list, mimicDraw);
    for (const v of pose.views) {
      const vp = layer.getViewport(v);
      gl.viewport(vp.x, vp.y, vp.width, vp.height);
      M.m4mul(rigM, v.transform.matrix, tmpM);
      M.m4invert(tmpM, view);
      xrProj.set(v.projectionMatrix);
      M.m4mul(xrProj, view, vpm);
      app.scene.draw(vpm, headW, players, { tags: rp.tags.concat(mimicTags), boxes, quads });
    }
  }

  // ---------- caught: red flash, black, a few words, then back at spawn
  function die(now) {
    if (app.dead) return;
    app.dead = { t0: now };
    app.deaths = (app.deaths || 0) + 1;
    app.loco.frozen = true;
    app.buzz(0, 1, 400); app.buzz(1, 1, 400);
  }
  function deathFrame(now) {
    if (!app.texRed) { app.texRed = solidTex('#7a0000'); app.texBlack = solidTex('#000000'); }
    const e = (now - app.dead.t0) / 1000;
    if (e < 0.35) { app.fadeRed = true; app.fade = 0.85; }
    else if (e < 1.4) { app.fadeRed = false; app.fade = Math.min(1, (e - 0.35) / 0.8); }
    else if (e < 3.8) { app.fade = 1; if (!app.dead.said) { app.dead.said = true; app.hud.say('ТЫ УМЕР', 2200); } }
    else if (e < 4.6) {
      if (!app.dead.back) { app.dead.back = true; app.loco.spawn(app.world.spawn[0], app.world.spawn[2], 0, app.headL); app.loco.frozen = false; }
      app.fade = 1 - (e - 3.8) / 0.8;
    } else { app.fade = 0; app.dead = null; }
  }
  function quadsDot(quads, p, head) {
    if (!app.dotTex) { const c = V.canvas(32, 32), x = c.getContext('2d'); x.fillStyle = '#ff3b2b'; x.beginPath(); x.arc(16, 16, 12, 0, 7); x.fill(); app.dotTex = app.gfx.texture(c, { mips: false, clamp: true }); }
    const toHead = M.norm(M.sub(head, p)), right = M.norm(M.cross([0, 1, 0], toHead)), up = M.cross(toHead, right);
    quads.push({ tex: app.dotTex, pos: M.addScaled(p, toHead, 0.004), right, up, w: 0.014, h: 0.014, noDepth: true });
  }
  app.buzz = (i, strength, ms) => {
    try {
      const src = app.vr && app.vr.src && app.vr.src[i];
      const ha = src && src.gamepad && src.gamepad.hapticActuators && src.gamepad.hapticActuators[0];
      if (ha && ha.pulse) ha.pulse(strength, ms);
    } catch (e) {}
  };


  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', boot); else boot();
})();
