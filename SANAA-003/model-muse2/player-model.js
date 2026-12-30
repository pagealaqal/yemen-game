// SANAA-003 player character — muse2 comparison model (Model 1, realistic direction).
// Pure descriptor + procedural pose function. No renderer imports, so Node tests
// can import this file directly. The preview page turns the descriptor into
// Three.js meshes; a future controller owns world position (no root motion:
// poseAt never returns X/Z translation, only a visual Y bob the caller may ignore).

export const SPEC = Object.freeze({
  height: 1.75, // world units == metres
  shoulderWidth: 0.46,
  capsuleRadius: 0.35, // gameplay collision capsule the model must fit inside
  direction: 'Model 1 (realistic)',
});

export const MATERIALS = Object.freeze({
  thobeMain:  { color: '#f3ead8', roughness: 0.92 },
  thobeShade: { color: '#e8dcc3', roughness: 0.95 },
  thobeDeep:  { color: '#d9c9a8', roughness: 0.95 },
  skin:       { color: '#b07a52', roughness: 0.75 },
  hair:       { color: '#241a14', roughness: 0.9 },
  beltCloth:  { color: '#5e2430', roughness: 0.85 }, // deep maroon embroidered belt
  beltTrim:   { color: '#c9a24b', roughness: 0.45, metalness: 0.55 },
  sheath:     { color: '#8f9299', roughness: 0.35, metalness: 0.8 }, // silvered janbiya sheath
  horn:       { color: '#3a2a1c', roughness: 0.55 }, // janbiya handle
  leather:    { color: '#7a4a26', roughness: 0.8 }, // sandals
  wrapCloth:  { color: '#efe6d2', roughness: 0.95 }, // head wrap
  eyeDark:    { color: '#17110d', roughness: 0.4 },
});

// Joint hierarchy (rest pose). Positions are local to the parent joint.
// World rest heights: hips 0.92, chest 1.30, neck 1.50, head 1.58,
// shoulders 1.42 at x = +/-0.175, knees 0.48, ankles 0.09.
export const JOINTS = Object.freeze([
  { name: 'root',      parent: null,       position: [0, 0, 0] },
  { name: 'hips',      parent: 'root',     position: [0, 0.92, 0] },
  { name: 'spine',     parent: 'hips',     position: [0, 0.18, 0] },
  { name: 'chest',     parent: 'spine',    position: [0, 0.20, 0] },
  { name: 'neck',      parent: 'chest',    position: [0, 0.20, 0] },
  { name: 'head',      parent: 'neck',     position: [0, 0.08, 0] },
  { name: 'shoulderL', parent: 'chest',    position: [-0.175, 0.12, 0] },
  { name: 'elbowL',    parent: 'shoulderL', position: [0, -0.28, 0] },
  { name: 'wristL',    parent: 'elbowL',   position: [0, -0.26, 0] },
  { name: 'shoulderR', parent: 'chest',    position: [0.175, 0.12, 0] },
  { name: 'elbowR',    parent: 'shoulderR', position: [0, -0.28, 0] },
  { name: 'wristR',    parent: 'elbowR',   position: [0, -0.26, 0] },
  { name: 'hipLegL',   parent: 'hips',     position: [-0.10, 0, 0] },
  { name: 'kneeL',     parent: 'hipLegL',  position: [0, -0.44, 0] },
  { name: 'ankleL',    parent: 'kneeL',    position: [0, -0.39, 0] },
  { name: 'hipLegR',   parent: 'hips',     position: [0.10, 0, 0] },
  { name: 'kneeR',     parent: 'hipLegR',  position: [0, -0.44, 0] },
  { name: 'ankleR',    parent: 'kneeR',    position: [0, -0.39, 0] },
]);

const P = (name, joint, kind, material, position, extra = {}) =>
  ({ name, joint, kind, material, position, ...extra });

// Part kinds understood by the preview builder:
// capsule {radius,length} | sphere {radius,scale} | box {size} |
// cylinder {radiusTop,radiusBottom,height,scaleZ} | lathe {profile:[[r,y]..],scaleZ} |
// torus {radius,tube,arc?} (lying flat, rotationX=PI/2 unless rotation given) |
// ringStuds {radius,studRadius,count,scaleZ} (one instanced mesh in preview)
export const PARTS = Object.freeze([
  // --- Thobe: long, straight, slightly tapered, long sleeves ---
  P('thobeSkirt', 'hips', 'lathe', 'thobeShade', [0, 0, 0], {
    scaleZ: 0.80,
    profile: [[0.255, -0.76], [0.242, -0.46], [0.208, -0.16], [0.178, 0.02], [0.172, 0.10]],
  }), // hem at world y=0.16, above the ankles
  P('thobeChest', 'chest', 'lathe', 'thobeMain', [0, 0, 0], {
    scaleZ: 0.80,
    profile: [[0.176, -0.30], [0.192, -0.12], [0.205, 0.02], [0.196, 0.10], [0.160, 0.145], [0.088, 0.16]],
  }), // shoulders/neckline at world y=1.46
  P('collar', 'chest', 'torus', 'thobeDeep', [0, 0.155, 0], { radius: 0.085, tube: 0.018, scaleZ: 0.85 }),
  P('placket', 'chest', 'box', 'thobeShade', [0, 0.045, 0.158], { size: [0.045, 0.20, 0.012] }),
  P('buttonTop', 'chest', 'sphere', 'beltTrim', [0, 0.115, 0.168], { radius: 0.011 }),
  P('buttonMid', 'chest', 'sphere', 'beltTrim', [0, 0.045, 0.168], { radius: 0.011 }),
  P('buttonLow', 'chest', 'sphere', 'beltTrim', [0, -0.025, 0.164], { radius: 0.011 }),

  // --- Wide embroidered belt with a curved janbiya worn at the front ---
  // Cultural dress element only: decorative, not an interactive/usable weapon.
  P('belt', 'hips', 'cylinder', 'beltCloth', [0, 0.10, 0],
    { radiusTop: 0.186, radiusBottom: 0.190, height: 0.13, scaleZ: 0.82 }),
  P('beltTrimTop', 'hips', 'torus', 'beltTrim', [0, 0.163, 0], { radius: 0.187, tube: 0.011, scaleZ: 0.82 }),
  P('beltTrimBottom', 'hips', 'torus', 'beltTrim', [0, 0.037, 0], { radius: 0.191, tube: 0.011, scaleZ: 0.82 }),
  P('beltStuds', 'hips', 'ringStuds', 'beltTrim', [0, 0.10, 0],
    { radius: 0.192, studRadius: 0.013, count: 18, scaleZ: 0.82 }),
  P('janbiyaSheath', 'hips', 'torus', 'sheath', [0.01, 0.055, 0.150], {
    radius: 0.135, tube: 0.027, arc: 2.0, rotation: [0.25, 0, 2.35],
    decorative: true, interactive: false,
    extent: [0.10, 0.135, 0.055], // curved sheath hanging at the front of the belt
  }),
  P('janbiyaHandle', 'hips', 'cylinder', 'horn', [-0.055, 0.155, 0.168], {
    radiusTop: 0.020, radiusBottom: 0.024, height: 0.11, rotation: [0.15, 0, 0.5],
    decorative: true, interactive: false, extent: [0.045, 0.06, 0.03],
  }),
  P('janbiyaPommel', 'hips', 'sphere', 'beltTrim', [-0.082, 0.205, 0.172],
    { radius: 0.026, decorative: true, interactive: false }),

  // --- Head, face, wrapped head cloth ---
  P('neckMesh', 'neck', 'cylinder', 'skin', [0, 0.02, 0],
    { radiusTop: 0.052, radiusBottom: 0.058, height: 0.12 }),
  P('skull', 'head', 'sphere', 'skin', [0, 0.02, 0], { radius: 0.105, scale: [0.92, 1.08, 0.98] }),
  P('nose', 'head', 'box', 'skin', [0, -0.005, 0.102], { size: [0.028, 0.055, 0.030] }),
  P('eyeL', 'head', 'sphere', 'eyeDark', [-0.037, 0.035, 0.094], { radius: 0.0115 }),
  P('eyeR', 'head', 'sphere', 'eyeDark', [0.037, 0.035, 0.094], { radius: 0.0115 }),
  P('browL', 'head', 'box', 'hair', [-0.038, 0.062, 0.096], { size: [0.042, 0.010, 0.012] }),
  P('browR', 'head', 'box', 'hair', [0.038, 0.062, 0.096], { size: [0.042, 0.010, 0.012] }),
  P('beard', 'head', 'sphere', 'hair', [0, -0.062, 0.030], { radius: 0.085, scale: [0.95, 0.92, 0.88] }),
  P('earL', 'head', 'sphere', 'skin', [-0.096, 0.01, 0], { radius: 0.024, scale: [0.45, 1, 0.7] }),
  P('earR', 'head', 'sphere', 'skin', [0.096, 0.01, 0], { radius: 0.024, scale: [0.45, 1, 0.7] }),
  // Wrap cap top is the model's highest point: 1.58 + 0.0764 + 0.12*0.78 = 1.75 exactly.
  P('headWrapCap', 'head', 'sphere', 'wrapCloth', [0, 0.0764, -0.004],
    { radius: 0.12, scale: [1.0, 0.78, 1.0] }),
  P('headWrapBand', 'head', 'torus', 'thobeDeep', [0, 0.048, 0],
    { radius: 0.113, tube: 0.027, rotation: [Math.PI / 2 - 0.10, 0, 0] }),
  P('headWrapKnot', 'head', 'sphere', 'wrapCloth', [0.105, 0.055, -0.02], { radius: 0.034 }),
  P('headWrapTail', 'head', 'box', 'wrapCloth', [0.02, -0.10, -0.115],
    { size: [0.13, 0.26, 0.018], rotation: [0.06, 0, -0.05] }),

  // --- Arms: long thobe sleeves, skin hands ---
  // Outer edge of the upper arm: 0.175 + 0.055 = 0.230 -> shoulder width 0.46.
  P('upperArmL', 'shoulderL', 'capsule', 'thobeMain', [0, -0.14, 0], { radius: 0.055, length: 0.17 }),
  P('upperArmR', 'shoulderR', 'capsule', 'thobeMain', [0, -0.14, 0], { radius: 0.055, length: 0.17 }),
  P('forearmL', 'elbowL', 'capsule', 'thobeMain', [0, -0.13, 0], { radius: 0.045, length: 0.17 }),
  P('forearmR', 'elbowR', 'capsule', 'thobeMain', [0, -0.13, 0], { radius: 0.045, length: 0.17 }),
  P('cuffL', 'elbowL', 'torus', 'thobeDeep', [0, -0.245, 0], { radius: 0.047, tube: 0.012 }),
  P('cuffR', 'elbowR', 'torus', 'thobeDeep', [0, -0.245, 0], { radius: 0.047, tube: 0.012 }),
  P('handL', 'wristL', 'sphere', 'skin', [0, -0.055, 0], { radius: 0.046, scale: [0.78, 1.3, 0.92] }),
  P('handR', 'wristR', 'sphere', 'skin', [0, -0.055, 0], { radius: 0.046, scale: [0.78, 1.3, 0.92] }),

  // --- Legs under the thobe, feet in leather sandals ---
  P('thighL', 'hipLegL', 'capsule', 'thobeShade', [0, -0.22, 0], { radius: 0.075, length: 0.29 }),
  P('thighR', 'hipLegR', 'capsule', 'thobeShade', [0, -0.22, 0], { radius: 0.075, length: 0.29 }),
  P('shinL', 'kneeL', 'capsule', 'skin', [0, -0.195, 0], { radius: 0.050, length: 0.29 }),
  P('shinR', 'kneeR', 'capsule', 'skin', [0, -0.195, 0], { radius: 0.050, length: 0.29 }),
  P('footL', 'ankleL', 'sphere', 'skin', [0, -0.052, 0.045], { radius: 0.055, scale: [0.82, 0.55, 2.15] }),
  P('footR', 'ankleR', 'sphere', 'skin', [0, -0.052, 0.045], { radius: 0.055, scale: [0.82, 0.55, 2.15] }),
  // Sandal sole bottom is the model's lowest point: 0.09 - 0.0775 - 0.0125 = 0.
  P('sandalSoleL', 'ankleL', 'box', 'leather', [0, -0.0775, 0.045], { size: [0.098, 0.025, 0.275] }),
  P('sandalSoleR', 'ankleR', 'box', 'leather', [0, -0.0775, 0.045], { size: [0.098, 0.025, 0.275] }),
  P('sandalStrapL', 'ankleL', 'box', 'leather', [0, -0.030, 0.085], { size: [0.092, 0.014, 0.045] }),
  P('sandalStrapR', 'ankleR', 'box', 'leather', [0, -0.030, 0.085], { size: [0.092, 0.014, 0.045] }),
  P('sandalHeelStrapL', 'ankleL', 'box', 'leather', [0, -0.038, -0.055], { size: [0.088, 0.05, 0.014] }),
  P('sandalHeelStrapR', 'ankleR', 'box', 'leather', [0, -0.038, -0.055], { size: [0.088, 0.05, 0.014] }),
]);

export function jointWorldPositions() {
  const byName = new Map(JOINTS.map((j) => [j.name, j]));
  const cache = new Map();
  const resolve = (name) => {
    if (cache.has(name)) return cache.get(name);
    const joint = byName.get(name);
    const parent = joint.parent ? resolve(joint.parent) : [0, 0, 0];
    const world = joint.position.map((v, i) => v + parent[i]);
    cache.set(name, world);
    return world;
  };
  return Object.fromEntries(JOINTS.map((j) => [j.name, resolve(j.name)]));
}

function partExtent(part) {
  if (part.extent) return part.extent;
  const sz = part.scaleZ ?? 1;
  switch (part.kind) {
    case 'capsule': return [part.radius, part.length / 2 + part.radius, part.radius];
    case 'sphere': {
      const s = part.scale ?? [1, 1, 1];
      return [part.radius * s[0], part.radius * s[1], part.radius * s[2]];
    }
    case 'box': return part.size.map((v) => v / 2);
    case 'cylinder': {
      const r = Math.max(part.radiusTop, part.radiusBottom);
      return [r, part.height / 2, r * sz];
    }
    case 'lathe': {
      const r = Math.max(...part.profile.map(([pr]) => pr));
      const ys = part.profile.map(([, y]) => y);
      return { x: r, z: r * sz, yMin: Math.min(...ys), yMax: Math.max(...ys) };
    }
    case 'torus': {
      const r = part.radius + part.tube;
      return [r, part.tube, r * sz];
    }
    case 'ringStuds': {
      const r = part.radius + part.studRadius;
      return [r, part.studRadius, r * sz];
    }
    default: throw new Error(`unknown part kind: ${part.kind}`);
  }
}

// Rest-pose axis-aligned bounds of the whole model, from the descriptor alone.
export function computeBounds() {
  const joints = jointWorldPositions();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const part of PARTS) {
    const center = part.position.map((v, i) => v + joints[part.joint][i]);
    const ext = partExtent(part);
    if (Array.isArray(ext)) {
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], center[i] - ext[i]);
        max[i] = Math.max(max[i], center[i] + ext[i]);
      }
    } else { // lathe: profile Y range is relative to the joint, not the part centre
      min[0] = Math.min(min[0], center[0] - ext.x);
      max[0] = Math.max(max[0], center[0] + ext.x);
      min[2] = Math.min(min[2], center[2] - ext.z);
      max[2] = Math.max(max[2], center[2] + ext.z);
      min[1] = Math.min(min[1], joints[part.joint][1] + ext.yMin);
      max[1] = Math.max(max[1], joints[part.joint][1] + ext.yMax);
    }
  }
  return {
    min, max,
    size: max.map((v, i) => v - min[i]),
    height: max[1] - min[1],
    // Widest horizontal distance from the vertical axis; must stay inside the
    // 0.35 collision capsule radius.
    maxRadial: Math.max(-min[0], max[0], -min[2], max[2]),
  };
}

export const ANIMATIONS = Object.freeze(['idle', 'walk', 'run', 'jump']);

// Procedural pose at time t (seconds). Returns joint Euler rotations (radians,
// XYZ) plus a visual rootY bob. Root X/Z are always 0: the controller owns
// position, so there is no root motion to fight it.
export function poseAt(mode, t) {
  if (!ANIMATIONS.includes(mode)) throw new Error(`unknown animation: ${mode}`);
  const j = {};
  const set = (name, x = 0, y = 0, z = 0) => { j[name] = [x, y, z]; };
  let rootY = 0;

  if (mode === 'idle') {
    const breath = Math.sin(t * 1.6);
    set('chest', 0.02 * breath, 0, 0);
    set('head', 0.03 * Math.sin(t * 0.7), 0.10 * Math.sin(t * 0.45), 0);
    set('shoulderL', 0.04 * breath, 0, 0.06);
    set('shoulderR', 0.04 * breath, 0, -0.06);
    set('elbowL', -0.12 - 0.03 * breath);
    set('elbowR', -0.12 - 0.03 * breath);
    set('hips', 0, 0.02 * Math.sin(t * 0.45), 0);
    rootY = 0.004 * breath;
  } else if (mode === 'walk' || mode === 'run') {
    const run = mode === 'run';
    const freq = run ? 11.0 : 6.4; // rad/s of the stride cycle
    const swing = run ? 0.92 : 0.55;
    const s = Math.sin(t * freq);
    const c = Math.cos(t * freq);
    set('hipLegL', swing * s);
    set('hipLegR', -swing * s);
    // Knees only bend backwards, most while the leg swings through.
    set('kneeL', (run ? 0.55 : 0.28) + (run ? 0.65 : 0.38) * Math.max(0, -c));
    set('kneeR', (run ? 0.55 : 0.28) + (run ? 0.65 : 0.38) * Math.max(0, c));
    set('ankleL', -0.25 * s);
    set('ankleR', 0.25 * s);
    set('shoulderL', -(run ? 0.85 : 0.42) * s, 0, 0.05);
    set('shoulderR', (run ? 0.85 : 0.42) * s, 0, -0.05);
    set('elbowL', run ? -1.25 : -0.35 - 0.15 * s);
    set('elbowR', run ? -1.25 : -0.35 + 0.15 * s);
    set('chest', run ? 0.20 : 0.06, 0.10 * s, 0);
    set('head', run ? -0.12 : -0.03, 0, 0);
    set('hips', 0, -0.08 * s, (run ? 0.05 : 0.03) * c);
    rootY = (run ? 0.055 : 0.028) * Math.abs(Math.cos(t * freq));
  } else { // jump: one 0.9 s cycle, crouch -> airborne tuck -> land
    const phase = (t % 0.9) / 0.9;
    const air = Math.sin(Math.PI * Math.min(1, Math.max(0, (phase - 0.18) / 0.64)));
    const crouch = phase < 0.18 ? Math.sin((phase / 0.18) * Math.PI * 0.5)
      : phase > 0.82 ? Math.sin(((phase - 0.82) / 0.18) * Math.PI) : 0;
    rootY = 0.42 * air - 0.10 * crouch; // visual only; caller may ignore
    set('hipLegL', -0.55 * air - 0.65 * crouch);
    set('hipLegR', -0.35 * air - 0.65 * crouch);
    set('kneeL', 0.95 * air + 1.05 * crouch);
    set('kneeR', 0.75 * air + 1.05 * crouch);
    set('ankleL', 0.45 * air - 0.5 * crouch);
    set('ankleR', 0.45 * air - 0.5 * crouch);
    set('shoulderL', -2.5 * air + 0.5 * crouch, 0, 0.25 * air);
    set('shoulderR', -2.5 * air + 0.5 * crouch, 0, -0.25 * air);
    set('elbowL', -0.25 * air - 0.3 * crouch);
    set('elbowR', -0.25 * air - 0.3 * crouch);
    set('chest', 0.28 * crouch - 0.08 * air);
    set('head', -0.15 * crouch);
  }
  return { mode, rootX: 0, rootY, rootZ: 0, joints: j };
}
