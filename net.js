// Vorm - multiplayer.
// On GitHub Pages (or any normal site): direct WebRTC connections between every player (a mesh),
// so poses go player-to-player with no relay. The free PeerJS cloud server is only used to
// introduce players. One player holds the room's "host" name to introduce newcomers; if they
// leave, someone else takes the name and the others stay connected.
// Inside a Claude artifact (where WebRTC is blocked) it uses the page's live room instead.
(function (V) {
  'use strict';
  const M = V.m;

  const SIGNAL = (globalThis.V && V.SIGNAL_URL) || 'wss://0.peerjs.com/peerjs';
  const ICE = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
  ];
  const MAX_PLAYERS = 10;
  const POSE_LEN = 29;
  // pose layout: head pos(3) quat(4), left grip pos(3) quat(4), right grip pos(3) quat(4), fingers(6), scale, flags
  const QUAT_AT = [3, 10, 17];
  const IS_QUAT = Array.from({ length: 29 }, (_, i) => QUAT_AT.some((q) => i >= q && i < q + 4));

  const rid = (n) => { const a = 'abcdefghijkmnopqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < n; i++) s += a[(Math.random() * a.length) | 0]; return s; };
  const cleanRoom = (r) => (String(r || 'vorm').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'vorm');
  const now = () => performance.now();

  // ---------- remote player store with interpolation
  class Remote {
    constructor(id) { this.id = id; this.snaps = []; this.name = '...'; this.color = '#d8d0c0'; this.offset = null; this.offs = []; this.last = now(); this.out = new Array(POSE_LEN).fill(0); }
    push(t, p, x) {
      const r = now();
      this.last = r;
      if (x && typeof x === 'object') { this.x = x; this.xt = r; this.xT = t; }
      if (!Array.isArray(p) || p.length < POSE_LEN || typeof t !== 'number') return;
      for (let i = 0; i < POSE_LEN; i++) if (typeof p[i] !== 'number' || !isFinite(p[i])) return;
      // estimate sender clock offset from the least-delayed recent packets
      this.offs.push(r - t); if (this.offs.length > 40) this.offs.shift();
      this.offset = Math.min(...this.offs);
      if (this.snaps.length && t <= this.snaps[this.snaps.length - 1].t) return; // stale / out of order
      this.snaps.push({ t, p: p.slice(0, POSE_LEN) }); if (this.snaps.length > 30) this.snaps.shift();
    }
    sample(delay = 110) {
      const s = this.snaps; if (!s.length || this.offset === null) return null;
      const t = now() - this.offset - delay;
      let a = s[0], b = s[s.length - 1];
      if (t <= a.t) return a.p;
      if (t >= b.t) return b.p; // hold the newest (no wild extrapolation)
      for (let i = s.length - 2; i >= 0; i--) if (s[i].t <= t) { a = s[i]; b = s[i + 1]; break; }
      const k = (t - a.t) / Math.max(1, b.t - a.t), o = this.out;
      for (let i = 0; i < POSE_LEN; i++) o[i] = a.p[i] + (b.p[i] - a.p[i]) * k;
      for (const qi of QUAT_AT) {
        const q = M.qslerp(a.p.slice(qi, qi + 4), b.p.slice(qi, qi + 4), k);
        o[qi] = q[0]; o[qi + 1] = q[1]; o[qi + 2] = q[2]; o[qi + 3] = q[3];
      }
      return o;
    }
  }

  // ---------- one registered name on the PeerJS signalling server
  class Signal {
    constructor(id, onMsg) { this.id = id; this.onMsg = onMsg; this.open = false; }
    connect() {
      return new Promise((resolve) => {
        let done = false;
        const fin = (v) => { if (!done) { done = true; resolve(v); } };
        let ws;
        try { ws = this.ws = new WebSocket(`${SIGNAL}?key=peerjs&id=${encodeURIComponent(this.id)}&token=${rid(12)}&version=1.5.4`); }
        catch (e) { fin('error'); return; }
        const to = setTimeout(() => { fin('timeout'); try { ws.close(); } catch (e) {} }, 9000);
        ws.onmessage = (ev) => {
          let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
          if (m.type === 'OPEN') { this.open = true; clearTimeout(to); fin('open'); this.hb = setInterval(() => this.raw({ type: 'HEARTBEAT' }), 5000); }
          else if (m.type === 'ID-TAKEN') { clearTimeout(to); fin('taken'); }
          else if (m.type === 'ERROR') { clearTimeout(to); fin('error'); }
          else this.onMsg(m, this);
        };
        ws.onerror = () => { clearTimeout(to); fin('error'); };
        ws.onclose = () => { this.open = false; clearInterval(this.hb); clearTimeout(to); fin('closed'); if (this.onClose) this.onClose(); };
      });
    }
    raw(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
    send(type, dst, payload) { this.raw({ type, dst, payload }); }
    close() { this.closing = true; clearInterval(this.hb); try { this.ws && this.ws.close(); } catch (e) {} }
  }

  // ---------- WebRTC mesh transport
  class Mesh {
    constructor(net) {
      this.net = net;
      this.room = cleanRoom(net.room);
      this.myId = 'vorm-' + this.room + '-' + rid(10);
      this.hostName = 'vorm-' + this.room + '-host';
      this.conns = new Map();   // connection id -> conn
      this.byPeer = new Map();  // canonical player id -> conn
      this.introducer = false;
      this.hostConn = null;
      this.mode = 'direct';
    }
    async start() {
      if (!self.RTCPeerConnection || !self.WebSocket) { this.net.status('Multiplayer not supported on this browser'); return; }
      this.sig = new Signal(this.myId, (m, s) => this.onSignal(m, s));
      this.sig.onClose = () => { if (!this.stopped) setTimeout(() => this.reconnectSignal(), 3000); };
      const r = await this.sig.connect();
      if (r !== 'open') { this.net.status('Server unreachable - playing offline'); this.retry = setTimeout(() => this.start(), 15000); return; }
      await this.claimHost();
      this.watch = setInterval(() => this.housekeeping(), 3000);
      // keep links alive even when the page stops drawing (tab hidden), and say goodbye on close
      this.ka = setInterval(() => { for (const c of this.byPeer.values()) this.sendR(c, { k: 'ka' }); }, 2000);
      this.bye = () => { for (const c of this.conns.values()) this.sendR(c, { k: 'bye' }); };
      addEventListener('pagehide', this.bye);
    }
    async reconnectSignal() {
      if (this.stopped || (this.sig && this.sig.open)) return;
      const r = await this.sig.connect();
      if (r !== 'open') setTimeout(() => this.reconnectSignal(), 6000);
    }
    async claimHost() {
      if (this.stopped || this.claiming) return;
      this.claiming = true;
      const hs = new Signal(this.hostName, (m, s) => this.onSignal(m, s));
      const r = await hs.connect();
      this.claiming = false;
      if (r === 'open') {
        this.introducer = true; this.hostSig = hs;
        hs.onClose = () => { this.introducer = false; this.hostSig = null; if (!this.stopped) setTimeout(() => this.claimHost(), 1500 + Math.random() * 2000); };
        this.net.status(this.byPeer.size ? 'Connected' : 'Waiting for players');
      } else if (r === 'taken') {
        hs.close();
        if (!this.hostConn) this.dial(this.hostName, true);
      } else {
        hs.close();
        this.net.status('Server busy - retrying');
      }
    }
    housekeeping() {
      const t = now();
      for (const c of this.conns.values()) {
        if (c.open && t - c.lastHeard > 7000) this.drop(c, 'timeout');
        if (!c.open && t - c.made > 20000) this.drop(c, 'never opened');
      }
      if (!this.introducer && !this.hostConn && !this.claiming) this.claimHost();
      this.net.count(this.byPeer.size + 1);
    }
    newConn(cid, remoteSig, localSig, toHost) {
      const pc = new RTCPeerConnection({ iceServers: ICE });
      const c = { cid, pc, remoteSig, localSig, toHost, open: false, made: now(), lastHeard: now(), pending: [], peer: null };
      c.r = pc.createDataChannel('r', { negotiated: true, id: 0, ordered: true });
      c.u = pc.createDataChannel('u', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
      pc.onicecandidate = (e) => { if (e.candidate) localSig.send('CANDIDATE', remoteSig, { k: 'cand', cid, c: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate }); };
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.drop(c, pc.connectionState); };
      c.r.onopen = () => {
        c.open = true; c.lastHeard = now();
        this.sendR(c, { k: 'hi', id: this.myId, name: this.net.name, color: this.net.color, intro: this.introducer });
      };
      c.r.onmessage = (e) => this.onData(c, e.data);
      c.u.onmessage = (e) => this.onData(c, e.data);
      c.r.onclose = () => this.drop(c, 'closed');
      this.conns.set(cid, c);
      if (toHost) this.hostConn = c;
      return c;
    }
    async dial(target, toHost) {
      if (this.stopped) return;
      const cid = rid(12);
      const c = this.newConn(cid, target, this.sig, toHost);
      try {
        const off = await c.pc.createOffer();
        await c.pc.setLocalDescription(off);
        this.sig.send('OFFER', target, { k: 'offer', cid, sdp: c.pc.localDescription.sdp, from: this.myId });
      } catch (e) { this.drop(c, 'offer failed'); }
    }
    async onSignal(m, viaSig) {
      const p = m.payload || {};
      if (m.type === 'EXPIRE') {
        // nobody holds that name any more
        for (const c of this.conns.values()) if (!c.open && c.remoteSig === m.src) this.drop(c, 'expired');
        if (m.src === this.hostName && !this.introducer) setTimeout(() => this.claimHost(), 500 + Math.random() * 1500);
        return;
      }
      if (!p.cid) return;
      let c = this.conns.get(p.cid);
      try {
        if (p.k === 'offer' && m.type === 'OFFER') {
          if (c) return;
          if (this.byPeer.size >= MAX_PLAYERS - 1) { viaSig.send('ANSWER', m.src, { k: 'full', cid: p.cid }); return; }
          c = this.newConn(p.cid, m.src, viaSig, false);
          await c.pc.setRemoteDescription({ type: 'offer', sdp: p.sdp });
          for (const cand of c.pending) await c.pc.addIceCandidate(cand).catch(() => {});
          c.pending.length = 0;
          const ans = await c.pc.createAnswer();
          await c.pc.setLocalDescription(ans);
          viaSig.send('ANSWER', m.src, { k: 'answer', cid: p.cid, sdp: c.pc.localDescription.sdp });
        } else if (p.k === 'answer' && c) {
          await c.pc.setRemoteDescription({ type: 'answer', sdp: p.sdp });
          for (const cand of c.pending) await c.pc.addIceCandidate(cand).catch(() => {});
          c.pending.length = 0;
        } else if (p.k === 'full' && c) {
          this.net.status('Room is full (10 players)');
          this.drop(c, 'full');
        } else if (p.k === 'cand') {
          if (!c) return;
          if (c.pc.remoteDescription) await c.pc.addIceCandidate(p.c).catch(() => {});
          else c.pending.push(p.c);
        }
      } catch (e) { if (c) this.drop(c, 'signal error'); }
    }
    onData(c, data) {
      c.lastHeard = now();
      let m; try { m = JSON.parse(data); } catch (e) { return; }
      if (!m || typeof m !== 'object') return;
      if (m.k === 'p') { if (c.peer) this.net.pose(c.peer, m.t, m.p, m.x); return; }
      if (m.k === 'hi' && typeof m.id === 'string' && m.id.length < 64) {
        const existing = this.byPeer.get(m.id);
        if (existing && existing !== c) {
          // a second link to someone we already have (e.g. re-dialling the room name after the
          // introducer changed): both ends keep the older link and close this one
          if (c.toHost) { existing.toHost = true; this.hostConn = existing; }
          this.drop(c, 'duplicate');
          return;
        }
        c.peer = m.id;
        this.byPeer.set(m.id, c);
        this.net.profile(m.id, m.name, m.color);
        this.net.status('Connected');
        if (this.introducer && c.remoteSig !== this.hostName) {
          const ids = [...this.byPeer.keys()].filter((id) => id !== m.id);
          this.sendR(c, { k: 'roster', ids });
        }
        this.net.count(this.byPeer.size + 1);
        return;
      }
      if (m.k === 'roster' && Array.isArray(m.ids)) {
        for (const id of m.ids.slice(0, MAX_PLAYERS)) if (typeof id === 'string' && id !== this.myId && !this.byPeer.has(id) && id.startsWith('vorm-' + this.room + '-')) this.dial(id, false);
        return;
      }
      if (m.k === 'bye') { this.drop(c, 'bye'); return; }
      if (m.k === 'prof' && c.peer) this.net.profile(c.peer, m.name, m.color);
    }
    sendR(c, o) { try { if (c.r.readyState === 'open') c.r.send(JSON.stringify(o)); } catch (e) {} }
    drop(c, why) {
      if (!this.conns.has(c.cid)) return;
      this.conns.delete(c.cid);
      try { c.pc.close(); } catch (e) {}
      if (c.peer && this.byPeer.get(c.peer) === c) { this.byPeer.delete(c.peer); this.net.leave(c.peer); }
      if (this.hostConn === c) {
        this.hostConn = null;
        if (!this.stopped) setTimeout(() => this.claimHost(), 600 + Math.random() * 2400);
      }
      this.net.count(this.byPeer.size + 1);
      void why;
    }
    sendPose(t, p, x) {
      const s = JSON.stringify({ k: 'p', t, p, x });
      for (const c of this.byPeer.values()) { try { if (c.u.readyState === 'open' && c.u.bufferedAmount < 16000) c.u.send(s); } catch (e) {} }
    }
    sendProfile() { for (const c of this.byPeer.values()) this.sendR(c, { k: 'prof', name: this.net.name, color: this.net.color }); }
    stop() {
      this.stopped = true;
      if (this.bye) { this.bye(); removeEventListener('pagehide', this.bye); }
      clearInterval(this.watch); clearInterval(this.ka); clearTimeout(this.retry);
      for (const c of [...this.conns.values()]) this.drop(c, 'stop');
      if (this.sig) this.sig.close();
      if (this.hostSig) this.hostSig.close();
    }
  }

  // ---------- Claude artifact live room transport (presence carries the pose)
  class RoomLink {
    constructor(net, api) { this.net = net; this.api = api; this.mode = 'room'; }
    async start() {
      try { this.r = await this.api.join('vorm-' + cleanRoom(this.net.room)); }
      catch (e) { this.net.status('Live room unavailable'); return false; }
      this.seen = new Map();
      this.unsub = this.r.onPeers((ch) => { for (const p of ch.left) this.gone(p.peer); this.read(ch.peers); }, () => this.net.status('Live room closed'));
      this.net.status('Connected (live room)');
      return true;
    }
    read(peers) {
      let n = 1;
      for (const p of peers) {
        if (p.sameTab) { this.me = 'r-' + p.peer; continue; }
        if (p.kind !== 'viewer') continue;
        const pr = p.presence || {};
        n++;
        if (this.seen.get(p.peer) !== pr) {
          this.seen.set(p.peer, pr);
          if (typeof pr.n === 'string') this.net.profile('r-' + p.peer, pr.n, typeof pr.c === 'string' ? pr.c : undefined);
          if (Array.isArray(pr.p)) this.net.pose('r-' + p.peer, pr.t, pr.p, pr.x);
        }
      }
      this.net.count(n);
    }
    gone(peer) { this.seen.delete(peer); this.net.leave('r-' + peer); }
    poll() { if (this.r) { try { this.read(this.r.peers()); } catch (e) {} } }
    sendPose(t, p, x) { if (this.r) this.r.presence({ t, p, x, n: this.net.name, c: this.net.color }).catch(() => {}); }
    sendProfile() {}
    stop() { try { this.unsub && this.unsub(); this.r && this.r.leave(); } catch (e) {} }
  }

  // ---------- public face
  class Net {
    constructor(o) {
      this.room = o.room; this.name = o.name; this.color = o.color;
      this.remotes = new Map();
      this.onStatus = o.onStatus || (() => {});
      this.onLeave = o.onLeave || (() => {});
      this.statusText = 'Offline'; this.players = 1;
      this.lastSend = 0;
    }
    async start() {
      this.status('Connecting...');
      const cl = self.claude;
      if (cl && typeof cl.use === 'function') {
        // inside a Claude artifact: WebRTC and outside sockets are blocked, use the live room
        let api = null;
        try { api = await Promise.race([cl.use('room'), new Promise((r) => setTimeout(() => r(null), 12000))]); } catch (e) { api = null; }
        if (api) { const link = new RoomLink(this, api); if (await link.start()) { this.link = link; return; } }
        this.status('Multiplayer needs the GitHub version here');
        return;
      }
      this.link = new Mesh(this);
      this.link.start();
    }
    status(t) { this.statusText = t; this.onStatus(t, this.players); }
    count(n) { if (n !== this.players) { this.players = n; this.onStatus(this.statusText, n); } }
    remote(id) { let r = this.remotes.get(id); if (!r) { r = new Remote(id); this.remotes.set(id, r); } return r; }
    pose(id, t, p, x) { this.remote(id).push(t, p, x); }
    myId() { return (this.link && (this.link.myId || this.link.me)) || 'solo'; }
    profile(id, name, color) {
      const r = this.remote(id);
      if (typeof name === 'string') r.name = name.replace(/[\u0000-\u001f]/g, '').slice(0, 16) || '...';
      if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) r.color = color;
      r.tagDirty = true;
    }
    leave(id) { this.remotes.delete(id); this.onLeave(id); }
    // round to keep packets small
    sendPose(p, x) {
      if (!this.link) return;
      const t = now();
      if (t - this.lastSend < 48) return; // ~20 per second
      this.lastSend = t;
      const q = p.map((v, i) => (IS_QUAT[i] ? Math.round(v * 10000) / 10000 : Math.round(v * 1000) / 1000));
      this.link.sendPose(Math.round(t), q, x);
    }
    setProfile(name, color) { this.name = name; this.color = color; if (this.link) this.link.sendProfile(); }
    tick() {
      if (this.link && this.link.poll) this.link.poll();
      const t = now();
      for (const [id, r] of this.remotes) if (t - r.last > 9000) this.leave(id);
    }
    stop() { if (this.link) this.link.stop(); this.link = null; for (const id of [...this.remotes.keys()]) this.leave(id); }
  }

  V.Net = Net;
  V.NET_POSE_LEN = POSE_LEN;
  V.cleanRoom = cleanRoom;
  V._Remote = Remote;
})(globalThis.V || (globalThis.V = {}));
