// Dependency-free Node tests for the muse2 SANAA-003 comparison model.
// Run from the repository root:  node --test SANAA-003/model-muse2/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SPEC, MATERIALS, JOINTS, PARTS, ANIMATIONS,
  jointWorldPositions, computeBounds, poseAt,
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
  const width = 2 * (Math.abs(joints.shoulderL[0]) + upperArm.radius);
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
    'headWrapCap', 'headWrapBand', 'headWrapTail', // wrapped head cloth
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
