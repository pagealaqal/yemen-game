// Dependency-free Node tests for the muse2 SANAA-003 comparison model.
// Run from the repository root:  node --test SANAA-003/model-muse2/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SPEC, MATERIALS, JOINTS, PARTS, ANIMATIONS, RENDER_PLAN, JUMP_DURATION_SECONDS,
  jointWorldPositions, computeBounds, partRadialBound, poseAt, poseRadialBound,
} from '../player-model.js';

const EPS = 1e-9;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('spec constants match the agreed comparison terms', () => {
  assert.equal(SPEC.height, 1.75);
  assert.equal(SPEC.shoulderWidth, 0.46);
  assert.equal(SPEC.capsuleRadius, 0.35);
});

test('rest-pose height is exactly 1.75, feet on the ground plane', () => {
  const b = computeBounds();
  assert.ok(near(b.min[1], 0, EPS), `minY=${b.min[1]}`);
  assert.ok(near(b.max[1], 1.75), `maxY=${b.max[1]}`);
  assert.ok(near(b.height, 1.75), `height=${b.height}`);
});

test('model fits inside the 0.35 collision capsule radius', () => {
  const b = computeBounds();
  assert.ok(b.maxRadial <= SPEC.capsuleRadius, `maxRadial=${b.maxRadial}`);
  assert.ok(b.size[0] <= 2 * SPEC.capsuleRadius, `width=${b.size[0]}`);
  assert.ok(b.size[2] <= 2 * SPEC.capsuleRadius, `depth=${b.size[2]}`);
});

test('shoulder width is 0.46 (joint offset + upper-arm radius)', () => {
  const joints = jointWorldPositions();
  const upperArm = PARTS.find((p) => p.name === 'upperArmL');
  const width = 2 * (Math.abs(joints.shoulderL[0])
    + Math.abs(upperArm.position[0]) + upperArm.radius);
  assert.ok(near(width, 0.46), `shoulderWidth=${width}`);
  assert.ok(near(joints.shoulderL[1], joints.shoulderR[1], EPS));
});

test('thobe palette uses the agreed cream tones', () => {
  assert.equal(MATERIALS.thobeMain.color, '#f3ead8');
  assert.equal(MATERIALS.thobeShade.color, '#e8dcc3');
  assert.equal(MATERIALS.thobeDeep.color, '#d9c9a8');
});

test('every part references a real joint and material, names are unique', () => {
  const jointNames = new Set(JOINTS.map((j) => j.name));
  const seen = new Set();
  for (const part of PARTS) {
    assert.ok(jointNames.has(part.joint), `${part.name}: unknown joint ${part.joint}`);
    assert.ok(MATERIALS[part.material], `${part.name}: unknown material ${part.material}`);
    assert.ok(!seen.has(part.name), `duplicate part name ${part.name}`);
    seen.add(part.name);
    assert.ok(part.position.every(Number.isFinite), `${part.name}: non-finite position`);
  }
  assert.ok(PARTS.length >= 30, `only ${PARTS.length} parts`);
});

test('required dress elements are present', () => {
  const names = new Set(PARTS.map((p) => p.name));
  for (const required of [
    'thobeSkirt', 'thobeChest', 'upperArmL', 'forearmR', // long thobe, long sleeves
    'belt', 'beltStuds', 'janbiyaSheath', 'janbiyaHandle', // wide belt + curved janbiya
    'headWrapCap', 'headWrapBand', 'headWrapFold1', 'headWrapFold2', // wrapped cloth
    'sandalSoleL', 'sandalSoleR', 'sandalStrapL', 'sandalStrapR', // leather sandals
  ]) assert.ok(names.has(required), `missing part ${required}`);
});

test('janbiya is decorative only, never interactive', () => {
  for (const part of PARTS.filter((p) => p.name.startsWith('janbiya'))) {
    assert.equal(part.decorative, true, part.name);
    assert.equal(part.interactive, false, part.name);
  }
});

test('thobe hem sits above the ankles and below the knees', () => {
  const joints = jointWorldPositions();
  const skirt = PARTS.find((p) => p.name === 'thobeSkirt');
  const hemY = joints.hips[1] + Math.min(...skirt.profile.map(([, y]) => y));
  assert.ok(hemY > joints.ankleL[1], `hem=${hemY} ankle=${joints.ankleL[1]}`);
  assert.ok(hemY < joints.kneeL[1], `hem=${hemY} knee=${joints.kneeL[1]}`);
});

test('all four animations exist and produce finite poses with no root motion', () => {
  assert.deepEqual([...ANIMATIONS], ['idle', 'walk', 'run', 'jump']);
  for (const mode of ANIMATIONS) {
    for (let i = 0; i <= 40; i++) {
      const pose = poseAt(mode, i * 0.137);
      assert.equal(pose.rootX, 0, `${mode} rootX`);
      assert.equal(pose.rootZ, 0, `${mode} rootZ`);
      assert.ok(Number.isFinite(pose.rootY), `${mode} rootY`);
      for (const [joint, rot] of Object.entries(pose.joints)) {
        assert.ok(rot.every(Number.isFinite), `${mode}/${joint} rotation`);
      }
    }
  }
});

test('walk and run actually swing the legs in opposition; jump leaves the ground', () => {
  let maxWalkSwing = 0;
  let maxRunSwing = 0;
  let maxJumpY = 0;
  for (let i = 0; i <= 200; i++) {
    const t = i * 0.02;
    const walk = poseAt('walk', t);
    maxWalkSwing = Math.max(maxWalkSwing,
      Math.abs(walk.joints.hipLegL[0] - walk.joints.hipLegR[0]));
    const run = poseAt('run', t);
    maxRunSwing = Math.max(maxRunSwing,
      Math.abs(run.joints.hipLegL[0] - run.joints.hipLegR[0]));
    maxJumpY = Math.max(maxJumpY, poseAt('jump', t).rootY);
  }
  assert.ok(maxWalkSwing > 0.9, `walk swing=${maxWalkSwing}`);
  assert.ok(maxRunSwing > maxWalkSwing, `run swing=${maxRunSwing}`);
  assert.ok(maxJumpY > 0.35, `jump rootY=${maxJumpY}`);
});

test('unknown animation is rejected', () => {
  assert.throws(() => poseAt('dance', 0), /unknown animation/);
});

test('character draw calls are within the contract ceiling of 5 (review #949)', () => {
  assert.equal(SPEC.maxCharacterDrawCalls, 5);
  assert.equal(RENDER_PLAN.strategy, 'single-skinned-mesh-vertex-colors');
  assert.equal(RENDER_PLAN.characterMeshes, 1);
  assert.ok(RENDER_PLAN.totalDrawCalls <= SPEC.maxCharacterDrawCalls,
    `totalDrawCalls=${RENDER_PLAN.totalDrawCalls}`);
  // Every part must be assignable to exactly one bone for the merged mesh:
  // a real joint (checked above) is that assignment, so parts never add meshes.
  const jointNames = new Set(JOINTS.map((j) => j.name));
  for (const part of PARTS) assert.ok(jointNames.has(part.joint), part.name);
  assert.ok(JOINTS.length <= 32, `bones=${JOINTS.length}`);
});

test('preview builds one SkinnedMesh and defaults to a front camera', () => {
  const html = readFileSync(new URL('../preview.html', import.meta.url), 'utf8');
  assert.match(html, /new THREE\.SkinnedMesh\(/);
  assert.match(html, /vertexColors: true/);
  assert.match(html, /skinWeight/);
  assert.doesNotMatch(html, /jointObjects\.get\(part\.joint\)\.add\(buildPart/);
  assert.match(html, /let theta = VIEWS\[params\.get\('view'\)\] \?\? 0;/);
  assert.match(html, /front: 0/);
});

test('janbiya stands upright at the centre front of the belt', () => {
  const sheath = PARTS.find((p) => p.name === 'janbiyaSheath');
  const handle = PARTS.find((p) => p.name === 'janbiyaHandle');
  const pommel = PARTS.find((p) => p.name === 'janbiyaPommel');
  assert.ok(Math.abs(sheath.position[0]) <= 0.03, `sheath x=${sheath.position[0]}`);
  assert.ok(Math.abs(handle.position[0]) <= 0.03, `handle x=${handle.position[0]}`);
  assert.ok(sheath.position[2] > 0.14 && handle.position[2] > 0.14, 'at the front');
  assert.ok(handle.position[1] > sheath.position[1], 'handle above sheath');
  assert.ok(pommel.position[1] > handle.position[1], 'pommel on top');
  assert.ok(Math.abs(handle.rotation[2]) <= 0.1,
    `handle must be near-vertical, tilt=${handle.rotation[2]}`);
});

test('head wrap reads as folded cloth: crown folds, no hanging tail', () => {
  const names = new Set(PARTS.map((p) => p.name));
  assert.ok(!names.has('headWrapTail'), 'tail removed');
  assert.ok(!names.has('headWrapKnot'), 'cap knot removed');
  for (const fold of ['headWrapFold1', 'headWrapFold2', 'headWrapBand2']) {
    assert.ok(names.has(fold), `missing ${fold}`);
  }
});

test('arms read apart from the thobe (shaded sleeves, seam, outward idle)', () => {
  for (const name of ['upperArmL', 'upperArmR', 'forearmL', 'forearmR']) {
    const part = PARTS.find((p) => p.name === name);
    assert.equal(part.material, 'sleeveShade', name);
    assert.notEqual(MATERIALS.sleeveShade.color, MATERIALS.thobeMain.color);
    assert.ok(part.position[2] > 0, `${name} sits forward of the torso axis`);
  }
  const names = new Set(PARTS.map((p) => p.name));
  assert.ok(names.has('elbowCapL') && names.has('elbowCapR'));
  const idle = poseAt('idle', 0.6);
  assert.ok(idle.joints.shoulderL[2] <= -0.1, `idle arm angle=${idle.joints.shoulderL[2]}`);
  assert.ok(idle.joints.shoulderR[2] >= 0.1);
});

test('capsule containment is proven with rotation, not axis-by-axis (#953)', () => {
  const joints = jointWorldPositions();
  // Every part, rotated ones included, has a radial upper bound inside 0.35.
  for (const part of PARTS) {
    const bound = partRadialBound(part, joints);
    assert.ok(bound <= SPEC.capsuleRadius, `${part.name} radial bound=${bound}`);
  }
  const b = computeBounds();
  assert.ok(b.maxRadial <= SPEC.capsuleRadius, `maxRadial=${b.maxRadial}`);
  // The bound is a real proof figure, not a trivial zero: it must at least
  // cover the widest axis extent (thobe skirt radius 0.255).
  assert.ok(b.maxRadial >= 0.255, `maxRadial=${b.maxRadial}`);
  // Rotated parts are actually exercised by the corner check.
  assert.ok(PARTS.some((p) => p.rotation), 'expected rotated parts');
  const sheath = PARTS.find((p) => p.name === 'janbiyaSheath');
  assert.ok(partRadialBound(sheath, joints) > Math.hypot(...sheath.position.slice(0, 1), sheath.position[2]),
    'sheath bound must include its extent, not just its centre');
});

test('jump is a non-repeating 0.8 s clip holding the airborne pose (#953)', () => {
  assert.equal(JUMP_DURATION_SECONDS, 0.8);
  const atEnd = poseAt('jump', 0.8);
  assert.ok(atEnd.rootY > 0.35, `airborne rootY=${atEnd.rootY}`);
  // Held, not looped: later times give the identical airborne pose.
  assert.deepEqual(poseAt('jump', 1.6), atEnd);
  assert.deepEqual(poseAt('jump', 5.0), atEnd);
  assert.notDeepEqual(poseAt('jump', 0.9), poseAt('jump', 0));
  // Crouch precedes the airborne pose inside the clip.
  assert.ok(poseAt('jump', 0.08).rootY < 0, 'crouch dips before take-off');
  assert.ok(poseAt('jump', 0.4).rootY > 0.2, 'airborne by mid-clip');
});

test('animated radial excursion is measured; capsule claim is rest-pose only (#955)', () => {
  // Dense sampling of the conservative per-pose bound. This is a sampled
  // measurement, not a continuous proof; the proven claim stays rest-pose.
  const sampledMax = (mode, duration, step) => {
    let best = { bound: 0, part: null };
    for (let t = 0; t <= duration; t += step) {
      const r = poseRadialBound(mode, t);
      if (r.bound > best.bound) best = r;
    }
    return best;
  };
  // Idle stays inside the capsule across its sampled cycle.
  const idle = sampledMax('idle', 30, 0.005);
  assert.ok(idle.bound <= SPEC.capsuleRadius, `idle bound=${idle.bound} (${idle.part})`);
  // Walk/run feet stride outside the collision capsule, jump hands rise
  // out of it: documented excursion with ceilings, not containment.
  const walk = sampledMax('walk', 2, 0.002);
  assert.ok(walk.bound > SPEC.capsuleRadius && walk.bound <= 0.70,
    `walk bound=${walk.bound} (${walk.part})`);
  const run = sampledMax('run', 2, 0.002);
  assert.ok(run.bound > walk.bound && run.bound <= 0.90,
    `run bound=${run.bound} (${run.part})`);
  const jump = sampledMax('jump', JUMP_DURATION_SECONDS, 0.001);
  assert.ok(jump.bound > SPEC.capsuleRadius && jump.bound <= 0.75,
    `jump bound=${jump.bound} (${jump.part})`);
});
