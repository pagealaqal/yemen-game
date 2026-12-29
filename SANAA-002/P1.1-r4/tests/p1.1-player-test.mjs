import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const playerSrc = fs.readFileSync(path.join(root, 'dev/js/sanaa-player.js'), 'utf8');
const devHtml = fs.readFileSync(path.join(root, 'dev/index.html'), 'utf8');
const { createPlayerSystem, adaptMobileSnapshot, STATES } = createRequire(import.meta.url)('../dev/js/sanaa-player.js');

test('starts disabled, caches frozen snapshots (zero-alloc reads), rejects invalid transitions', () => {
  const p = createPlayerSystem();
  const s1 = p.getSnapshot(), s2 = p.getSnapshot();
  assert.equal(s1 === s2 && s1.intent === s2.intent && s1.state === 'disabled' && Object.isFrozen(s1) && Object.isFrozen(s1.intent), true);
  assert.equal(p.setState('moving').ok || p.applyMobileInput({ action: 'move', x: 1, y: 0 }).ok, false);
  assert.equal(p.getSnapshot() === s1, true);
});

test('normVec preserves exact angle and mobile adapter clamps cleanly', () => {
  const v = adaptMobileSnapshot({ x: 3, y: 4, run: 1, action: 'jump', pressed: true, mode: 'drive' });
  assert.equal(Math.abs(v.moveX - 0.6) < 1e-6 && Math.abs(v.moveY - 0.8) < 1e-6 && v.run && v.jump && v.mode === 'drive', true);
});

test('rejected transition never mutates intent/seq/heldKeys; identical mobile event skips cache & notify', () => {
  const p = createPlayerSystem();
  let calls = 0;
  p.subscribe(() => { calls++; });
  p.setState('idle');
  p.applyMobileInput({ action: 'move', x: 0.5, y: 0, run: false, mode: 'foot' });
  const sameSnap = p.getSnapshot(), sameCalls = calls;
  const noop = p.applyMobileInput({ action: 'move', x: 0.5, y: 0, run: false, mode: 'foot' });
  assert.equal(noop.ok && noop.unchanged === true && p.getSnapshot() === sameSnap && calls === sameCalls, true);
  p.applyMobileInput({ action: 'jump', pressed: true, x: 0, y: 0, run: false });
  const before = p.getSnapshot(), cBefore = calls;
  assert.equal(p.applyMobileInput({ action: 'interact', pressed: true, x: 0.9, y: 0.9, run: true }).ok, false);
  assert.equal(p.applyKeyboardEvent('keydown', 'e', false).ok, false);
  assert.equal(p.getSnapshot() === before && calls === cBefore, true);
  assert.equal(p.applyMobileInput({ action: 'move', x: 0, y: 0 }).to, 'idle');
  assert.equal(p.getIntent().interact, false);
});

test('paused/disabled (mobile or direct setState) from active state zeroes intent and keeps it zero after resume', () => {
  const p = createPlayerSystem();
  p.setState('idle');
  p.applyMobileInput({ action: 'move', x: 0.8, y: 0.6, run: true, mode: 'foot' });
  assert.equal(p.applyMobileInput({ action: 'move', x: 1, y: 0, run: true, paused: true }).to, 'paused');
  assert.deepEqual([p.getIntent().moveX, p.getIntent().moveY, p.getIntent().run, p.getIntent().jump, p.getIntent().interact], [0, 0, false, false, false]);
  assert.equal(p.resume('manual-resume', false).to, 'idle');
  p.applyMobileInput({ action: 'move', x: 0.6, y: 0.8, run: true, mode: 'foot' });
  assert.equal(p.setState('paused', 'manual').to, 'paused');
  assert.deepEqual([p.getIntent().moveX, p.getIntent().moveY, p.getIntent().run], [0, 0, false]);
  assert.equal(p.resume('user', false).to, 'idle');
  assert.deepEqual([p.getIntent().moveX, p.getIntent().moveY, p.getIntent().run], [0, 0, false]);
  p.applyMobileInput({ action: 'move', x: 0.6, y: 0.8, run: true });
  assert.equal(p.setState('disabled', 'manual').to, 'disabled');
  assert.deepEqual([p.getIntent().moveX, p.getIntent().moveY, p.getIntent().run], [0, 0, false]);
});

test('keyboard ignores repeat/no-op/text inputs and zeroes run when idle', () => {
  const p = createPlayerSystem();
  let calls = 0;
  p.setState('idle'); p.subscribe(() => { calls++; });
  assert.equal(p.applyKeyboardEvent('keydown', 'Shift', false).ok && p.getSnapshot().state === 'idle' && p.getIntent().run === false, true);
  assert.equal(p.applyKeyboardEvent('keydown', 'w', false).to, 'running');
  const cAfterW = calls;
  assert.equal(p.applyKeyboardEvent('keydown', 'w', false, true).ok || p.applyKeyboardEvent('keydown', 'w', false, false).ok, false);
  assert.equal(calls === cAfterW && p.applyKeyboardEvent('keyup', 'w', false).to === 'idle' && p.getIntent().run === false, true);
});

test('blur/resume, bridge-disabled, diagnostics, and static guarantees pass', () => {
  const p = createPlayerSystem();
  let calls = 0;
  p.setState('idle'); p.applyKeyboardEvent('keydown', 'w', false);
  assert.equal(p.resetSafe('window-blur').to, 'paused');
  const snap = p.getSnapshot(); p.subscribe(() => { calls++; });
  assert.equal(p.applyMobileInput({ paused: true, x: 0.8, y: 0.6, run: true }).ok === false && p.getSnapshot() === snap && calls === 0, true);
  assert.equal(p.resume('window-focus', true).to, 'idle');
  p.setState('paused', 'manual');
  assert.equal(p.resume('window-focus', true).ok === false && p.resume('user', false).to === 'idle', true);
  assert.equal(p.disableByBridge().to === 'disabled' && !p.setState('idle').ok && !p.resume('x', false).ok, true);
  assert.deepEqual(STATES, ['disabled', 'idle', 'moving', 'running', 'jumping', 'interacting', 'paused', 'error']);
  assert.equal(createPlayerSystem().runDiagnostics().ok, true);
  assert.equal(/requestAnimationFrame|setInterval|setTimeout|preventDefault|stopPropagation|pointerdown|pointermove|wheel|https?:\/\//.test(playerSrc), false);
  assert.equal(devHtml.includes('<script src="js/sanaa-player.js"></script><!-- [SANAA-P1.1] -->'), true);
});
