import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');                 // SANAA-002/P1.3
const p12 = path.resolve(root, '..', 'P1.2-r1');       // frozen P1.2 delivery
const cameraSrc = fs.readFileSync(path.join(root, 'dev/js/sanaa-camera.js'), 'utf8');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const { createCameraFollow, FOLLOW, MODES, version } = createRequire(import.meta.url)('../dev/js/sanaa-camera.js');
const { createPlayerSystem } = createRequire(import.meta.url)(path.join(p12, 'dev/js/sanaa-player.js'));
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function movingPlayer() {
  const p = createPlayerSystem();
  p.setState('idle');
  return p;
}

test('static is the explicit default, mode is written in export, frozen cached reads', () => {
  assert.equal(version, '1.3.2');
  assert.deepEqual([...MODES], ['static', 'follow']);
  const c = createCameraFollow();
  assert.equal(c.getMode(), 'static');
  assert.equal(c.exportState().mode, 'static');
  const s1 = c.getSnapshot(), s2 = c.getSnapshot();
  assert.equal(s1 === s2 && s1.target === s2.target && Object.isFrozen(s1) && Object.isFrozen(s1.target), true);
  const p = movingPlayer();
  p.applyMobileInput({ action: 'move', x: 1, y: 0, run: true });
  p.update(0.05);
  const r = c.update(0.016, p);
  assert.equal(r.ok && r.unchanged && c.getSnapshot() === s1, true);
  assert.equal(c.setMode('orbit').ok, false);
  assert.equal(c.getMode(), 'static');
});

test('follow tracks the player with exponential damping and settles in the deadzone', () => {
  const c = createCameraFollow();
  const p = movingPlayer();
  c.seedFrom({ target: [0, 11.2, 20] }); // hero preset target
  c.setMode('follow');
  let prev = Infinity;
  for (let i = 0; i < 600; i++) {
    p.applyMobileInput({ action: 'move', x: 0, y: 1, run: false });
    p.update(1 / 60);
    const r = c.update(1 / 60, p);
    assert.equal(r.ok, true);
    const k = p.getKinematics().position;
    const d = dist3(c.getSnapshot().target, { x: k.x, y: k.y + FOLLOW.TARGET_HEIGHT, z: k.z });
    if (i > 120) assert.equal(d > 0.3 && d < 0.45, true); // steady lag band, no oscillation
    prev = d;
  }
  // Walking at 1.6 m/s, lambda=4: steady-state lag is v/lambda = 0.4 m.
  assert.equal(prev > 0.2 && prev < 0.6, true);
  p.applyMobileInput({ action: 'move', x: 0, y: 0, run: false });
  for (let i = 0; i < 600; i++) { p.update(1 / 60); c.update(1 / 60, p); }
  const k = p.getKinematics().position;
  assert.equal(dist3(c.getSnapshot().target, { x: k.x, y: k.y + FOLLOW.TARGET_HEIGHT, z: k.z }) <= FOLLOW.DEADZONE, true);
  const settled = c.getSnapshot();
  assert.equal(c.update(1 / 60, p).unchanged && c.getSnapshot() === settled, true);
});

test('frame-rate independence: 30/60/120 Hz reach the same target after 2 s', () => {
  const run = (hz) => {
    const c = createCameraFollow();
    const still = { getKinematics: () => ({ position: { x: 30, y: 0.06, z: -12 } }), getSnapshot: () => ({ state: 'idle' }) };
    c.seedFrom([0, 1.66, 0]);
    c.setMode('follow');
    const steps = hz * 2;
    for (let i = 0; i < steps; i++) c.update(1 / hz, still);
    return c.getSnapshot().target;
  };
  const a = run(30), b = run(60), d = run(120);
  // Identical up to the deadzone, which stops each run within 0.05 m.
  assert.equal(dist3(a, b) <= FOLLOW.DEADZONE && dist3(b, d) <= FOLLOW.DEADZONE, true);
  // Analytic check before the deadzone engages (0.5 s): remaining
  // fraction is exactly exp(-lambda * t) at every frame rate.
  const runHalf = (hz) => {
    const c = createCameraFollow();
    const still = { getKinematics: () => ({ position: { x: 30, y: 0.06, z: -12 } }), getSnapshot: () => ({ state: 'idle' }) };
    c.seedFrom([0, 1.66, 0]);
    c.setMode('follow');
    for (let i = 0; i < hz / 2; i++) c.update(1 / hz, still);
    return c.getSnapshot().target;
  };
  const remain = Math.exp(-FOLLOW.LAMBDA * 0.5);
  for (const hz of [30, 60, 120]) {
    assert.equal(near(runHalf(hz).x, 30 * (1 - remain), 1e-9), true);
  }
});

test('invalid dt and dt clamp: NaN/<=0 rejected with zero mutation, dt>0.05 clamped', () => {
  const c = createCameraFollow();
  const still = { getKinematics: () => ({ position: { x: 5, y: 0.06, z: 5 } }), getSnapshot: () => ({ state: 'moving' }) };
  c.seedFrom([0, 1.66, 0]);
  c.setMode('follow');
  const before = c.getSnapshot();
  for (const bad of [NaN, Infinity, -Infinity, 0, -0.01, '0.016', null, undefined, {}]) {
    assert.deepEqual(c.update(bad, still), { ok: false, reason: 'invalid_dt' });
  }
  assert.equal(c.getSnapshot() === before, true);
  const r = c.update(12.5, still);
  assert.equal(r.ok && r.clamped && near(r.dt, FOLLOW.MAX_DT), true);
  assert.equal(r.alpha <= 1 - Math.exp(-FOLLOW.LAMBDA * FOLLOW.MAX_DT) + 1e-12, true);
  assert.equal(c.update(0.016, null).ok, false);
  assert.equal(c.update(0.016, { getKinematics: () => ({ position: { x: NaN, y: 0, z: 0 } }) }).ok, false);
});

test('paused/disabled/error freeze the camera and resume has no jump', () => {
  for (const locked of ['paused', 'disabled', 'error']) {
    const c = createCameraFollow();
    const p = movingPlayer();
    c.seedFrom([0, 1.66, 0]);
    c.setMode('follow');
    p.applyMobileInput({ action: 'move', x: 1, y: 0, run: true });
    for (let i = 0; i < 30; i++) { p.update(1 / 60); c.update(1 / 60, p); }
    p.setState(locked, 'test');
    const frozen = c.getSnapshot();
    for (let i = 0; i < 120; i++) {
      const r = c.update(1 / 60, p);
      assert.equal(r.yielded, 'player_' + locked);
    }
    assert.equal(c.getSnapshot() === frozen, true);
    if (locked === 'paused') {
      p.resume('test', false);
      const r = c.update(1 / 60, p);
      const lag = dist3(frozen.target, { x: p.getKinematics().position.x, y: p.getKinematics().position.y + FOLLOW.TARGET_HEIGHT, z: p.getKinematics().position.z });
      assert.equal(r.ok && (r.displacement || 0) <= lag * (1 - Math.exp(-FOLLOW.LAMBDA / 60)) + 1e-9, true);
      assert.equal(dist3(c.getSnapshot().target, frozen.target) < lag, true); // sweeps, never snaps
    }
  }
});

test('measure page, dragging, flyTo and auto-orbit always win over follow', () => {
  const still = { getKinematics: () => ({ position: { x: 40, y: 0.06, z: 40 } }), getSnapshot: () => ({ state: 'idle' }) };
  const c = createCameraFollow({ measurePage: true });
  c.seedFrom([0, 1.66, 0]);
  assert.equal(c.setMode('follow').ok, false);
  const before = c.getSnapshot();
  assert.equal(c.update(0.016, still).yielded, 'measure_page');
  assert.equal(c.getSnapshot() === before, true);
  c.setMeasurePage(false);
  assert.equal(c.setMode('follow').ok, true);
  for (const [guard, reason] of [['measurePage', 'measure_page'], ['dragging', 'dragging'], ['camAnim', 'cam_anim'], ['autoOrbit', 'auto_orbit']]) {
    const r = c.update(0.016, still, { [guard]: true });
    assert.equal(r.yielded, reason);
    assert.equal(c.getSnapshot() === c.getSnapshot(), true);
  }
  assert.equal(dist3(c.getSnapshot().target, { x: 0, y: 1.66, z: 0 }), 0);
  // Guards released: follow moves again, by the damped fraction only.
  const r = c.update(0.016, still, {});
  assert.equal(r.ok && r.displacement > 0 && r.alpha < 0.07, true);
});

test('enable framing is one-time; applyTo writes only target, never yaw/pitch/dist', () => {
  const cam = { yaw: 0.03, pitch: 0.19, dist: 138, target: [0, 11.2, 20] };
  const c = createCameraFollow();
  c.setMode('follow', cam);
  assert.equal(cam.dist, FOLLOW.DEFAULT_DIST);
  assert.equal(cam.pitch, FOLLOW.DEFAULT_PITCH);
  assert.deepEqual(cam.target, [0, 11.2, 20]); // seeded, not snapped: no jump
  cam.yaw = 1.2; cam.pitch = 0.5; cam.dist = 25; // user drags / wheels
  const still = { getKinematics: () => ({ position: { x: 2, y: 0.06, z: 3 } }), getSnapshot: () => ({ state: 'idle' }) };
  c.update(0.016, still);
  assert.equal(c.applyTo(cam).ok, true);
  assert.equal(cam.yaw === 1.2 && cam.pitch === 0.5 && cam.dist === 25, true);
  assert.equal(near(cam.target[0], c.getSnapshot().target.x), true);
  c.setMode('static');
  const t = [...cam.target];
  c.update(0.016, still);
  c.applyTo(cam);
  assert.deepEqual(cam.target, t);
});

test('first follow frame without a seed starts on the player, not the origin', () => {
  const c = createCameraFollow();
  c.setMode('follow');
  const still = { getKinematics: () => ({ position: { x: -335, y: 0.06, z: -12 } }), getSnapshot: () => ({ state: 'idle' }) };
  const r = c.update(0.016, still);
  assert.equal(r.seeded && r.displacement === 0, true);
  assert.deepEqual({ ...c.getSnapshot().target }, { x: -335, y: 0.06 + FOLLOW.TARGET_HEIGHT, z: -12 });
});

test('P1.1/P1.2 frozen files are untouched and diagnostics pass', () => {
  assert.equal(sha(path.join(p12, 'dev/js/sanaa-player.js')), 'deabdb29d9aa84022ff62fcfedb434060e522e76362456b9cd0eae8091732f93');
  assert.equal(sha(path.join(p12, 'tests/p1.2-player-kinematics-test.mjs')), '171cb5e8ec14885ed9a36a1e69fa28fe2749761c322425682e4d163f860c79fa');
  assert.equal(sha(path.join(p12, 'docs/P1.2-PLAYER-KINEMATICS.md')), 'ead69020968c9226647a8099b5db1b9deb1a31b2814da7e2ec402e84fdcf7491');
  assert.equal(sha(path.join(p12, 'sanaa-002-P1.2.zip')), 'bca0597ca09fa171ffde9abcfcaaf7f20eca1df8424b36bd17c837f6e5ff361e');
  const c = createCameraFollow();
  assert.equal(c.runDiagnostics().ok, true);
  // Static guarantees: no own loop, timers, input interception or network.
  assert.equal(/requestAnimationFrame|setInterval|setTimeout|preventDefault|stopPropagation|addEventListener|https?:\/\//.test(cameraSrc), false);
});

test('r2 guard: setMode(follow, cam) and applyTo reject measurePage without mutating cam', () => {
  const cam = { yaw: 0.4, pitch: 0.30, dist: 54, target: [100, 200, 300] };
  const c = createCameraFollow({ measurePage: true });
  const rSet = c.setMode('follow', cam);
  assert.deepEqual([rSet.ok, rSet.reason, c.getMode(), cam.dist, cam.pitch], [false, 'measure_page_locked', 'static', 54, 0.30]);
  assert.deepEqual(cam.target, [100, 200, 300]);
  const rApp = c.applyTo(cam);
  assert.equal(rApp.ok === false && rApp.reason === 'measure_page_locked', true);
  assert.deepEqual(cam.target, [100, 200, 300]);

  const c2 = createCameraFollow();
  const still = { getKinematics: () => ({ position: { x: 2, y: 0.06, z: 3 } }), getSnapshot: () => ({ state: 'idle' }) };
  c2.seedFrom([0, 1.66, 0]);
  assert.equal(c2.setMode('follow').ok, true);
  assert.equal(c2.update(0.016, still).ok, true);
  assert.equal(c2.setMeasurePage(true).ok, true);
  const midCam = { yaw: 0, pitch: 0.3, dist: 12, target: [100, 200, 300] };
  const midApp = c2.applyTo(midCam);
  assert.equal(midApp.ok === false && midApp.reason === 'measure_page_locked', true);
  assert.deepEqual(midCam.target, [100, 200, 300]);
});

test('r2 guard: applyTo refuses to overwrite cam.target after any yield, invalid_dt, invalid_player, or locked state', () => {
  const still = { getKinematics: () => ({ position: { x: 5, y: 0.06, z: 5 } }), getSnapshot: () => ({ state: 'idle' }) };
  const c = createCameraFollow();
  c.seedFrom([0, 1.66, 0]);
  assert.equal(c.setMode('follow').ok, true);
  assert.equal(c.update(0.016, still).ok, true);

  const cases = [
    () => c.update(0.016, still, { dragging: true }),
    () => c.update(0.016, still, { camAnim: true }),
    () => c.update(0.016, still, { autoOrbit: true }),
    () => c.update(0.016, still, { measurePage: true }),
    () => c.update(0.016, null),
    () => c.update(NaN, still),
    () => c.update(0.016, { getKinematics: () => ({ position: { x: 5, y: 0.06, z: 5 } }), getSnapshot: () => ({ state: 'paused' }) }),
    () => c.update(0.016, { getKinematics: () => ({ position: { x: 5, y: 0.06, z: 5 } }), getSnapshot: () => ({ state: 'disabled' }) }),
    () => c.update(0.016, { getKinematics: () => ({ position: { x: 5, y: 0.06, z: 5 } }), getSnapshot: () => ({ state: 'error' }) }),
  ];

  for (const trigger of cases) {
    const cam = { yaw: 0, pitch: 0.3, dist: 10, target: [100, 200, 300] };
    trigger();
    const res = c.applyTo(cam);
    assert.equal(res.ok, false);
    assert.deepEqual(cam.target, [100, 200, 300]);
  }

  // Subsequent clean update restores applyTo cleanly.
  const okCam = { yaw: 0, pitch: 0.3, dist: 10, target: [100, 200, 300] };
  assert.equal(c.update(0.016, still, {}).ok, true);
  assert.equal(c.applyTo(okCam).ok, true);
  assert.equal(near(okCam.target[0], c.getSnapshot().target.x), true);
});

test('r2 guard: applyTo requires array cam.target and blocks right after setMode until update succeeds', () => {
  const still = { getKinematics: () => ({ position: { x: 4, y: 0.06, z: 4 } }), getSnapshot: () => ({ state: 'idle' }) };
  const c = createCameraFollow();
  c.seedFrom([1, 2, 3]);
  assert.equal(c.setMode('follow').ok, true);
  const cam = { yaw: 0, pitch: 0.3, dist: 10, target: [100, 200, 300] };
  assert.equal(c.applyTo(cam).ok === false && c.applyTo(cam).reason === 'not_updated', true);
  assert.deepEqual(cam.target, [100, 200, 300]);
  assert.deepEqual(c.applyTo({ target: { x: 0, y: 0, z: 0 } }), { ok: false, reason: 'invalid_cam' });
  assert.equal(c.update(0.016, still).ok, true);
  assert.equal(c.applyTo(cam).ok, true);
  assert.equal(c.reset().ok, true);
  assert.equal(c.getMode(), 'static');
});

test('r3 guard: seedFrom and applyTo reject bad length/non-finite/frozen/non-writable targets without throwing or mutating', () => {
  const still = { getKinematics: () => ({ position: { x: 4, y: 0.06, z: 4 } }), getSnapshot: () => ({ state: 'idle' }) };
  const c = createCameraFollow();
  for (const badSeed of [[], [1, 2], [1, 2, 3, 9], [NaN, 0, 0], [0, Infinity, 0], [0, 0, 'x']]) {
    assert.deepEqual(c.seedFrom(badSeed), { ok: false, reason: 'invalid_target' });
  }
  assert.equal(c.setMode('follow').ok, true);
  assert.equal(c.update(0.016, still).ok, true);

  const badTargets = [[], [1, 2], [1, 2, 3, 9], [NaN, 0, 0], [0, Infinity, 0], [0, -Infinity, 0], [0, 0, 'x']];
  for (const t of badTargets) {
    const snap = [...t];
    const r = c.applyTo({ target: t });
    assert.deepEqual(r, { ok: false, reason: 'invalid_cam' });
    assert.deepEqual(t, snap);
  }

  const frozen = Object.freeze([10, 20, 30]);
  assert.doesNotThrow(() => {
    const r = c.applyTo({ target: frozen });
    assert.deepEqual(r, { ok: false, reason: 'target_not_writable', mode: 'follow' });
  });
  assert.deepEqual(frozen, [10, 20, 30]);

  const partial = [10, 20, 30];
  Object.defineProperty(partial, 2, { writable: false });
  assert.doesNotThrow(() => {
    const r = c.applyTo({ target: partial });
    assert.deepEqual(r, { ok: false, reason: 'target_not_writable', mode: 'follow' });
  });
  assert.deepEqual(partial, [10, 20, 30]);

  // Valid mutable target still writes cleanly after rejections.
  const okTarget = [0, 0, 0];
  assert.deepEqual(c.applyTo({ target: okTarget }), { ok: true, mode: 'follow' });
  assert.equal(near(okTarget[0], c.getSnapshot().target.x), true);
});
