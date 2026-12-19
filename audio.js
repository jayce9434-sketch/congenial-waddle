// Vorm - sound. Only the recorded sounds that come with the game, nothing generated:
// hand hits on the ground, the grassland ambience, the Mimic's voice, its footsteps (only in its
// true form) and the sound of it coming out of its disguise.
(function (V) {
  'use strict';

  // the sound files (next to index.html)
  V.SFX = {
    grass: 'Grass_Hit_Sound.mp3',
    ambience: 'Grasslands_Ambience.mp3',
    step: 'Mimic_Footstep_ONLY_when_unmimiced.mp3',
    untransform: 'Mimic_Untransform_Intentionally_Loud.mp3',
  };

  class Sound {
    constructor() { this.ctx = null; this.vol = 0.8; this.buf = {}; }

    start() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = self.AudioContext || self.webkitAudioContext;
      if (!AC) return;
      const c = (this.ctx = new AC());
      this.master = c.createGain(); this.master.gain.value = this.vol; this.master.connect(c.destination);
    }
    setVolume(v) { this.vol = v; if (this.master) this.master.gain.value = v; }

    // decoded sound files arrive here
    loaded(name, buf) {
      this.buf[name] = buf;
      if (name === 'ambience') this.ambience();
    }

    // the field: the ambience is kept as quiet as it was recorded. It fades in and out on its own,
    // so copies are overlapped (each starts while the last one fades) instead of looped with a gap.
    ambience() {
      const c = this.ctx, b = this.buf.ambience;
      if (!c || !b || this.ambOn) return;
      this.ambOn = true;
      this.ambGain = c.createGain(); this.ambGain.gain.value = 1; this.ambGain.connect(this.master);
      const skip = Math.min(0.7, b.duration * 0.1), every = Math.max(1, b.duration - skip - 2.1);
      let next = c.currentTime + 0.05;
      const tick = () => {
        if (!this.ctx) return;
        while (next < c.currentTime + 1.5) {
          const s = c.createBufferSource(); s.buffer = b;
          s.connect(this.ambGain); s.start(next, skip);
          next += every;
        }
      };
      tick(); this.ambTimer = setInterval(tick, 500);
    }

    // a hand hitting something; speed in m/s; side -1 left, +1 right
    tap(kind, speed, side) {
      const c = this.ctx, b = this.buf.grass;
      if (!c || !b || kind === 'wall') return;
      const s = c.createBufferSource(), g = c.createGain();
      s.buffer = b; s.playbackRate.value = 0.93 + Math.random() * 0.14;
      g.gain.value = Math.min(1.1, 0.25 + speed / 3);
      s.connect(g);
      if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = side * 0.4; g.connect(p); p.connect(this.master); }
      else g.connect(this.master);
      s.start();
    }

    // ----- the mimic: one positional voice that follows it around
    mimicSetup() {
      const c = this.ctx; if (!c || this.mPan) return;
      const p = (this.mPan = c.createPanner());
      p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 1.8; p.rolloffFactor = 1.1; p.maxDistance = 200;
      this.mAn = c.createAnalyser(); this.mAn.fftSize = 512; this.mBuf = new Float32Array(512);
      this.mGain = c.createGain(); this.mGain.gain.value = 1.0;
      this.mGain.connect(p); this.mGain.connect(this.mAn); p.connect(this.master);
      // the untransform is meant to be loud: same direction, but no quieter with distance
      const u = (this.uPan = c.createPanner());
      u.panningModel = 'HRTF'; u.distanceModel = 'linear'; u.rolloffFactor = 0; u.refDistance = 1; u.maxDistance = 10000;
      u.connect(this.master);
    }
    mimicPos(pos) {
      if (!this.mPan) return;
      const t = this.ctx.currentTime;
      for (const p of [this.mPan, this.uPan]) {
        if (p.positionX) { p.positionX.setTargetAtTime(pos[0], t, 0.03); p.positionY.setTargetAtTime(pos[1], t, 0.03); p.positionZ.setTargetAtTime(pos[2], t, 0.03); }
        else p.setPosition(pos[0], pos[1], pos[2]);
      }
    }
    playLine(buf, monster) {
      this.mimicSetup(); if (!this.mPan || !buf) return;
      if (this.mSrc) { try { this.mSrc.stop(); } catch (e) {} }
      const c = this.ctx, s = (this.mSrc = c.createBufferSource());
      s.buffer = buf; s.playbackRate.value = monster ? 0.74 : 0.985 + Math.random() * 0.03;
      if (monster) {
        if (!this.mRough) {
          const sh = (this.mRough = c.createWaveShaper()), curve = new Float32Array(256);
          for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 3.2); }
          sh.curve = curve;
          const g = c.createGain(); g.gain.value = 1.5; sh.connect(g); g.connect(this.mGain);
        }
        s.connect(this.mRough);
      } else s.connect(this.mGain);
      s.start();
    }
    mimicLevel() {
      if (!this.mAn) return 0;
      this.mAn.getFloatTimeDomainData(this.mBuf);
      let s = 0; for (let i = 0; i < this.mBuf.length; i++) s += this.mBuf[i] * this.mBuf[i];
      return Math.sqrt(s / this.mBuf.length);
    }
    // the disguise coming off
    untransform(pos) {
      this.mimicSetup(); const c = this.ctx, b = this.buf.untransform;
      if (!c || !b) return;
      if (pos) this.mimicPos(pos);
      const s = c.createBufferSource(); s.buffer = b; s.connect(this.uPan); s.start();
    }
    // its footsteps, only in its true form
    step(k) {
      this.mimicSetup(); const c = this.ctx, b = this.buf.step;
      if (!c || !b) return;
      const s = c.createBufferSource(), g = c.createGain();
      s.buffer = b; s.playbackRate.value = 0.94 + Math.random() * 0.12;
      g.gain.value = 0.6 + 0.6 * k;
      s.connect(g); g.connect(this.mPan); s.start();
    }

    listener(pos, q) {
      const c = this.ctx; if (!c) return;
      const L = c.listener, f = V.m.qrot(q, [0, 0, -1]), u = V.m.qrot(q, [0, 1, 0]);
      if (L.positionX) {
        const t = c.currentTime;
        L.positionX.setTargetAtTime(pos[0], t, 0.02); L.positionY.setTargetAtTime(pos[1], t, 0.02); L.positionZ.setTargetAtTime(pos[2], t, 0.02);
        L.forwardX.setTargetAtTime(f[0], t, 0.02); L.forwardY.setTargetAtTime(f[1], t, 0.02); L.forwardZ.setTargetAtTime(f[2], t, 0.02);
        L.upX.setTargetAtTime(u[0], t, 0.02); L.upY.setTargetAtTime(u[1], t, 0.02); L.upZ.setTargetAtTime(u[2], t, 0.02);
      } else { L.setPosition(pos[0], pos[1], pos[2]); L.setOrientation(f[0], f[1], f[2], u[0], u[1], u[2]); }
    }
  }

  V.Sound = Sound;
})(globalThis.V || (globalThis.V = {}));
