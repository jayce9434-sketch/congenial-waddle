// Vorm - in-headset settings panel (click the LEFT stick) and a small floating message line.
(function (V) {
  'use strict';
  const M = V.m;
  const PW = 512, PH = 704;

  class Panel {
    constructor(gfx, app) {
      this.g = gfx; this.app = app;
      this.cv = V.canvas(PW, PH); this.cx = this.cv.getContext('2d');
      this.tex = gfx.texture(this.cv, { mips: false, clamp: true });
      this.open = false; this.hover = null; this.local = null; this.dirty = true;
      this.w = 0.42; this.h = this.w * PH / PW;
    }
    items() {
      const a = this.app, S = a.S, rows = [];
      let y = 96;
      const row = (label, value, minus, plus) => { rows.push({ type: 'row', y, label, value, minus, plus }); y += 66; };
      const btn = (label, act) => { rows.push({ type: 'btn', y, label, act }); y += 62; };
      row('Height', (S.height >= 0 ? '+' : '') + Math.round(S.height * 100) + ' cm', () => a.setHeight(S.height - 0.03), () => a.setHeight(S.height + 0.03));
      btn('Measure my height (stand straight)', () => a.recalibrate());
      row('Turning', S.turn === 'snap' ? 'Snap 45' : S.turn === 'smooth' ? 'Smooth' : 'Off', () => a.cycleTurn(-1), () => a.cycleTurn(1));
      row('Hand angle', (S.handTilt > 0 ? '+' : '') + S.handTilt + '°', () => a.setHandTilt(S.handTilt - 10), () => a.setHandTilt(S.handTilt + 10));
      row('Arm length', Math.round(S.arm * 100) + '%', () => a.setArm(S.arm - 0.05), () => a.setArm(S.arm + 0.05));
      row('Volume', Math.round(S.vol * 100) + '%', () => a.setVol(S.vol - 0.1), () => a.setVol(S.vol + 0.1));
      btn('Respawn', () => a.respawn());
      btn('Close', () => this.toggle());
      this.statusY = y + 6;
      return rows;
    }
    draw() {
      const x = this.cx;
      x.clearRect(0, 0, PW, PH);
      x.fillStyle = 'rgba(14,8,7,0.92)'; x.fillRect(0, 0, PW, PH);
      x.strokeStyle = '#6b1410'; x.lineWidth = 6; x.strokeRect(3, 3, PW - 6, PH - 6);
      x.fillStyle = '#b3160f'; x.font = 'bold 44px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText('НАСТРОЙКИ', PW / 2, 46);
      x.font = '26px Georgia, serif';
      this.rows = this.items();
      for (const r of this.rows) {
        if (r.type === 'row') {
          x.textAlign = 'left'; x.fillStyle = '#e9e2cf'; x.fillText(r.label, 28, r.y + 26);
          x.textAlign = 'center'; x.fillText(r.value, 340, r.y + 26);
          for (const [bx, lab, key] of [[236, '-', 'minus'], [416, '+', 'plus']]) {
            const hov = this.hover && this.hover.r === r && this.hover.key === key;
            x.fillStyle = hov ? '#8f1a13' : '#2a1513'; x.fillRect(bx, r.y, 68, 52);
            x.strokeStyle = '#7a2a22'; x.lineWidth = 2; x.strokeRect(bx, r.y, 68, 52);
            x.fillStyle = '#f2ead6'; x.font = 'bold 34px Georgia, serif'; x.fillText(lab, bx + 34, r.y + 27); x.font = '26px Georgia, serif';
          }
        } else {
          const hov = this.hover && this.hover.r === r;
          x.fillStyle = hov ? '#8f1a13' : '#2a1513'; x.fillRect(28, r.y, PW - 56, 50);
          x.strokeStyle = '#7a2a22'; x.lineWidth = 2; x.strokeRect(28, r.y, PW - 56, 50);
          x.fillStyle = '#f2ead6'; x.textAlign = 'center'; x.fillText(r.label, PW / 2, r.y + 26);
        }
      }
      const a = this.app;
      x.fillStyle = '#a99f8a'; x.font = '22px Georgia, serif'; x.textAlign = 'center';
      x.fillText(`Room ${a.S.room.toUpperCase()}  ·  ${a.net ? a.net.players : 1} playing`, PW / 2, this.statusY + 10);
      x.fillText(a.net ? a.net.statusText : 'Offline', PW / 2, this.statusY + 40);
      x.fillText('Mic: ' + (a.ears ? a.ears.status : 'off'), PW / 2, this.statusY + 70);
      this.g.updateTexture(this.tex, this.cv);
      this.dirty = false;
    }
    toggle(headL, headQL) {
      this.open = !this.open;
      if (this.open && headL) {
        // place it in front of you (in your room's space, so it travels with you)
        const yaw = M.yawOf(headQL);
        const f = [-Math.sin(yaw), 0, -Math.cos(yaw)];
        this.local = { pos: [headL[0] + f[0] * 0.5, headL[1] - 0.12, headL[2] + f[2] * 0.5], yaw };
        this.dirty = true;
      }
    }
    // world-space frame of the panel
    frame(loco) {
      if (!this.local) return null;
      const c = loco.toWorld(this.local.pos), q = M.qmul(M.qyaw(loco.rigYaw + this.local.yaw), M.qaxis([1, 0, 0], -0.18));
      return { c, right: M.qrot(q, [1, 0, 0]), up: M.qrot(q, [0, 1, 0]), n: M.qrot(q, [0, 0, 1]) };
    }
    // ray in world space; returns the hit point (for the pointer dot) or null
    pointer(loco, o, d, click) {
      const f = this.frame(loco); if (!f) return null;
      const den = M.dot(d, f.n); if (Math.abs(den) < 1e-4) return null;
      const t = M.dot(M.sub(f.c, o), f.n) / den; if (t < 0 || t > 4) { this.setHover(null); return null; }
      const hit = M.addScaled(o, d, t), rel = M.sub(hit, f.c);
      const u = M.dot(rel, f.right) / this.w + 0.5, v = 0.5 - M.dot(rel, f.up) / this.h;
      if (u < 0 || u > 1 || v < 0 || v > 1) { this.setHover(null); return null; }
      const px = u * PW, py = v * PH;
      let hov = null;
      for (const r of this.rows || []) {
        if (py < r.y || py > r.y + 52) continue;
        if (r.type === 'row') { if (px >= 236 && px <= 304) hov = { r, key: 'minus' }; else if (px >= 416 && px <= 484) hov = { r, key: 'plus' }; }
        else if (px >= 28 && px <= PW - 28) hov = { r, key: 'btn' };
      }
      this.setHover(hov);
      if (click && hov) { (hov.key === 'btn' ? hov.r.act : hov.r[hov.key])(); this.dirty = true; this.app.buzz && this.app.buzz(1, 0.3, 30); }
      return { hit, t };
    }
    setHover(h) {
      const same = (h && this.hover && h.r === this.hover.r && h.key === this.hover.key) || (!h && !this.hover);
      if (!same) { this.hover = h; this.dirty = true; }
    }
    quad(loco) {
      if (this.dirty) this.draw();
      const f = this.frame(loco);
      return { tex: this.tex, pos: f.c, right: f.right, up: f.up, w: this.w, h: this.h };
    }
  }

  // floating message line in front of your eyes
  class Hud {
    constructor(gfx) {
      this.g = gfx; this.cv = V.canvas(512, 96); this.cx = this.cv.getContext('2d');
      this.tex = gfx.texture(this.cv, { mips: false, clamp: true });
      this.text = ''; this.until = 0; this.pos = null;
    }
    say(text, ms = 3500) {
      this.text = text; this.until = performance.now() + ms;
      const x = this.cx;
      x.clearRect(0, 0, 512, 96);
      x.fillStyle = 'rgba(10,6,5,0.78)'; x.fillRect(0, 10, 512, 76);
      x.font = '28px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#efe6cf';
      const words = text.split(' '); let line = '', lines = [];
      for (const w of words) { const t = line ? line + ' ' + w : w; if (x.measureText(t).width > 480) { lines.push(line); line = w; } else line = t; }
      lines.push(line);
      lines.slice(0, 2).forEach((l, i, a) => x.fillText(l, 256, 48 + (i - (a.length - 1) / 2) * 30));
      this.g.updateTexture(this.tex, this.cv);
    }
    quad(headW, headQ, dt) {
      const left = this.until - performance.now();
      if (left <= 0) return null;
      const yaw = M.yawOf(headQ);
      const want = [headW[0] - Math.sin(yaw) * 1.3, headW[1] - 0.28, headW[2] - Math.cos(yaw) * 1.3];
      if (!this.pos || M.dist(this.pos, want) > 3) this.pos = want.slice();
      else M.lerp(this.pos, want, Math.min(1, dt * 4), this.pos);
      const toHead = M.norm([headW[0] - this.pos[0], 0, headW[2] - this.pos[2]]);
      const right = [-toHead[2], 0, toHead[0]];
      return { tex: this.tex, pos: this.pos, right, up: [0, 1, 0], w: 0.62, h: 0.116, alpha: Math.min(1, left / 400), noDepth: true };
    }
  }

  V.Panel = Panel;
  V.Hud = Hud;
})(globalThis.V || (globalThis.V = {}));
