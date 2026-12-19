// Vorm - procedural low-res textures drawn on canvases (smeared, stretched, a bit wrong on purpose).
(function (V) {
  'use strict';
  const M = V.m;
  const cv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // fill a canvas from a per-pixel function returning [r,g,b,a] in 0..255
  function paint(w, h, fn) {
    const c = cv(w, h), x = c.getContext('2d'), im = x.createImageData(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const p = fn(i, j), k = (j * w + i) * 4;
      im.data[k] = p[0]; im.data[k + 1] = p[1]; im.data[k + 2] = p[2]; im.data[k + 3] = p.length > 3 ? p[3] : 255;
    }
    x.putImageData(im, 0, 0);
    return c;
  }
  // tileable fractal noise
  function fbm(noise, x, y, per, oct) {
    let s = 0, a = 0.5, f = 1, n = 0;
    for (let o = 0; o < oct; o++) {
      // sample four corners for tiling
      const p = per * f, u = x * f, v = y * f;
      const tx = (u % p) / p, ty = (v % p) / p;
      const n00 = noise(u % p, v % p), n10 = noise((u % p) - p, v % p), n01 = noise(u % p, (v % p) - p), n11 = noise((u % p) - p, (v % p) - p);
      const val = n00 * (1 - tx) * (1 - ty) + n10 * tx * (1 - ty) + n01 * (1 - tx) * ty + n11 * tx * ty;
      s += val * a; n += a; a *= 0.5; f *= 2;
    }
    return s / n;
  }
  const clamp255 = (v) => Math.max(0, Math.min(255, v | 0));

  function makeTextures() {
    const n1 = V.makeNoise(11), n2 = V.makeNoise(23), n3 = V.makeNoise(31), r = M.rng(5);
    const T = {};

    // ground: blurry green with dry yellow streaks, smeared vertically
    T.ground = paint(32, 32, (i, j) => {
      const a = fbm(n1, i * 0.25, j * 0.06, 8, 3), b = fbm(n2, i * 0.5, j * 0.5, 16, 2);
      const g = 0.75 + 0.5 * (a - 0.5) + 0.25 * (b - 0.5) + (r() - 0.5) * 0.12;
      return [clamp255(70 * g + 24 * a), clamp255(108 * g), clamp255(40 * g)];
    });
    // bark: grey-brown vertical streaks
    T.bark = paint(16, 64, (i, j) => {
      const a = fbm(n2, i * 0.5, j * 0.05, 8, 3), k = 0.6 + 0.6 * a + (r() - 0.5) * 0.15;
      return [clamp255(98 * k), clamp255(88 * k), clamp255(74 * k)];
    });
    // leaves: dark blotchy green
    T.leaves = paint(32, 32, (i, j) => {
      const a = fbm(n3, i * 0.3, j * 0.3, 9.6, 3), k = 0.55 + 0.8 * a + (r() - 0.5) * 0.25;
      return [clamp255(44 * k), clamp255(78 * k), clamp255(30 * k)];
    });
    // rock: grey noise
    T.rock = paint(32, 32, (i, j) => {
      const a = fbm(n1, i * 0.2, j * 0.2, 6.4, 3), k = 0.7 + 0.6 * (a - 0.5) + (r() - 0.5) * 0.2;
      return [clamp255(150 * k), clamp255(148 * k), clamp255(138 * k)];
    });
    // old wood planks
    T.wood = paint(32, 32, (i, j) => {
      const a = fbm(n2, i * 0.08, j * 0.4, 2.56, 2), plank = (j % 8 === 0) ? 0.55 : 1;
      const k = (0.75 + 0.5 * a + (r() - 0.5) * 0.12) * plank;
      return [clamp255(120 * k), clamp255(96 * k), clamp255(70 * k)];
    });
    // grass tuft: a fan of blades, alpha cut
    {
      const c = cv(32, 32), x = c.getContext('2d');
      x.clearRect(0, 0, 32, 32);
      for (let b = 0; b < 9; b++) {
        const bx = 8 + r() * 16, top = 2 + r() * 12, lean = (r() - 0.5) * 14;
        const g = 0.55 + r() * 0.45;
        x.strokeStyle = `rgb(${(58 + 50 * r()) * g | 0},${(96 + 46 * r()) * g | 0},${(26 + 22 * r()) * g | 0})`;
        x.lineWidth = 1.6 + r() * 1.4;
        x.beginPath(); x.moveTo(bx, 32); x.quadraticCurveTo(bx + lean * 0.3, (32 + top) / 2, bx + lean, top); x.stroke();
      }
      T.tuft = c;
    }
    // clouds: tileable puffy noise, linear filtered later (the smear is the point)
    T.clouds = paint(128, 128, (i, j) => {
      const a = fbm(n3, i / 128 * 6, j / 128 * 6, 6, 5);
      const v = clamp255((a - 0.25) * 2 * 255);
      return [v, v, v];
    });
    // tree line silhouette for the far horizon ring
    {
      const c = cv(256, 64), x = c.getContext('2d');
      x.clearRect(0, 0, 256, 64);
      for (let k = 0; k < 70; k++) {
        const cx = r() * 256, cy = 40 + r() * 16, rad = 7 + r() * 13, g = 0.6 + r() * 0.5;
        x.fillStyle = `rgb(${34 * g | 0},${58 * g | 0},${28 * g | 0})`;
        for (const dx of [-256, 0, 256]) { x.beginPath(); x.arc(cx + dx, cy - rad * 0.4, rad, 0, Math.PI * 2); x.fill(); }
      }
      x.fillStyle = 'rgb(30,52,26)'; x.fillRect(0, 48, 256, 16);
      T.treeline = c;
    }
    // sign board with painted red Russian lettering
    {
      const c = cv(128, 48), x = c.getContext('2d');
      x.drawImage(T.wood, 0, 0, 128, 48);
      x.fillStyle = 'rgba(40,20,10,0.25)'; x.fillRect(0, 0, 128, 48);
      x.save(); x.translate(64, 27); x.rotate(-0.04); x.scale(1.15, 0.92);
      x.font = 'bold 26px Georgia, "Times New Roman", serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillStyle = '#8a0f0b'; x.fillText('ВОРМ', 0, 0);
      x.fillStyle = 'rgba(150,20,14,0.7)'; x.fillRect(-26, 9, 3, 9); x.fillRect(14, 10, 2, 12); // drips
      x.restore();
      T.sign = c;
    }
    return T;
  }

  function nameTag(name, color) {
    const c = cv(256, 64), x = c.getContext('2d');
    x.clearRect(0, 0, 256, 64);
    x.font = 'bold 30px Georgia, "Times New Roman", serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.lineWidth = 6; x.strokeStyle = 'rgba(0,0,0,0.85)'; x.strokeText(name, 128, 34);
    x.fillStyle = color || '#f2efe4'; x.fillText(name, 128, 34);
    return c;
  }

  V.makeTextures = makeTextures;
  V.nameTag = nameTag;
  V.canvas = cv;
})(globalThis.V || (globalThis.V = {}));
