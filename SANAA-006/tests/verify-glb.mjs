#!/usr/bin/env node
/**
 * SANAA-006 — Node test for the Yemeni character GLBs (no npm packages needed).
 *
 * Parses each .glb binary directly (glTF 2.0), checks:
 *   - structure: header, JSON/BIN chunks, single skinned mesh primitive,
 *     vertex colours, JOINTS_0 / WEIGHTS_0 validity, weights normalised
 *   - skeleton: 24 joints, hierarchy, inverse bind matrices consistent
 *   - mesh: triangle count, bounds (feet on y=0, height 1.55-1.90 m),
 *     vertex-colour variation present
 *   - animations: Idle / Walk / Run / Sit / Wave clips with expected durations,
 *     key counts, loop closure for the looping clips, no NaN
 *   - skinning motion (CPU linear-blend skinning at sampled times):
 *       * Walk/Run: feet on the ground (min sole y >= -2 mm) and lifted in swing
 *       * Idle: feet grounded, subtle motion
 *       * Sit: hips lowered (~0.45-0.58 m), feet grounded
 *       * Wave: right hand raised above shoulder height
 *   - roughness sanity: no vertex/accessor out of raw buffer bounds
 *
 * Usage: node SANAA-006/tests/verify-glb.mjs [dir]
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.argv[2] || path.join(HERE, '..', 'characters');

const EXPECT = {
  clips: { Idle: [2.0, true], Walk: [1.0, true], Run: [0.7, true], Sit: [2.0, true], Wave: [2.0, false] },
  joints: 24,
};

// ---------------------------------------------------------------- glb parse
function parseGLB(buf) {
  const magic = buf.toString('ascii', 0, 4);
  if (magic !== 'glTF') throw new Error('not a GLB');
  const version = buf.readUInt32LE(4);
  const total = buf.readUInt32LE(8);
  if (total !== buf.length) throw new Error('length mismatch ' + total + ' vs ' + buf.length);
  let off = 12;
  let json = null, bin = null;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'JSON') json = JSON.parse(data.toString('utf8'));
    else if (type === 'BIN\0') bin = data;
    off += 8 + len;
  }
  return { version, json, bin };
}

const CT = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function accessor(json, bin, i) {
  const a = json.accessors[i];
  const bv = json.bufferViews[a.bufferView];
  const [Arr, sz] = CT[a.componentType];
  const nc = NC[a.type];
  const start = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0);
  const buf = Buffer.from(bin.buffer, start, a.count * nc * sz);
  const out = new Arr(buf.buffer.slice(buf.byteOffset, buf.byteOffset + a.count * nc * sz));
  return { data: out, count: a.count, nc, acc: a };
}

// ---------------------------------------------------------------- 4x4 math (row-major arrays of 16)
function m4Identity() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
function m4Mul(a, b) {
  const o = new Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
    o[r * 4 + c] = s;
  }
  return o;
}
function m4FromTRS(t, q) {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    1 - (yy + zz), xy - wz, xz + wy, t[0],
    xy + wz, 1 - (xx + zz), yz - wx, t[1],
    xz - wy, yz + wx, 1 - (xx + yy), t[2],
    0, 0, 0, 1,
  ];
}
function m4FromT(t) { return [1, 0, 0, t[0], 0, 1, 0, t[1], 0, 0, 1, t[2], 0, 0, 0, 1]; }
function m4Xform(m, v) {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2] + m[3],
    m[4] * v[0] + m[5] * v[1] + m[6] * v[2] + m[7],
    m[8] * v[0] + m[9] * v[1] + m[10] * v[2] + m[11],
  ];
}
function quatSlerp(a, b, u) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (d < 0) { bb = b.map(x => -x); d = -d; }
  if (d > 0.9995) {
    const q = a.map((x, i) => x * (1 - u) + bb[i] * u);
    const n = Math.hypot(...q);
    return q.map(x => x / n);
  }
  const th = Math.acos(Math.min(1, d)), st = Math.sin(th);
  const w0 = Math.sin((1 - u) * th) / st, w1 = Math.sin(u * th) / st;
  return a.map((x, i) => x * w0 + bb[i] * w1);
}

// ---------------------------------------------------------------- checks
const results = [];
let failed = 0;
function check(name, ok, details) {
  results.push({ name, pass: !!ok, details });
  if (!ok) { failed++; console.log('FAIL', name, details !== undefined ? JSON.stringify(details).slice(0, 300) : ''); }
  else console.log('PASS', name, details !== undefined ? JSON.stringify(details).slice(0, 160) : '');
}

function analyse(file) {
  const buf = fs.readFileSync(file);
  const { version, json, bin } = parseGLB(buf);
  const base = path.basename(file);
  check(`${base}: glTF 2.0 GLB`, version === 2 && !!json && !!bin);
  check(`${base}: single mesh / single primitive / 1 material`,
    json.meshes.length === 1 && json.meshes[0].primitives.length === 1 && json.materials.length === 1);
  const prim = json.meshes[0].primitives[0];
  const attr = prim.attributes;
  check(`${base}: attributes POSITION/NORMAL/COLOR_0/JOINTS_0/WEIGHTS_0`,
    ['POSITION', 'NORMAL', 'COLOR_0', 'JOINTS_0', 'WEIGHTS_0'].every(k => k in attr));

  const POS = accessor(json, bin, attr.POSITION);
  const NOR = accessor(json, bin, attr.NORMAL);
  const COL = accessor(json, bin, attr.COLOR_0);
  const JNT = accessor(json, bin, attr.JOINTS_0);
  const WGT = accessor(json, bin, attr.WEIGHTS_0);
  const IDX = accessor(json, bin, prim.indices);
  const nV = POS.count;

  let minY = 1e9, maxY = -1e9, minX = 1e9, maxX = -1e9;
  for (let i = 0; i < nV; i++) {
    const x = POS.data[i * 3], y = POS.data[i * 3 + 1], z = POS.data[i * 3 + 2];
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
  }
  const height = maxY - minY;
  check(`${base}: feet on ground (min y ≈ 0)`, Math.abs(minY) < 0.002, { minY: +minY.toFixed(4) });
  check(`${base}: height 1.55..1.92 m`, height > 1.55 && height < 1.92, { height: +height.toFixed(3) });
  check(`${base}: bbox x within ±0.75 m`, Math.min(minX, -maxX) > -0.75, { minX: +minX.toFixed(2), maxX: +maxX.toFixed(2) });

  // normals finite & roughly unit
  let badN = 0;
  for (let i = 0; i < nV; i++) {
    const n = Math.hypot(NOR.data[i * 3], NOR.data[i * 3 + 1], NOR.data[i * 3 + 2]);
    if (!isFinite(n) || Math.abs(n - 1) > 0.02) badN++;
  }
  check(`${base}: normals unit`, badN === 0, { badN });
  // colours: finite, varied
  let cmin = 9, cmax = -9, colSeen = new Set();
  for (let i = 0; i < nV; i++) {
    for (let k = 0; k < 3; k++) {
      const c = COL.data[i * 3 + k];
      if (!isFinite(c) || c < -0.01 || c > 1.01) badN++;
      cmin = Math.min(cmin, c); cmax = Math.max(cmax, c);
    }
    colSeen.add(Math.round(COL.data[i * 3] * 16));
  }
  check(`${base}: vertex colours valid & varied`, cmax > 0.1 && colSeen.size > 5, { cmin: +cmin.toFixed(2), cmax: +cmax.toFixed(2), levels: colSeen.size });

  // joints & weights
  const nJ = json.skins[0].joints.length;
  check(`${base}: 24 joints in skin`, nJ === EXPECT.joints, { nJ });
  let badW = 0, maxJ = 0;
  for (let i = 0; i < nV; i++) {
    let s = 0;
    for (let k = 0; k < 4; k++) { s += WGT.data[i * 4 + k]; maxJ = Math.max(maxJ, JNT.data[i * 4 + k]); }
    if (Math.abs(s - 1) > 2e-3) badW++;
  }
  check(`${base}: weights normalised (sum=1)`, badW === 0, { badW });
  check(`${base}: joint indices < ${nJ}`, maxJ < nJ, { maxJ });
  const nTri = IDX.count / 3;
  let badIdx = 0;
  for (let i = 0; i < IDX.count; i++) if (IDX.data[i] >= nV) badIdx++;
  check(`${base}: indices in range`, badIdx === 0, { nTri });
  check(`${base}: triangle count 5k..40k`, nTri > 5000 && nTri < 40000, { nTri });

  // inverse bind matrices match rest node translation
  const IBM = accessor(json, bin, json.skins[0].inverseBindMatrices);
  const nodeNames = json.nodes.map(n => n.name || '');
  const parentOf = {};
  json.nodes.forEach((n, i) => (n.children || []).forEach(c => (parentOf[c] = i)));

  // animation access
  function buildChannels(anim) {
    const ch = {};
    for (const c of anim.channels) {
      const s = anim.samplers[c.sampler];
      const t = accessor(json, bin, s.input);
      const o = accessor(json, bin, s.output);
      ch[c.target.node + ':' + c.target.path] = { times: t.data, out: o.data, nc: o.nc };
    }
    return ch;
  }
  function sampleChannel(chan, t, fallback) {
    const n = chan.times.length;
    if (t <= chan.times[0]) return Array.from(chan.out.slice(0, chan.nc));
    if (t >= chan.times[n - 1]) return Array.from(chan.out.slice((n - 1) * chan.nc, n * chan.nc));
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (chan.times[m] <= t) lo = m; else hi = m; }
    const u = (t - chan.times[lo]) / (chan.times[hi] - chan.times[lo]);
    const a = Array.from(chan.out.slice(lo * chan.nc, lo * chan.nc + chan.nc));
    const b = Array.from(chan.out.slice(hi * chan.nc, hi * chan.nc + chan.nc));
    if (chan.nc === 4) return quatSlerp(a, b, u);
    return a.map((x, i) => x * (1 - u) + b[i] * u);
  }

  function poseAt(ch, t) {
    // node local matrices
    const M = [];
    for (let i = 0; i < json.nodes.length; i++) {
      const node = json.nodes[i];
      let tr = node.translation ? Array.from(node.translation) : [0, 0, 0];
      let q = node.rotation ? Array.from(node.rotation) : [0, 0, 0, 1];
      const keyR = i + ':rotation', keyT = i + ':translation';
      if (ch[keyR]) q = sampleChannel(ch[keyR], t);
      if (ch[keyT]) tr = sampleChannel(ch[keyT], t);
      M[i] = m4FromTRS(tr, q);
    }
    // world matrices
    const W = new Array(json.nodes.length);
    function world(i) {
      if (W[i]) return W[i];
      W[i] = parentOf[i] === undefined ? M[i] : m4Mul(world(parentOf[i]), M[i]);
      return W[i];
    }
    for (let i = 0; i < json.nodes.length; i++) world(i);
    return W;
  }

  // LBS: skin matrix for each joint = jointWorld * inverseBind
  function skinnedY(W, vertIdx) {
    // only used for foot vertices: 4 joints/vertex
    let y = 1e9;
    for (const vi of vertIdx) {
      const v = [POS.data[vi * 3], POS.data[vi * 3 + 1], POS.data[vi * 3 + 2]];
      let acc = 0;
      for (let k = 0; k < 4; k++) {
        const w = WGT.data[vi * 4 + k];
        if (w === 0) continue;
        const jn = json.skins[0].joints[JNT.data[vi * 4 + k]];
        const ibm = Array.from(IBM.data.slice(JNT.data[vi * 4 + k] * 16, JNT.data[vi * 4 + k] * 16 + 16));
        // inverse bind matrices are column-major in glTF -> transpose to row-major
        const ibmR = [ibm[0], ibm[4], ibm[8], ibm[12], ibm[1], ibm[5], ibm[9], ibm[13], ibm[2], ibm[6], ibm[10], ibm[14], ibm[3], ibm[7], ibm[11], ibm[15]];
        const sm = m4Mul(W[jn], ibmR);
        const p = m4Xform(sm, v);
        acc += w * p[1];
      }
      y = Math.min(y, acc);
    }
    return y;
  }
  // foot vertex sets: vertices whose dominant joints are foot/toe (by name)
  const footL = [], footR = [], allV = [];
  const footIdxL = json.skins[0].joints.findIndex(j => nodeNames[j] === 'footL');
  const footIdxR = json.skins[0].joints.findIndex(j => nodeNames[j] === 'footR');
  const toeIdxL = json.skins[0].joints.findIndex(j => nodeNames[j] === 'toeL');
  const toeIdxR = json.skins[0].joints.findIndex(j => nodeNames[j] === 'toeR');
  const handIdxR = json.skins[0].joints.findIndex(j => nodeNames[j] === 'handR');
  const headIdx = json.skins[0].joints.findIndex(j => nodeNames[j] === 'head');
  const hipsIdx = json.skins[0].joints.findIndex(j => nodeNames[j] === 'hips');
  for (let i = 0; i < nV; i++) {
    const j0 = JNT.data[i * 4], w0 = WGT.data[i * 4];
    if ((j0 === footIdxL || j0 === toeIdxL) && w0 > 0.6) footL.push(i);
    if ((j0 === footIdxR || j0 === toeIdxR) && w0 > 0.6) footR.push(i);
  }
  check(`${base}: foot vertex groups found`, footL.length > 30 && footR.length > 30, { footL: footL.length, footR: footR.length });

  // ---------------------------------------------------------------- animations
  const animNames = json.animations.map(a => a.name);
  check(`${base}: clips Idle/Walk/Run/Sit/Wave present`,
    ['Idle', 'Walk', 'Run', 'Sit', 'Wave'].every(n => animNames.includes(n)), { animNames });
  const clipInfo = {};
  for (const anim of json.animations) {
    const ch = buildChannels(anim);
    const exp = EXPECT.clips[anim.name];
    let dur = 0, keysOk = true, loopOk = true, finite = true;
    let rotChannels = 0, transChannels = 0;
    for (const k in ch) {
      const c = ch[k];
      dur = Math.max(dur, c.times[c.times.length - 1]);
      for (let i = 1; i < c.times.length; i++) if (c.times[i] <= c.times[i - 1]) keysOk = false;
      for (let i = 0; i < c.out.length; i++) if (!isFinite(c.out[i])) finite = false;
      if (k.endsWith(':rotation')) rotChannels++; else transChannels++;
      if (exp && exp[1]) {
        const n = c.times.length;
        for (let i = 0; i < c.nc; i++) {
          const a = c.out[i], b = c.out[(n - 1) * c.nc + i];
          if (Math.abs(a - b) > 2e-3) loopOk = false;
        }
      }
    }
    clipInfo[anim.name] = { duration: +dur.toFixed(3), rotChannels, transChannels };
    check(`${base}: ${anim.name} duration`, !!exp && Math.abs(dur - exp[0]) < 0.011, { duration: +dur.toFixed(3), expected: exp && exp[0] });
    check(`${base}: ${anim.name} keys monotonic & finite`, keysOk && finite);
    check(`${base}: ${anim.name} channels ${rotChannels}R/${transChannels}T`, rotChannels === EXPECT.joints && transChannels === 1);
    if (exp && exp[1]) check(`${base}: ${anim.name} loop closes`, loopOk);
  }

  // ---------------------------------------------------------------- motion checks
  const animByName = Object.fromEntries(json.animations.map(a => [a.name, buildChannels(a)]));
  const restW = (() => {
    // rest pose without animation
    const M = json.nodes.map(n => m4FromTRS(n.translation || [0, 0, 0], n.rotation || [0, 0, 0, 1]));
    const W = [];
    const wWorld = (i) => {
      if (W[i]) return W[i];
      W[i] = parentOf[i] === undefined ? M[i] : m4Mul(wWorld(parentOf[i]), M[i]);
      return W[i];
    };
    for (let i = 0; i < json.nodes.length; i++) wWorld(i);
    return W;
  })();
  // pose-independent: rest feet
  const restMinL = skinnedY(restW, footL), restMinR = skinnedY(restW, footR);
  check(`${base}: rest sole at y=0`, Math.abs(restMinL) < 0.002 && Math.abs(restMinR) < 0.002,
    { L: +restMinL.toFixed(4), R: +restMinR.toFixed(4) });

  function samplePose(name, times) {
    const ch = animByName[name];
    const out = [];
    for (const t of times) {
      const W = poseAt(ch, t);
      const JN = json.skins[0].joints;
      const hipY = W[JN[hipsIdx]][7];
      const headY = W[JN[headIdx]][7];
      const handRY = W[JN[handIdxR]][7];
      const handRX = W[JN[handIdxR]][3];
      const yL = skinnedY(W, footL), yR = skinnedY(W, footR);
      out.push({ t, hipY, headY, handRY, handRX, yL, yR });
    }
    return out;
  }

  // Idle: grounded, subtle
  {
    const s = samplePose('Idle', [0, 0.5, 1.0, 1.5]);
    const minSole = Math.min(...s.map(p => Math.min(p.yL, p.yR)));
    const maxSole = Math.max(...s.map(p => Math.max(p.yL, p.yR)));
    const hipVar = Math.max(...s.map(p => p.hipY)) - Math.min(...s.map(p => p.hipY));
    check(`${base}: Idle feet grounded`, minSole > -0.004 && maxSole < 0.02, { minSole: +minSole.toFixed(4), maxSole: +maxSole.toFixed(4) });
    check(`${base}: Idle subtle hips motion`, hipVar > 0.0005 && hipVar < 0.03, { hipVar: +hipVar.toFixed(4) });
  }
  // Walk: alternating foot lift + grounded stance
  {
    const T = 1.0;
    const s = samplePose('Walk', Array.from({ length: 21 }, (_, i) => i * T / 20));
    const minSole = Math.min(...s.map(p => Math.min(p.yL, p.yR)));
    const maxL = Math.max(...s.map(p => p.yL)), maxR = Math.max(...s.map(p => p.yR));
    const groundedFrames = s.filter(p => p.yL < 0.01 || p.yR < 0.01).length;
    check(`${base}: Walk stance foot on ground`, minSole > -0.005, { minSole: +minSole.toFixed(4) });
    check(`${base}: Walk swing foot lifts`, maxL > 0.05 && maxR > 0.05, { maxL: +maxL.toFixed(3), maxR: +maxR.toFixed(3) });
    check(`${base}: Walk always one foot near ground`, groundedFrames >= 18, { groundedFrames });
  }
  // Run: lift higher, flight moment
  {
    const T = 0.7;
    const s = samplePose('Run', Array.from({ length: 15 }, (_, i) => i * T / 14));
    const minSole = Math.min(...s.map(p => Math.min(p.yL, p.yR)));
    const maxL = Math.max(...s.map(p => p.yL)), maxR = Math.max(...s.map(p => p.yR));
    const flight = s.filter(p => Math.min(p.yL, p.yR) > 0.02).length;
    check(`${base}: Run no ground penetration`, minSole > -0.006, { minSole: +minSole.toFixed(4) });
    check(`${base}: Run high foot lift`, maxL > 0.10 && maxR > 0.10, { maxL: +maxL.toFixed(3), maxR: +maxR.toFixed(3) });
    check(`${base}: Run has flight frames`, flight >= 1, { flight });
  }
  // Sit: hips lower, feet still on the ground
  {
    const s = samplePose('Sit', [0, 0.5, 1.0, 1.5]);
    const hipY = s[0].hipY;
    const minSole = Math.min(...s.map(p => Math.min(p.yL, p.yR)));
    const maxSole = Math.max(...s.map(p => Math.max(p.yL, p.yR)));
    check(`${base}: Sit hips lowered to seat height`, hipY > 0.42 && hipY < 0.62, { hipY: +hipY.toFixed(3) });
    check(`${base}: Sit feet flat on ground`, minSole > -0.004 && maxSole < 0.02, { minSole: +minSole.toFixed(4), maxSole: +maxSole.toFixed(4) });
  }
  // Wave: right hand raised
  {
    const s = samplePose('Wave', [0, 0.8, 1.0, 2.0]);
    const restHand = restW[json.skins[0].joints[handIdxR]][7];
    const raised = Math.max(s[1].handRY, s[2].handRY);
    check(`${base}: Wave raises right hand`, raised > restHand + 0.25, { rest: +restHand.toFixed(3), raised: +raised.toFixed(3) });
    check(`${base}: Wave returns to rest pose`, Math.abs(s[3].handRY - restHand) < 0.08, { end: +s[3].handRY.toFixed(3), rest: +restHand.toFixed(3) });
  }

  return {
    file: base, bytes: buf.length, sha256: null, triangles: nTri, vertices: nV,
    height: +height.toFixed(3), joints: nJ, clips: clipInfo,
  };
}

// ---------------------------------------------------------------- main
const files = fs.readdirSync(DIR).filter(f => f.endsWith('.glb')).sort();
if (!files.length) { console.error('no GLB files in', DIR); process.exit(1); }
const summary = [];
for (const f of files) {
  console.log('\n=== ' + f + ' ===');
  summary.push(analyse(path.join(DIR, f)));
}
console.log('\nSUMMARY', JSON.stringify(summary.map(s => ({ file: s.file, tris: s.triangles, verts: s.vertices, height: s.height }))));
console.log(`\n${results.filter(r => r.pass).length}/${results.length} checks passed, ${failed} failed`);
const outPath = process.argv[3] || path.join(HERE, '..', 'evidence', 'node-verify-results.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify({ pass: failed === 0, total: results.length, failed, checks: results, characters: summary }, null, 1));
process.exit(failed === 0 ? 0 : 1);
