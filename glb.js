// Vorm - minimal GLB reader for skinned rigs (no libraries).
// Produces plain data: joints, rest pose, inverse bind matrices, meshes merged per material,
// embedded PNG bytes, and the finger open/closed poses from the rig's own animation clips.
(function (V) {
  'use strict';
  const COMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const CTOR = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

  function parseGLB(ab) {
    const dv = new DataView(ab);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file');
    let off = 12, json = null, bin = null;
    while (off < ab.byteLength) {
      const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, off + 8, len)));
      else if (type === 0x004e4942) bin = new Uint8Array(ab, off + 8, len);
      off += 8 + len;
    }
    if (!json || !bin) throw new Error('GLB missing chunks');

    // read an accessor into a tightly packed typed array (floats if normalized/asFloat)
    function accessor(i, asFloat) {
      const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
      const n = COMP[a.type], C = CTOR[a.componentType], bpe = C.BYTES_PER_ELEMENT;
      const stride = bv.byteStride || n * bpe, base = (bv.byteOffset || 0) + (a.byteOffset || 0);
      const out = asFloat || a.normalized ? new Float32Array(a.count * n) : new C(a.count * n);
      const view = new DataView(bin.buffer, bin.byteOffset);
      const norm = a.normalized ? NORM[a.componentType] : 1;
      for (let k = 0; k < a.count; k++) {
        for (let c = 0; c < n; c++) {
          const p = base + k * stride + c * bpe;
          let v;
          switch (a.componentType) {
            case 5126: v = view.getFloat32(p, true); break;
            case 5121: v = view.getUint8(p); break;
            case 5123: v = view.getUint16(p, true); break;
            case 5125: v = view.getUint32(p, true); break;
            case 5120: v = view.getInt8(p); break;
            case 5122: v = view.getInt16(p, true); break;
          }
          out[k * n + c] = a.normalized ? Math.max(v / norm, -1) : v;
        }
      }
      return out;
    }
    return { json, bin, accessor };
  }

  // Build a rig template from a GLB with one skin.
  function buildRig(ab) {
    const { json, bin, accessor } = parseGLB(ab);
    const skin = json.skins[0];
    const nodes = json.nodes;
    const parentOf = new Array(nodes.length).fill(-1);
    nodes.forEach((n, i) => (n.children || []).forEach((c) => (parentOf[c] = i)));
    const jointNodes = skin.joints;
    const nodeToJoint = new Map(jointNodes.map((n, j) => [n, j]));
    const joints = jointNodes.map((ni, j) => {
      const n = nodes[ni];
      let p = parentOf[ni];
      return {
        name: n.name,
        parent: p >= 0 && nodeToJoint.has(p) ? nodeToJoint.get(p) : -1,
        t: (n.translation || [0, 0, 0]).slice(),
        r: (n.rotation || [0, 0, 0, 1]).slice(),
        s: (n.scale || [1, 1, 1]).slice(),
      };
    });
    // parents must come before children for single-pass world updates
    const order = [];
    const seen = new Set();
    const visit = (j) => { if (seen.has(j)) return; if (joints[j].parent >= 0) visit(joints[j].parent); seen.add(j); order.push(j); };
    joints.forEach((_, j) => visit(j));
    const ibm = accessor(skin.inverseBindMatrices, true);

    // merge every skinned primitive by material
    const groups = new Map();
    nodes.forEach((n) => {
      if (n.mesh === undefined) return;
      for (const prim of json.meshes[n.mesh].primitives) {
        const mat = prim.material || 0;
        if (!groups.has(mat)) groups.set(mat, { mat, pos: [], nrm: [], uv: [], jnt: [], wgt: [], idx: [], count: 0, names: [] });
        const g = groups.get(mat);
        const A = prim.attributes;
        const pos = accessor(A.POSITION, true), nrm = accessor(A.NORMAL, true);
        const uv = A.TEXCOORD_0 !== undefined ? accessor(A.TEXCOORD_0, true) : new Float32Array((pos.length / 3) * 2);
        const jnt = accessor(A.JOINTS_0, false), wgt = accessor(A.WEIGHTS_0, true);
        const vc = pos.length / 3;
        const idx = prim.indices !== undefined ? accessor(prim.indices, false) : Uint32Array.from({ length: vc }, (_, i) => i);
        for (let i = 0; i < pos.length; i++) { g.pos.push(pos[i]); g.nrm.push(nrm[i]); }
        for (let i = 0; i < uv.length; i++) g.uv.push(uv[i]);
        for (let i = 0; i < jnt.length; i++) { g.jnt.push(jnt[i]); g.wgt.push(wgt[i]); }
        for (let i = 0; i < idx.length; i++) g.idx.push(idx[i] + g.count);
        g.count += vc;
        g.names.push(n.name);
      }
    });
    const meshes = [...groups.values()].map((g) => {
      // normalise weights so a bad export never shrinks verts
      for (let v = 0; v < g.count; v++) {
        let s = g.wgt[v * 4] + g.wgt[v * 4 + 1] + g.wgt[v * 4 + 2] + g.wgt[v * 4 + 3];
        if (s <= 0) { g.wgt[v * 4] = 1; s = 1; }
        for (let c = 0; c < 4; c++) g.wgt[v * 4 + c] /= s;
      }
      return {
        mat: g.mat, names: g.names, count: g.count,
        pos: new Float32Array(g.pos), nrm: new Float32Array(g.nrm), uv: new Float32Array(g.uv),
        jnt: new Uint8Array(g.jnt), wgt: new Float32Array(g.wgt),
        idx: g.count > 65535 ? new Uint32Array(g.idx) : new Uint16Array(g.idx),
      };
    });

    const materials = (json.materials || []).map((m) => {
      const pbr = m.pbrMetallicRoughness || {};
      const t = pbr.baseColorTexture ? json.textures[pbr.baseColorTexture.index] : null;
      return { name: m.name || '', color: pbr.baseColorFactor || [1, 1, 1, 1], image: t ? t.source : -1 };
    });
    const images = (json.images || []).map((im) => {
      const bv = json.bufferViews[im.bufferView];
      return { mime: im.mimeType || 'image/png', bytes: bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength) };
    });

    // finger clips: two keys each (open -> closed). CUBICSPLINE stores [in, value, out] per key.
    const clips = {};
    for (const an of json.animations || []) {
      const chans = [];
      for (const ch of an.channels) {
        if (ch.target.path !== 'rotation' || !nodeToJoint.has(ch.target.node)) continue;
        const s = an.samplers[ch.sampler];
        const out = accessor(s.output, true);
        const keys = json.accessors[s.input].count;
        const cubic = s.interpolation === 'CUBICSPLINE';
        const at = (k) => { const b = cubic ? (3 * k + 1) * 4 : k * 4; return [out[b], out[b + 1], out[b + 2], out[b + 3]]; };
        chans.push({ j: nodeToJoint.get(ch.target.node), a: V.m.qnorm(at(0)), b: V.m.qnorm(at(keys - 1)) });
      }
      clips[an.name] = chans;
    }
    const byName = {};
    joints.forEach((jt, j) => (byName[jt.name] = j));
    return { joints, order, ibm, meshes, materials, images, clips, byName };
  }

  V.parseGLB = parseGLB;
  V.buildRig = buildRig;
  V.b64ToBuffer = (b64) => {
    const s = atob(b64), u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u.buffer;
  };
})(globalThis.V || (globalThis.V = {}));
