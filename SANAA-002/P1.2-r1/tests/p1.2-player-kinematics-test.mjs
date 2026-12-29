import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const playerSrc = fs.readFileSync(path.join(root, 'dev/js/sanaa-player.js'), 'utf8');
const p11Hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'tests/p1.1-player-test.mjs'))).digest('hex');
const { createPlayerSystem, KINEMATICS, version } = createRequire(import.meta.url)('../dev/js/sanaa-player.js');
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

test('contract constants, initial kinematics, cached frozen reads, and P1.1 test hash', () => {
  assert.equal(version, '1.2.0');
  assert.deepEqual(KINEMATICS, { WALK_SPEED: 1.6, RUN_SPEED: 4.5, MAX_DT: 0.05, MAX_STEP_DISP: 0.5, GROUND_Y: 0.06 });
  assert.equal(p11Hash, '25e15b2d97a97026a8fb4664585e1fa1ce8d6a9926d01000323e935a1404fbf2');
  const p = createPlayerSystem();
  const k1 = p.getKinematics(), k2 = p.getKinematics(), s1 = p.getSnapshot();
  assert.equal(k1 === k2 && k1.position === k2.position && k1.velocity === k2.velocity, true);
  assert.equal(Object.isFrozen(k1) && Object.isFrozen(k1.position) && Object.isFrozen(k1.velocity), true);
  assert.deepEqual([k1.position.x, k1.position.y, k1.position.z, k1.velocity.x, k1.velocity.y, k1.velocity.z, k1.grounded, k1.steps], [0, 0.06, 0, 0, 0, 0, true, 0]);
  assert.equal(p.getSnapshot() === s1, true);
});

test('axes and speeds: W->+Z, D->+X, walk=1.6, run=4.5, grounded=true at Y=0.06', () => {
  const p = createPlayerSystem();
  p.setState('idle');
  assert.equal(p.update(0.05).unchanged, true);
  const idleK = p.getKinematics();
  assert.equal(p.update(0.05).kinematics === idleK, true);
  p.applyKeyboardEvent('keydown', 'w', false);
  const rW = p.update(0.05);
  assert.equal(rW.ok && rW.clamped === false && near(rW.dt, 0.05) && near(rW.displacement, 0.08), true);
  assert.equal(near(rW.kinematics.position.x, 0) && near(rW.kinematics.position.y, 0.06) && near(rW.kinematics.position.z, 0.08), true);
  assert.equal(near(rW.kinematics.velocity.x, 0) && near(rW.kinematics.velocity.z, 1.6) && rW.kinematics.grounded, true);
  p.applyKeyboardEvent('keyup', 'w', false);
  p.applyKeyboardEvent('keydown', 'd', false);
  p.applyKeyboardEvent('keydown', 'Shift', false);
  const rD = p.update(0.05);
  assert.equal(rD.ok && near(rD.kinematics.position.x, 0.225) && near(rD.kinematics.position.z, 0.08), true);
  assert.equal(near(rD.kinematics.velocity.x, 4.5) && near(rD.kinematics.velocity.z, 0) && near(rD.displacement, 0.225), true);
});

test('determinism across identical runs and diagonal MAX_DT clamp below MAX_STEP_DISP', () => {
  const runSeq = () => {
    const p = createPlayerSystem();
    p.setState('idle');
    p.applyMobileInput({ action: 'move', x: 3, y: 4, run: true, mode: 'foot' });
    const r1 = p.update(12.5);
    const r2 = p.update(0.025);
    return { r1, r2, k: p.getKinematics() };
  };
  const a = runSeq(), b = runSeq();
  assert.deepEqual(a.k, b.k);
  assert.equal(a.r1.ok && a.r1.clamped && near(a.r1.dt, 0.05) && near(a.r1.displacement, 0.225), true);
  assert.equal(a.r1.displacement <= KINEMATICS.MAX_STEP_DISP && a.r2.displacement <= KINEMATICS.MAX_STEP_DISP, true);
  assert.equal(near(a.k.position.x, 0.6 * 4.5 * 0.075) && near(a.k.position.z, 0.8 * 4.5 * 0.075) && near(a.k.position.y, 0.06), true);
});

test('invalid_dt (NaN, Infinity, <=0, non-number) causes zero mutation and keeps finite values', () => {
  const p = createPlayerSystem();
  p.setState('idle');
  p.applyMobileInput({ action: 'move', x: 1, y: 0, run: false });
  p.update(0.05);
  const before = p.getKinematics(), snapBefore = p.getSnapshot();
  for (const bad of [NaN, Infinity, -Infinity, 0, -0.01, '0.05', null, undefined, {}]) {
    assert.deepEqual(p.update(bad), { ok: false, reason: 'invalid_dt' });
  }
  assert.equal(p.getKinematics() === before && p.getSnapshot() === snapBefore, true);
  assert.equal(Number.isFinite(before.position.x) && Number.isFinite(before.position.z) && Number.isFinite(before.velocity.x), true);
});

test('paused/disabled/error zero velocity centrally, freeze position, and never revive intent after resume', () => {
  for (const target of ['paused', 'disabled', 'error']) {
    const p = createPlayerSystem();
    p.setState('idle');
    p.applyMobileInput({ action: 'move', x: 0.6, y: 0.8, run: true });
    p.update(0.05);
    const posBefore = p.getKinematics().position;
    assert.equal(p.setState(target, 'test-' + target).to, target);
    const k = p.getKinematics();
    assert.deepEqual([k.velocity.x, k.velocity.y, k.velocity.z], [0, 0, 0]);
    assert.deepEqual(k.position, posBefore);
    assert.equal(p.update(0.05).reason, 'state_locked');
    assert.deepEqual(p.getKinematics().position, posBefore);
    if (target === 'paused') {
      assert.equal(p.resume('manual-resume', false).to, 'idle');
      assert.deepEqual([p.getIntent().moveX, p.getIntent().moveY, p.getIntent().run], [0, 0, false]);
      assert.equal(p.update(0.05).displacement, 0);
      assert.deepEqual(p.getKinematics().position, posBefore);
    }
  }
});

test('resetKinematics restores origin, diagnostics pass, and static guarantees hold', () => {
  const p = createPlayerSystem();
  p.setState('idle');
  p.applyMobileInput({ action: 'move', x: 1, y: 1, run: true });
  p.update(0.05);
  const r = p.resetKinematics();
  assert.equal(r.ok && r.kinematics === p.getKinematics(), true);
  assert.deepEqual([r.kinematics.position.x, r.kinematics.position.y, r.kinematics.position.z, r.kinematics.velocity.x, r.kinematics.velocity.y, r.kinematics.velocity.z, r.kinematics.steps, r.kinematics.grounded], [0, 0.06, 0, 0, 0, 0, 0, true]);
  assert.equal(p.runDiagnostics().ok, true);
  assert.equal(/requestAnimationFrame|setInterval|setTimeout|preventDefault|stopPropagation|pointerdown|pointermove|wheel|https?:\/\//.test(playerSrc), false);
});
