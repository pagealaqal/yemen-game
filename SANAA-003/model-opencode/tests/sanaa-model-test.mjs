// SANAA-003 OpenCode model tests. Node built-ins plus the repository's own
// three.module.js (no installed dependencies).
// Run from the repository root:
//   node SANAA-003/model-opencode/tests/sanaa-model-test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as THREE from '../../../three.module.js';
import { BONES, PARTS, TARGET, REQUIRED_GROUPS } from '../sanaa-model-spec.js';
import { CLIPS, poseAt, restPose } from '../sanaa-model-animation.js';
import { createSanaaCharacterModel } from '../sanaa-character-model.js';
import { DOOR_HEIGHT } from '../preview-scene.js';

const require = createRequire(import.meta.url);
const character = require('../../dev/js/sanaa-character.js');
const DESCRIPTOR = character.CHARACTER_DESCRIPTOR;

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL - ${name}: ${error.message}`);
  }
}

function approx(actual, expected, tolerance, label) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} +/- ${tolerance}, got ${actual}`
  );
}

function readModule(file) {
  return readFileSync(join(ROOT, file), 'utf8');
}

/* ---------- spec & descriptor alignment ---------- */

test('descriptor keeps the approved realistic direction', () => {
  assert.equal(DESCRIPTOR.style, 'realistic');
  assert.equal(DESCRIPTOR.visualStatus, 'direction-approved-in-game-model-pending');
});

test('target proportions equal the descriptor proportions', () => {
  assert.equal(TARGET.heightUnits, DESCRIPTOR.proportions.heightUnits);
  assert.equal(TARGET.shoulderWidthUnits, DESCRIPTOR.proportions.shoulderWidthUnits);
  assert.equal(TARGET.capsuleRadiusUnits, DESCRIPTOR.proportions.capsuleRadiusUnits);
  assert.equal(TARGET.heightUnits, 1.75);
  assert.equal(TARGET.shoulderWidthUnits, 0.46);
  assert.equal(TARGET.capsuleRadiusUnits, 0.35);
});

test('part names are unique', () => {
  const names = PARTS.map((p) => p.name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.length >= 30, `expected a composed model, got ${names.length} parts`);
});

test('spec covers every required wardrobe group', () => {
  const palettes = new Set(PARTS.map((p) => p.palette));
  for (const group of REQUIRED_GROUPS) assert.ok(palettes.has(group), `missing palette group ${group}`);
  const detailParts = PARTS.filter((p) => p.palette === 'detail');
  assert.equal(detailParts.length, 5, 'only eyes, brows and mouth are detail parts');
});

test('every wardrobe colour comes from the descriptor palettes', () => {
  const wardrobe = Object.fromEntries(DESCRIPTOR.wardrobe.map((w) => [w.id, w.palette.map((c) => c.toLowerCase())]));
  const allowed = {
    thobe: wardrobe.thobe,
    'jambiya-belt': wardrobe['jambiya-belt'],
    'head-covering': wardrobe['head-covering'],
    sandals: wardrobe.sandals,
    skin: DESCRIPTOR.skinTonePalette.map((c) => c.toLowerCase())
  };
  for (const part of PARTS) {
    if (part.palette === 'detail') continue;
    const list = allowed[part.palette];
    assert.ok(Array.isArray(list), `unknown palette group ${part.palette} on ${part.name}`);
    assert.ok(list.includes(part.color.toLowerCase()), `${part.name}: ${part.color} not in ${part.palette} palette`);
  }
});

test('geometry parameters are finite and positive', () => {
  for (const part of PARTS) {
    const g = part.geometry;
    assert.ok(g && typeof g.type === 'string', `${part.name}: missing geometry type`);
    for (const [key, value] of Object.entries(g)) {
      if (key === 'type') continue;
      if (typeof value === 'number') {
        const mayBeZero = key === 'thetaStart' || key === 'phiStart';
        assert.ok(Number.isFinite(value), `${part.name}.${key} must be finite`);
        assert.ok(mayBeZero ? value >= 0 : value > 0, `${part.name}.${key} must be positive`);
      } else if (Array.isArray(value)) {
        assert.ok(value.length > 0, `${part.name}.${key} empty`);
        for (const point of value) {
          const coords = Array.isArray(point) ? point : [point];
          for (const n of coords) assert.ok(Number.isFinite(n), `${part.name}.${key} has non-finite value`);
        }
      } else if (typeof value !== 'boolean') {
        assert.fail(`${part.name}.${key} unexpected value`);
      }
    }
    for (const [axis, v] of ['position', 'rotation', 'scale'].map((k) => [k, part[k]])) {
      assert.equal(v.length, 3, `${part.name}.${axis} needs 3 numbers`);
      for (const n of v) assert.ok(Number.isFinite(n), `${part.name}.${axis} non-finite`);
    }
    for (const s of part.scale) assert.ok(s > 0, `${part.name}.scale must be positive`);
    assert.equal(typeof part.color, 'string');
    assert.match(part.color, /^#[0-9a-fA-F]{6}$/);
  }
});

test('every part is bound to an existing bone', () => {
  const boneNames = new Set(BONES.map((b) => b.name));
  for (const part of PARTS) assert.ok(boneNames.has(part.bone), `${part.name} uses unknown bone ${part.bone}`);
});

test('bone hierarchy is a valid tree rooted at root', () => {
  assert.equal(BONES.length, 8);
  const byName = new Map(BONES.map((b) => [b.name, b]));
  assert.equal(BONES[0].name, 'root');
  assert.equal(BONES[0].parent, null);
  for (const bone of BONES.slice(1)) {
    assert.ok(byName.has(bone.parent), `${bone.name}: missing parent ${bone.parent}`);
    const seen = new Set();
    let cursor = bone;
    while (cursor) {
      assert.ok(!seen.has(cursor.name), `cycle at ${cursor.name}`);
      seen.add(cursor.name);
      cursor = cursor.parent ? byName.get(cursor.parent) : null;
    }
  }
});

test('thobe shoulder width matches the descriptor (0.46)', () => {
  const thobe = PARTS.find((p) => p.name === 'thobe-body');
  assert.ok(thobe && thobe.geometry.type === 'lathe');
  const shoulderPoints = thobe.geometry.points.filter(([, y]) => y >= 1.3 && y <= 1.42);
  const radius = Math.max(...shoulderPoints.map(([r]) => r));
  approx(radius * 2 * thobe.scale[0], DESCRIPTOR.proportions.shoulderWidthUnits, 1e-6, 'shoulder width');
});

/* ---------- built model ---------- */

const model = createSanaaCharacterModel();

test('model height equals 1.75 units and stands on y = 0', () => {
  approx(model.stats.heightUnits, TARGET.heightUnits, 0.005, 'height');
  approx(model.stats.topY, TARGET.heightUnits, 0.005, 'top');
  approx(model.stats.bottomY, TARGET.groundY, 0.001, 'bottom');
  approx(model.stats.centerX, 0, 0.001, 'centre x');
});

test('model footprint stays inside the 0.35 collision capsule', () => {
  const pos = model.mesh.geometry.getAttribute('position');
  let maxRadius = 0;
  for (let i = 0; i < pos.count; i += 1) {
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    if (r > maxRadius) maxRadius = r;
  }
  assert.ok(maxRadius <= TARGET.capsuleRadiusUnits + 1e-6, `max radius ${maxRadius} exceeds capsule 0.35`);
  assert.ok(maxRadius > 0.25, `max radius ${maxRadius} looks too small for the model`);
  assert.ok(model.stats.widthUnits <= TARGET.capsuleRadiusUnits * 2 + 1e-6);
  assert.ok(model.stats.depthUnits <= TARGET.capsuleRadiusUnits * 2 + 1e-6);
});

test('model is one SkinnedMesh with one shared vertex-colour material (1 draw call)', () => {
  let meshes = 0;
  let skinned = 0;
  model.group.traverse((object) => {
    if (object.isMesh) meshes += 1;
    if (object.isSkinnedMesh) skinned += 1;
  });
  assert.equal(meshes, 1);
  assert.equal(skinned, 1);
  assert.ok(model.mesh instanceof THREE.SkinnedMesh);
  assert.equal(model.stats.meshCount, 1);
  assert.equal(model.stats.drawCalls, 1);
  assert.equal(model.stats.materialCount, 1);
  assert.equal(model.mesh.material.vertexColors, true);
  assert.equal(model.stats.partCount, PARTS.length);
});

test('skin attributes exist, weights sum to 1 and bone indices are valid', () => {
  const geom = model.mesh.geometry;
  const index = geom.getAttribute('skinIndex');
  const weights = geom.getAttribute('skinWeight');
  const pos = geom.getAttribute('position');
  assert.ok(index && weights, 'missing skin attributes');
  assert.equal(index.count, pos.count);
  assert.equal(weights.count, pos.count);
  for (let i = 0; i < pos.count; i += 1) {
    let sum = 0;
    for (let k = 0; k < 4; k += 1) {
      sum += weights.getComponent(i, k);
      const b = index.getComponent(i, k);
      assert.ok(b >= 0 && b < BONES.length, `bone index ${b} out of range`);
    }
    approx(sum, 1, 1e-6, `skin weight sum at vertex ${i}`);
  }
});

test('vertex colours are finite and inside [0, 1]', () => {
  const colors = model.mesh.geometry.getAttribute('color');
  const pos = model.mesh.geometry.getAttribute('position');
  assert.ok(colors, 'missing colour attribute');
  assert.equal(colors.count, pos.count);
  const seen = new Set();
  for (let i = 0; i < colors.count; i += 1) {
    for (const c of [colors.getX(i), colors.getY(i), colors.getZ(i)]) {
      assert.ok(Number.isFinite(c) && c >= 0 && c <= 1, `colour out of range at ${i}`);
    }
    seen.add(`${colors.getX(i).toFixed(3)},${colors.getY(i).toFixed(3)},${colors.getZ(i).toFixed(3)}`);
  }
  assert.ok(seen.size >= 8, `expected several palette colours, got ${seen.size}`);
});

test('geometry counts are coherent', () => {
  assert.equal(model.stats.vertexCount, model.mesh.geometry.getAttribute('position').count);
  assert.equal(model.stats.triangleCount, model.stats.vertexCount / 3);
  assert.ok(model.stats.triangleCount > 1000, `too few triangles: ${model.stats.triangleCount}`);
  assert.ok(model.stats.triangleCount < 60000, `too many triangles for a comparison candidate: ${model.stats.triangleCount}`);
});

/* ---------- animation clips and poses ---------- */

test('clips match descriptor durations and loop flags', () => {
  for (const state of character.ANIMATION_STATES) {
    assert.ok(CLIPS[state], `missing clip ${state}`);
    const d = DESCRIPTOR.animations[state];
    assert.equal(CLIPS[state].duration, d.durationSeconds);
    assert.equal(CLIPS[state].loop, d.loop);
    assert.equal(d.rootMotion, false);
  }
});

test('descriptor state machine selects clips that exist', () => {
  for (const speed of [0, 3, 9]) {
    const next = character.transitionCharacterState(character.createCharacterState(), { grounded: true, speed });
    assert.ok(CLIPS[next.animation], `no clip for ${next.animation}`);
  }
  assert.equal(character.transitionCharacterState(character.createCharacterState(), { grounded: true, speed: 0 }).animation, 'idle');
  assert.equal(character.transitionCharacterState(character.createCharacterState(), { grounded: true, speed: 3 }).animation, 'walk');
  assert.equal(character.transitionCharacterState(character.createCharacterState(), { grounded: true, speed: 9 }).animation, 'run');
  assert.equal(character.transitionCharacterState(character.createCharacterState(), { grounded: false, speed: 3 }).animation, 'jump');
});

test('poses are deterministic and finite with sane ranges', () => {
  for (const name of Object.keys(CLIPS)) {
    for (const t of [0, 0.13, 0.5, 1.2, 3.4]) {
      const a = poseAt(name, t);
      const b = poseAt(name, t);
      assert.deepEqual(a, b, `poseAt(${name}, ${t}) not deterministic`);
      for (const [boneKey, p] of Object.entries(a)) {
        for (const [field, value] of Object.entries(p)) {
          assert.ok(Number.isFinite(value), `${name}.${boneKey}.${field} non-finite at t=${t}`);
          if (field === 'dy') assert.ok(Math.abs(value) < 0.2, `${name}.${boneKey}.dy out of range`);
          else assert.ok(Math.abs(value) < 1.2, `${name}.${boneKey}.${field} out of range`);
        }
      }
    }
  }
});

test('restPose returns fresh zeroed objects', () => {
  const r1 = restPose();
  const r2 = restPose();
  assert.notEqual(r1, r2);
  assert.notEqual(r1.hips, r2.hips);
  for (const p of Object.values(r1)) for (const v of Object.values(p)) assert.equal(v, 0);
});

test('idle and walk poses differ', () => {
  assert.notDeepEqual(poseAt('idle', 0.3), poseAt('walk', 0.3));
  assert.notDeepEqual(poseAt('walk', 0.2), poseAt('run', 0.2));
});

test('looping clips close their cycle', () => {
  for (const name of ['idle', 'walk', 'run']) {
    const start = poseAt(name, 0);
    const end = poseAt(name, CLIPS[name].duration);
    for (const [boneKey, p] of Object.entries(start)) {
      for (const [field, value] of Object.entries(p)) {
        approx(end[boneKey][field], value, 1e-9, `${name}.${boneKey}.${field} loop closure`);
      }
    }
  }
});

/* ---------- model animation behaviour ---------- */

test('walk swings arms and legs in opposite phase', () => {
  model.setAnimation('walk');
  model.update(0.2);
  const legL = model.bones.legL.rotation.x;
  const legR = model.bones.legR.rotation.x;
  const armL = model.bones.armL.rotation.x;
  const armR = model.bones.armR.rotation.x;
  assert.ok(Math.abs(legL) > 0.05 && Math.abs(legR) > 0.05);
  assert.ok(legL * legR < 0, 'legs must swing in opposite directions');
  assert.ok(armL * armR < 0, 'arms must swing in opposite directions');
  assert.ok(armL * legL < 0, 'each arm must swing opposite its same-side leg');
});

test('animations never translate the root (root motion: false)', () => {
  for (const name of Object.keys(CLIPS)) {
    model.setAnimation(name);
    for (let i = 0; i < 12; i += 1) model.update(0.05);
    assert.deepEqual(model.bones.root.position.toArray(), [0, 0, 0], `${name} moved the root`);
    assert.deepEqual(model.group.position.toArray(), [0, 0, 0], `${name} moved the group`);
    assert.equal(model.bones.hips.position.x, 0);
    assert.equal(model.bones.hips.position.z, 0);
  }
});

test('setAnimation rejects unknown names and resets time', () => {
  model.setAnimation('walk');
  for (let i = 0; i < 8; i += 1) model.update(0.05);
  assert.ok(model.getAnimation().time > 0.3);
  assert.equal(model.setAnimation('dance'), false);
  assert.equal(model.getAnimation().animation, 'walk');
  assert.equal(model.setAnimation('idle'), true);
  assert.deepEqual(model.getAnimation(), { animation: 'idle', time: 0 });
});

test('update clamps dt to 0.05 s and ignores invalid dt', () => {
  model.setAnimation('walk');
  model.update(5);
  approx(model.getAnimation().time, 0.05, 1e-9, 'dt clamp');
  model.update(-1);
  model.update(NaN);
  model.update('x');
  approx(model.getAnimation().time, 0.05, 1e-9, 'invalid dt ignored');
});

test('the non-looping jump clip holds at its end', () => {
  model.setAnimation('jump');
  for (let i = 0; i < 40; i += 1) model.update(0.05);
  approx(model.getAnimation().time, CLIPS.jump.duration, 1e-9, 'jump hold');
});

/* ---------- module hygiene and preview assets ---------- */

test('model modules are deterministic and free of I/O or timers', () => {
  const forbidden = [
    'Math.random', 'Date.now', 'new Date', 'performance.now', 'setTimeout', 'setInterval',
    'requestAnimationFrame', 'fetch(', 'XMLHttpRequest', 'document.', 'window.', 'localStorage',
    'eval(', 'new Function'
  ];
  for (const file of ['sanaa-model-spec.js', 'sanaa-model-animation.js', 'sanaa-character-model.js']) {
    const source = readModule(file);
    for (const token of forbidden) assert.ok(!source.includes(token), `${file} contains ${token}`);
  }
});

test('preview page uses the local Three.js only (no CDN) and loads the model modules', () => {
  const preview = readModule('preview.html');
  assert.ok(!/https?:\/\//.test(preview), 'preview.html references an external URL');
  assert.ok(preview.includes('../../three.module.js'), 'preview.html must use the repository three.module.js');
  assert.ok(preview.includes('./sanaa-character-model.js'));
  assert.ok(preview.includes('./preview-scene.js'));
  assert.ok(preview.includes('Draw calls'));
  assert.ok(preview.includes('Parts'));
  assert.ok(preview.includes('Height'));
});

test('preview scene declares the 2.10 door and 1.75 measuring references', () => {
  const scene = readModule('preview-scene.js');
  assert.ok(scene.includes('export const DOOR_HEIGHT = 2.1'));
  assert.ok(scene.includes('1.75'));
  assert.ok(scene.includes('2.10'));
  assert.ok(DOOR_HEIGHT > TARGET.heightUnits, 'reference door must be taller than the character');
});

/* ---------- report ---------- */
console.log(`\n${passed} passed, ${failed} failed, ${passed + failed} total.`);
process.exit(failed ? 1 : 0);
