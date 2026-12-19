// Vorm - tiny WebGL2 renderer with the washed-out, smeared Kord look baked into the shaders.
(function (V) {
  'use strict';
  const M = V.m;

  const COMMON = `
uniform vec3 uCam; uniform vec3 uFog; uniform float uFogDen; uniform vec3 uSun; uniform float uTime;
vec3 grade(vec3 c){
  c = c * vec3(0.98, 1.03, 0.9) + vec3(0.012, 0.016, 0.004);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, 1.1);
  return c;
}
vec3 fogit(vec3 c, vec3 w){
  float d = length(w - uCam) * uFogDen;
  float f = 1.0 - exp(-d * d);
  // haze is brighter low on the horizon, like overexposed old camera footage
  return mix(c, uFog, clamp(f, 0.0, 1.0));
}`;

  const SRC = {
    world: [`#version 300 es
in vec3 aPos; in vec3 aNrm; in vec2 aUV; in vec3 aCol;
uniform mat4 uVP; uniform mat4 uModel;
out vec3 vN; out vec2 vUV; out vec3 vCol; out vec3 vW;
void main(){ vec4 w = uModel * vec4(aPos, 1.0); vW = w.xyz; vN = mat3(uModel) * aNrm; vUV = aUV; vCol = aCol; gl_Position = uVP * w; }`,
    `#version 300 es
precision highp float;
${COMMON}
uniform sampler2D uTex; uniform vec3 uTint; uniform float uCut; uniform float uUnlit;
in vec3 vN; in vec2 vUV; in vec3 vCol; in vec3 vW;
out vec4 o;
void main(){
  vec4 t = texture(uTex, vUV);
  if (t.a < uCut) discard;
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  float ndl = dot(n, uSun);
  float lit = mix(0.58, 1.12, clamp(ndl * 0.65 + 0.35, 0.0, 1.0));
  lit = mix(lit, 1.0, uUnlit);
  vec3 c = t.rgb * vCol * uTint * lit;
  o = vec4(grade(fogit(c, vW)), 1.0);
}`],

    grass: [`#version 300 es
in vec3 aPos; in vec2 aUV; in vec4 aInst;
uniform mat4 uVP; uniform vec3 uCam; uniform float uTile; uniform float uTime; uniform float uFade;
uniform highp sampler2D uH; uniform vec3 uHInfo; // origin, cell, N
out vec2 vUV; out vec3 vW; out float vShade;
float hAt(vec2 p){
  vec2 f = (p - vec2(uHInfo.x)) / uHInfo.y;
  f = clamp(f, vec2(0.0), vec2(uHInfo.z - 1.001));
  ivec2 i = ivec2(floor(f)); vec2 u = fract(f);
  float a = texelFetch(uH, i, 0).r, b = texelFetch(uH, i + ivec2(1, 0), 0).r;
  float c = texelFetch(uH, i + ivec2(0, 1), 0).r, d = texelFetch(uH, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
void main(){
  vec2 p = aInst.xy - uTile * floor((aInst.xy - uCam.xz) / uTile + 0.5);
  float dist = length(p - uCam.xz);
  float s = aInst.z * (1.0 - smoothstep(uFade * 0.6, uFade, dist));
  if (length(p) > 200.0) s = 0.0;
  float c = cos(aInst.w), sn = sin(aInst.w);
  vec3 lp = aPos * s;
  lp.xz = vec2(c * lp.x - sn * lp.z, sn * lp.x + c * lp.z);
  float sway = sin(uTime * 1.7 + p.x * 0.35 + p.y * 0.21) * 0.07 * aPos.y;
  lp.x += sway; lp.z += sway * 0.6;
  vec3 w = vec3(p.x, hAt(p) - 0.03, p.y) + lp;
  vW = w; vUV = aUV; vShade = 0.55 + 0.55 * (1.0 - aUV.y) + 0.15 * fract(aInst.w * 7.13);
  gl_Position = uVP * vec4(w, 1.0);
}`,
    `#version 300 es
precision highp float;
${COMMON}
uniform sampler2D uTex;
in vec2 vUV; in vec3 vW; in float vShade;
out vec4 o;
void main(){
  vec4 t = texture(uTex, vUV);
  if (t.a < 0.5) discard;
  vec3 c = t.rgb * vShade;
  o = vec4(grade(fogit(c, vW)), 1.0);
}`],

    skin: [`#version 300 es
in vec3 aPos; in vec3 aNrm; in vec2 aUV; in vec4 aJ; in vec4 aW;
uniform mat4 uVP; uniform mat4 uBones[32];
out vec3 vN; out vec2 vUV; out vec3 vW;
void main(){
  mat4 sk = aW.x * uBones[int(aJ.x)] + aW.y * uBones[int(aJ.y)] + aW.z * uBones[int(aJ.z)] + aW.w * uBones[int(aJ.w)];
  vec4 w = sk * vec4(aPos, 1.0);
  vW = w.xyz; vN = mat3(sk) * aNrm; vUV = aUV;
  gl_Position = uVP * w;
}`,
    `#version 300 es
precision highp float;
${COMMON}
uniform sampler2D uTex; uniform vec3 uTint;
in vec3 vN; in vec2 vUV; in vec3 vW;
out vec4 o;
void main(){
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  float lit = mix(0.5, 1.15, clamp(dot(n, uSun) * 0.6 + 0.4, 0.0, 1.0));
  vec3 c = texture(uTex, vUV).rgb * uTint * lit;
  o = vec4(grade(fogit(c, vW)), 1.0);
}`],

    sky: [`#version 300 es
in vec3 aPos;
uniform mat4 uVP; uniform vec3 uCam;
out vec3 vDir;
void main(){ vDir = aPos; vec4 p = uVP * vec4(uCam + aPos * 600.0, 1.0); gl_Position = p.xyww; }`,
    `#version 300 es
precision highp float;
${COMMON}
uniform sampler2D uTex;
in vec3 vDir;
out vec4 o;
void main(){
  vec3 d = normalize(vDir);
  float e = d.y;
  vec3 zen = vec3(0.4, 0.52, 0.6), hor = vec3(0.86, 0.9, 0.8);
  vec3 c = mix(hor, zen, pow(clamp(e, 0.0, 1.0), 0.5));
  // one smeared cloud layer projected onto a flat sky
  vec2 uv = d.xz / (max(e, 0.0) + 0.12) * 0.22 + vec2(uTime * 0.0025, uTime * 0.001);
  float cl = texture(uTex, uv).r;
  float cl2 = texture(uTex, uv + uSun.xz * 0.04).r;
  cl = smoothstep(0.38, 0.72, cl);
  float under = smoothstep(0.38, 0.72, cl2);
  vec3 cloudCol = mix(vec3(1.0, 0.98, 0.83), vec3(0.66, 0.68, 0.66), clamp(under - cl * 0.7, 0.0, 1.0) * 0.8);
  c = mix(c, cloudCol, cl * smoothstep(0.0, 0.18, e) * 0.95);
  c += vec3(1.0, 0.93, 0.7) * pow(max(dot(d, uSun), 0.0), 18.0) * 0.45;
  c = mix(c, hor, smoothstep(0.12, -0.02, e));
  o = vec4(grade(c), 1.0);
}`],

    sprite: [`#version 300 es
in vec3 aPos; in vec2 aUV;
uniform mat4 uVP; uniform vec3 uCenter; uniform vec3 uRight; uniform vec3 uUp; uniform vec2 uSize;
out vec2 vUV; out vec3 vW;
void main(){ vec3 w = uCenter + uRight * aPos.x * uSize.x + uUp * aPos.y * uSize.y; vW = w; vUV = aUV; gl_Position = uVP * vec4(w, 1.0); }`,
    `#version 300 es
precision highp float;
uniform sampler2D uTex; uniform float uAlpha;
in vec2 vUV; in vec3 vW;
out vec4 o;
void main(){ vec4 t = texture(uTex, vUV); if (t.a < 0.1) discard; o = vec4(t.rgb, t.a * uAlpha); }`],
  };

  class GFX {
    constructor(canvas) {
      const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, stencil: false, xrCompatible: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!V.TEST_MODE });
      if (!gl) throw new Error('WebGL2 is not available on this device');
      this.gl = gl;
      this.canvas = canvas;
      this.progs = {};
      for (const [k, [vs, fs]] of Object.entries(SRC)) this.progs[k] = this.program(vs, fs);
      this.white = this.texture(null, { size: 1, data: new Uint8Array([255, 255, 255, 255]) });
      this.quad = this.mesh({ pos: new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), uv: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), idx: new Uint16Array([0, 1, 2, 0, 2, 3]) });
      this.sky = this.mesh(skySphere());
      this.fog = [0.86, 0.88, 0.8];
      this.fogDen = 0.0042;
      this.sun = M.norm([-0.45, 0.62, -0.62]);
      this.time = 0;
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
    }

    program(vs, fs) {
      const gl = this.gl;
      const sh = (type, src) => {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader: ' + gl.getShaderInfoLog(s) + '\n' + src.split('\n').slice(0, 4).join('\n'));
        return s;
      };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      const names = ['aPos', 'aNrm', 'aUV', 'aCol', 'aJ', 'aW', 'aInst'];
      names.forEach((n, i) => gl.bindAttribLocation(p, i, n));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Link: ' + gl.getProgramInfoLog(p));
      const u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); const name = info.name.replace('[0]', ''); u[name] = gl.getUniformLocation(p, info.name); }
      return { p, u };
    }

    // data: {pos, nrm?, uv?, col?, jnt?, wgt?, idx, inst?}
    mesh(d) {
      const gl = this.gl, vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buf = (arr, loc, size, type = gl.FLOAT, divisor = 0) => {
        const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, type, false, 0, 0);
        if (divisor) gl.vertexAttribDivisor(loc, divisor);
        return b;
      };
      buf(d.pos, 0, 3);
      if (d.nrm) buf(d.nrm, 1, 3); else gl.vertexAttrib3f(1, 0, 1, 0);
      if (d.uv) buf(d.uv, 2, 2);
      if (d.col) buf(d.col, 3, 3); else gl.vertexAttrib3f(3, 1, 1, 1);
      if (d.jnt) buf(d.jnt, 4, 4, gl.UNSIGNED_BYTE);
      if (d.wgt) buf(d.wgt, 5, 4);
      if (d.inst) buf(d.inst, 6, 4, gl.FLOAT, 1);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao, count: d.idx.length, itype: d.idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, instances: d.inst ? d.inst.length / 4 : 0 };
    }

    // src: canvas / ImageBitmap / image, or {size,data}
    texture(src, o = {}) {
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, o.size, o.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, o.data);
      const wrap = o.clamp ? gl.CLAMP_TO_EDGE : gl.REPEAT;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, o.clampT ? gl.CLAMP_TO_EDGE : wrap);
      if (o.mips !== false && src) {
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, o.nearest ? gl.NEAREST_MIPMAP_LINEAR : gl.LINEAR_MIPMAP_LINEAR);
      } else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, o.nearest ? gl.NEAREST : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, o.nearest ? gl.NEAREST : gl.LINEAR);
      return t;
    }
    updateTexture(t, src) { const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); }

    floatTexture(w, h, data) {
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, w, h, 0, gl.RED, gl.FLOAT, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }

    use(name, vp, cam) {
      const gl = this.gl, pr = this.progs[name];
      gl.useProgram(pr.p);
      const u = pr.u;
      if (u.uVP) gl.uniformMatrix4fv(u.uVP, false, vp);
      if (u.uCam) gl.uniform3fv(u.uCam, cam);
      if (u.uFog) gl.uniform3fv(u.uFog, this.fog);
      if (u.uFogDen) gl.uniform1f(u.uFogDen, this.fogDen);
      if (u.uSun) gl.uniform3fv(u.uSun, this.sun);
      if (u.uTime) gl.uniform1f(u.uTime, this.time);
      return u;
    }
    bindTex(u, t, unit = 0, name = 'uTex') { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); if (u[name]) gl.uniform1i(u[name], unit); }
    draw(m) {
      const gl = this.gl;
      gl.bindVertexArray(m.vao);
      if (m.instances) gl.drawElementsInstanced(gl.TRIANGLES, m.count, m.itype, 0, m.instances);
      else gl.drawElements(gl.TRIANGLES, m.count, m.itype, 0);
    }
  }

  function skySphere() {
    const pos = [], idx = [], W = 24, H = 12;
    for (let j = 0; j <= H; j++) for (let i = 0; i <= W; i++) {
      const th = (j / H) * Math.PI, ph = (i / W) * Math.PI * 2;
      pos.push(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph));
    }
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const a = j * (W + 1) + i, b = a + W + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    return { pos: new Float32Array(pos), idx: new Uint16Array(idx) };
  }

  V.GFX = GFX;
})(globalThis.V || (globalThis.V = {}));
