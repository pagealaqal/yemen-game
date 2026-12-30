// SANAA-003 player character — muse2 comparison model (Model 1, realistic direction).
// Pure descriptor + procedural pose function. No renderer imports, so Node tests
// can import this file directly. The preview page turns the descriptor into
// Three.js meshes; a future controller owns world position (no root motion:
// poseAt never returns X/Z translation, only a visual Y bob the caller may ignore).

export const SPEC = Object.freeze({
  height: 1.75, // world units == metres
  shoulderWidth: 0.46,
  capsuleRadius: 0.35, // gameplay collision capsule; rest pose fits inside (animated limbs stride out, see poseRadialBound)
  maxCharacterDrawCalls: 5, // contract ceiling for the whole player character
  direction: 'Model 1 (realistic)',
});

// Render plan (review #949): every part below is merged into ONE skinned mesh
// with per-vertex colours and rigid skinning (weight 1.0 on the part's joint),
// so the character costs 1 draw call in the main pass (+1 in the shadow pass)
// instead of one mesh per part (48). Trade-off, stated plainly: a single
// material means uniform roughness/metalness (per-material PBR is lost; colour
// survives as vertex colour), and rigid weights mean no smooth deformation
// blend across elbows/knees — joints rotate as rigid segments, exactly as the
// previous per-part meshes did, so animation behaviour is unchanged.
export const RENDER_PLAN = Object.freeze({
  strategy: 'single-skinned-mesh-vertex-colors',
  characterMeshes: 1,
  mainPassDrawCalls: 1,
  shadowPassDrawCalls: 1,
  totalDrawCalls: 2,
  budget: SPEC.maxCharacterDrawCalls,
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
  wrapShade:  { color: '#ddcdaa', roughness: 0.95 }, // shadowed wrap folds
  sleeveShade:{ color: '#e0cfa9', roughness: 0.95 }, // sleeves read apart from the chest
  eyeDark:    { color: '#17110d', roughness: 0.4 },
  eyeWhite:   { color: '#f6f1e7', roughness: 0.35 },
  lips:       { color: '#8a4a3a', roughness: 0.7 },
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
  // Upright at the centre front of the belt (review #949): handle vertical
  // above the belt at x ~= 0, curved sheath sweeping down in front of it.
  // The torus arc runs in the XY plane from angle -1.15 to 1.60 rad, so its
  // top end meets the handle and its tip curls back toward the centre line.
  P('janbiyaSheath', 'hips', 'torus', 'sheath', [-0.02, 0.02, 0.165], {
    radius: 0.115, tube: 0.026, arc: 2.75, rotation: [0, 0, -1.15],
    decorative: true, interactive: false,
    extent: [0.145, 0.141, 0.026],
  }),
  P('janbiyaTip', 'hips', 'sphere', 'beltTrim', [0.027, -0.085, 0.165],
    { radius: 0.024, decorative: true, interactive: false }),
  P('janbiyaHandle', 'hips', 'cylinder', 'horn', [-0.023, 0.185, 0.168], {
    radiusTop: 0.020, radiusBottom: 0.024, height: 0.105, rotation: [0.05, 0, 0.05],
    decorative: true, interactive: false, extent: [0.030, 0.058, 0.026],
  }),
  P('janbiyaPommel', 'hips', 'sphere', 'beltTrim', [-0.026, 0.245, 0.170],
    { radius: 0.025, decorative: true, interactive: false }),

  // --- Head, face, wrapped head cloth ---
  P('neckMesh', 'neck', 'cylinder', 'skin', [0, 0.02, 0],
    { radiusTop: 0.052, radiusBottom: 0.058, height: 0.12 }),
  P('skull', 'head', 'sphere', 'skin', [0, 0.02, 0], { radius: 0.105, scale: [0.92, 1.08, 0.98] }),
  // Face, improved procedurally (review #949): eye whites + pupils, angled
  // brows, nose bridge/tip, cheeks, moustache and mouth over a reshaped
  // beard. Still stylised geometry — no photographic realism is claimed.
  P('cheekL', 'head', 'sphere', 'skin', [-0.055, -0.028, 0.058],
    { radius: 0.026, scale: [1.0, 0.8, 0.7] }),
  P('cheekR', 'head', 'sphere', 'skin', [0.055, -0.028, 0.058],
    { radius: 0.026, scale: [1.0, 0.8, 0.7] }),
  P('noseBridge', 'head', 'box', 'skin', [0, 0.008, 0.100],
    { size: [0.020, 0.058, 0.024], rotation: [0.15, 0, 0], extent: [0.010, 0.032, 0.016] }),
  P('noseTip', 'head', 'sphere', 'skin', [0, -0.020, 0.108],
    { radius: 0.016, scale: [1.15, 0.8, 1.0] }),
  P('eyeWhiteL', 'head', 'sphere', 'eyeWhite', [-0.037, 0.035, 0.090],
    { radius: 0.014, scale: [1.25, 0.75, 0.55] }),
  P('eyeWhiteR', 'head', 'sphere', 'eyeWhite', [0.037, 0.035, 0.090],
    { radius: 0.014, scale: [1.25, 0.75, 0.55] }),
  P('eyeL', 'head', 'sphere', 'eyeDark', [-0.037, 0.035, 0.101], { radius: 0.0085 }),
  P('eyeR', 'head', 'sphere', 'eyeDark', [0.037, 0.035, 0.101], { radius: 0.0085 }),
  P('browL', 'head', 'box', 'hair', [-0.038, 0.060, 0.094],
    { size: [0.044, 0.009, 0.012], rotation: [0, 0, -0.12], extent: [0.024, 0.008, 0.006] }),
  P('browR', 'head', 'box', 'hair', [0.038, 0.060, 0.094],
    { size: [0.044, 0.009, 0.012], rotation: [0, 0, 0.12], extent: [0.024, 0.008, 0.006] }),
  P('moustache', 'head', 'box', 'hair', [0, -0.038, 0.100], { size: [0.055, 0.012, 0.014] }),
  P('mouth', 'head', 'box', 'lips', [0, -0.055, 0.095], { size: [0.038, 0.007, 0.010] }),
  P('beard', 'head', 'sphere', 'hair', [0, -0.088, 0.010],
    { radius: 0.078, scale: [0.85, 0.82, 0.82] }),
  P('sideburnL', 'head', 'box', 'hair', [-0.088, -0.010, 0.030], { size: [0.014, 0.070, 0.022] }),
  P('sideburnR', 'head', 'box', 'hair', [0.088, -0.010, 0.030], { size: [0.014, 0.070, 0.022] }),
  P('earL', 'head', 'sphere', 'skin', [-0.096, 0.01, 0], { radius: 0.024, scale: [0.45, 1, 0.7] }),
  P('earR', 'head', 'sphere', 'skin', [0.096, 0.01, 0], { radius: 0.024, scale: [0.45, 1, 0.7] }),
  // Wrapped cloth, not a cap with a tail (review #949): two tilted wrap
  // bands in alternating tones plus two diagonal fold ridges crossing the
  // crown and a small tucked end at the front side. No hanging tail.
  // Wrap cap top is the model's highest point: 1.58 + 0.0764 + 0.12*0.78 = 1.75 exactly.
  P('headWrapCap', 'head', 'sphere', 'wrapCloth', [0, 0.0764, -0.004],
    { radius: 0.12, scale: [1.0, 0.78, 1.0] }),
  P('headWrapBand', 'head', 'torus', 'wrapShade', [0, 0.058, 0],
    { radius: 0.112, tube: 0.030, rotation: [Math.PI / 2 - 0.10, 0, 0.06],
      extent: [0.142, 0.050, 0.142] }),
  P('headWrapBand2', 'head', 'torus', 'wrapCloth', [0, 0.092, -0.002],
    { radius: 0.106, tube: 0.024, rotation: [Math.PI / 2 + 0.14, 0, -0.08],
      extent: [0.130, 0.040, 0.130] }),
  P('headWrapFold1', 'head', 'sphere', 'wrapShade', [0, 0.118, 0.038],
    { radius: 0.060, scale: [1.55, 0.42, 0.72], rotation: [-0.35, 0, 0.16],
      extent: [0.100, 0.035, 0.050] }),
  P('headWrapFold2', 'head', 'sphere', 'wrapCloth', [-0.010, 0.132, -0.018],
    { radius: 0.055, scale: [1.45, 0.40, 0.68], rotation: [0.20, 0, -0.22],
      extent: [0.088, 0.032, 0.045] }),
  P('headWrapTuck', 'head', 'sphere', 'wrapShade', [0.085, 0.075, 0.055],
    { radius: 0.032, scale: [1.0, 0.7, 0.8] }),

  // --- Arms: long thobe sleeves, skin hands ---
  // Arms read as separate from the thobe (review #949): sleeves use the
  // darker sleeveShade tone against the thobeMain chest, sit slightly
  // forward and outward, idle/walk poses
  // also angle them away from the body. Outer edge of the upper arm:
  // 0.175 + 0.008 + 0.047 = 0.230 -> shoulder width 0.46, unchanged.
  P('upperArmL', 'shoulderL', 'capsule', 'sleeveShade', [-0.008, -0.14, 0.020],
    { radius: 0.047, length: 0.17 }),
  P('upperArmR', 'shoulderR', 'capsule', 'sleeveShade', [0.008, -0.14, 0.020],
    { radius: 0.047, length: 0.17 }),
  P('forearmL', 'elbowL', 'capsule', 'sleeveShade', [-0.006, -0.13, 0.020],
    { radius: 0.040, length: 0.17 }),
  P('forearmR', 'elbowR', 'capsule', 'sleeveShade', [0.006, -0.13, 0.020],
    { radius: 0.040, length: 0.17 }),
  P('elbowCapL', 'elbowL', 'sphere', 'sleeveShade', [-0.006, 0, 0.020], { radius: 0.042 }),
  P('elbowCapR', 'elbowR', 'sphere', 'sleeveShade', [0.006, 0, 0.020], { radius: 0.042 }),
  P('cuffL', 'elbowL', 'torus', 'thobeDeep', [0, -0.245, 0.020], { radius: 0.047, tube: 0.012 }),
  P('cuffR', 'elbowR', 'torus', 'thobeDeep', [0, -0.245, 0.020], { radius: 0.047, tube: 0.012 }),
  P('handL', 'wristL', 'sphere', 'skin', [0, -0.055, 0.020], { radius: 0.046, scale: [0.78, 1.3, 0.92] }),
  P('handR', 'wristR', 'sphere', 'skin', [0, -0.055, 0.020], { radius: 0.046, scale: [0.78, 1.3, 0.92] }),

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

// Rotation matrix for a part Euler (XYZ order, matching Three.js), applied
// to a local offset. Used so bounds account for part rotation (review #953).
function rotateOffset([x, y, z], [rx, ry, rz]) {
  // R = Rx * Ry * Rz
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const x1 = cz * x - sz * y, y1 = sz * x + cz * y, z1 = z;
  const x2 = cy * x1 + sy * z1, y2 = y1, z2 = -sy * x1 + cy * z1;
  return [x2, cx * y2 - sx * z2, sx * y2 + cx * z2];
}

// Conservative upper bound on one part's distance from the vertical axis.
// Proof sketch: each part is contained in its axis-aligned extent box (the
// `extent` field, or the per-kind box in partExtent). Radial distance
// sqrt(x^2+z^2) is a convex function, so over a box it is maximised at a
// corner; checking the 8 rotated corners therefore bounds every point of
// the part, rotation included. Axisymmetric parts (lathe/cylinder/ring of
// studs/flat torus, unrotated) use the tighter exact ellipse bound instead:
// centre offset + largest horizontal radius. The result may overestimate
// (box corners), never underestimate, given the extent boxes contain parts.
export function partRadialBound(part, joints = jointWorldPositions()) {
  const center = part.position.map((v, i) => v + joints[part.joint][i]);
  const centreRadial = Math.hypot(center[0], center[2]);
  const ext = partExtent(part);
  if (!part.rotation && !Array.isArray(ext)) return centreRadial + ext.x; // lathe
  if (!part.rotation && ['cylinder', 'ringStuds', 'torus'].includes(part.kind)) {
    return centreRadial + ext[0];
  }
  const half = Array.isArray(ext) ? ext : [ext.x, (ext.yMax - ext.yMin) / 2, ext.z];
  const midY = Array.isArray(ext) ? center[1] : joints[part.joint][1] + (ext.yMin + ext.yMax) / 2;
  let bound = 0;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const local = [sx * half[0], sy * half[1], sz * half[2]];
    const rotated = part.rotation ? rotateOffset(local, part.rotation) : local;
    bound = Math.max(bound, Math.hypot(center[0] + rotated[0], center[2] + rotated[2]));
  }
  void midY;
  return bound;
}

// Rest-pose bounds of the whole model, from the descriptor alone. min/max
// are extent-based axis bounds; maxRadial is the proven capsule-containment
// bound above (rotated corners), which is the figure the contract checks.
export function computeBounds() {
  const joints = jointWorldPositions();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let maxRadial = 0;
  for (const part of PARTS) {
    maxRadial = Math.max(maxRadial, partRadialBound(part, joints));
    const center = part.position.map((v, i) => v + joints[part.joint][i]);
    const ext = partExtent(part);
    if (Array.isArray(ext)) {
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], center[i] - ext[i]);
        max[i] = Math.max(max[i], center[i] + ext[i]);
      }
    } else { // lathe: profile Y range is relative to the joint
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
    // Proven upper bound (see partRadialBound) on every point's distance
    // from the vertical axis; must stay inside the 0.35 collision capsule.
    maxRadial,
  };
}

export const ANIMATIONS = Object.freeze(['idle', 'walk', 'run', 'jump']);
// SANAA-003 descriptor: jump is a non-repeating 0.8 s clip that holds the
// airborne pose while the character stays in the air (the controller ends
// the jump on landing; poseAt never loops back to the crouch).
export const JUMP_DURATION_SECONDS = 0.8;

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
    set('shoulderL', 0.04 * breath, 0, -0.14);
    set('shoulderR', 0.04 * breath, 0, 0.14);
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
    set('shoulderL', -(run ? 0.85 : 0.42) * s, 0, -0.09);
    set('shoulderR', (run ? 0.85 : 0.42) * s, 0, 0.09);
    set('elbowL', run ? -1.25 : -0.35 - 0.15 * s);
    set('elbowR', run ? -1.25 : -0.35 + 0.15 * s);
    set('chest', run ? 0.20 : 0.06, 0.10 * s, 0);
    set('head', run ? -0.12 : -0.03, 0, 0);
    set('hips', 0, -0.08 * s, (run ? 0.05 : 0.03) * c);
    rootY = (run ? 0.055 : 0.028) * Math.abs(Math.cos(t * freq));
  } else { // jump: non-repeating 0.8 s, then the airborne pose is held
    const phase = Math.min(Math.max(t, 0), JUMP_DURATION_SECONDS) / JUMP_DURATION_SECONDS;
    const smooth = (v) => { const c = Math.min(1, Math.max(0, v)); return c * c * (3 - 2 * c); };
    // Crouch over the first fifth, rise into the airborne tuck by mid-clip,
    // then hold that pose for as long as the caller keeps asking (airborne).
    const crouch = phase < 0.2 ? Math.sin((phase / 0.2) * Math.PI) : 0;
    const air = smooth((phase - 0.2) / 0.3);
    rootY = 0.42 * air - 0.10 * crouch * (1 - air); // visual only; caller may ignore
    set('hipLegL', -0.55 * air - 0.65 * crouch);
    set('hipLegR', -0.35 * air - 0.65 * crouch);
    set('kneeL', 0.95 * air + 1.05 * crouch);
    set('kneeR', 0.75 * air + 1.05 * crouch);
    set('ankleL', 0.45 * air - 0.5 * crouch);
    set('ankleR', 0.45 * air - 0.5 * crouch);
    set('shoulderL', -2.5 * air + 0.5 * crouch, 0, -0.25 * air);
    set('shoulderR', -2.5 * air + 0.5 * crouch, 0, 0.25 * air);
    set('elbowL', -0.25 * air - 0.3 * crouch);
    set('elbowR', -0.25 * air - 0.3 * crouch);
    set('chest', 0.28 * crouch - 0.08 * air);
    set('head', -0.15 * crouch);
  }
  return { mode, rootX: 0, rootY, rootZ: 0, joints: j };
}

// --- Animated radial bound (review #955) -----------------------------------
// computeBounds().maxRadial proves capsule containment in the REST pose
// only. During walk/run the feet stride forward/back and during jump the
// hands rise overhead, so animated parts legitimately leave the 0.35
// collision capsule (the capsule is gameplay collision, not a visual cage).
// poseRadialBound gives the same conservative extent-box corner bound for
// one animated pose, via forward kinematics over the joint hierarchy, so
// the animated excursion is measured and documented instead of implied.
function eulerMatrix(euler) {
  const cols = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => rotateOffset(e, euler));
  return [0, 1, 2].map((i) => cols.map((c) => c[i]));
}
const matMul = (A, B) => A.map((row) => B[0].map((_, j) =>
  row.reduce((sum, v, k) => sum + v * B[k][j], 0)));
const matVec = (A, v) => A.map((row) => row.reduce((sum, x, k) => sum + x * v[k], 0));
const vecAdd = (a, b) => a.map((v, i) => v + b[i]);

export function poseRadialBound(mode, t) {
  const pose = poseAt(mode, t);
  const byName = new Map(JOINTS.map((j) => [j.name, j]));
  const cache = new Map();
  const resolve = (name) => {
    if (cache.has(name)) return cache.get(name);
    const joint = byName.get(name);
    const parent = joint.parent
      ? resolve(joint.parent)
      : { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
    const world = {
      R: matMul(parent.R, eulerMatrix(pose.joints[name] ?? [0, 0, 0])),
      t: vecAdd(parent.t, matVec(parent.R, joint.position)),
    };
    cache.set(name, world);
    return world;
  };
  let bound = 0;
  let boundPart = null;
  for (const part of PARTS) {
    const { R, t: jointT } = resolve(part.joint);
    const ext = partExtent(part);
    const centreLocal = Array.isArray(ext)
      ? part.position
      : [part.position[0], (ext.yMin + ext.yMax) / 2, part.position[2]];
    const half = Array.isArray(ext) ? ext : [ext.x, (ext.yMax - ext.yMin) / 2, ext.z];
    const centre = vecAdd(jointT, matVec(R, centreLocal));
    const partR = part.rotation ? matMul(R, eulerMatrix(part.rotation)) : R;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const corner = vecAdd(centre, matVec(partR, [sx * half[0], sy * half[1], sz * half[2]]));
      const radial = Math.hypot(corner[0], corner[2]);
      if (radial > bound) { bound = radial; boundPart = part.name; }
    }
  }
  return { bound, part: boundPart };
}
