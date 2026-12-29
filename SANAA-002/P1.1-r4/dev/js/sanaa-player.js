(() => {
  'use strict';

  const STATES = Object.freeze(['disabled', 'idle', 'moving', 'running', 'jumping', 'interacting', 'paused', 'error']);
  const TRANSITIONS = Object.freeze({
    disabled: Object.freeze(['idle', 'error']),
    idle: Object.freeze(['idle', 'moving', 'running', 'jumping', 'interacting', 'paused', 'disabled', 'error']),
    moving: Object.freeze(['idle', 'moving', 'running', 'jumping', 'interacting', 'paused', 'disabled', 'error']),
    running: Object.freeze(['idle', 'moving', 'running', 'jumping', 'interacting', 'paused', 'disabled', 'error']),
    jumping: Object.freeze(['idle', 'moving', 'running', 'paused', 'disabled', 'error']),
    interacting: Object.freeze(['idle', 'moving', 'paused', 'disabled', 'error']),
    paused: Object.freeze(['idle', 'disabled', 'error']),
    error: Object.freeze(['disabled']),
  });
  const EMPTY_INTENT = Object.freeze({ moveX: 0, moveY: 0, run: false, jump: false, interact: false, source: 'none', mode: 'foot', seq: 0 });
  const KEY_SET = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift', ' ', 'e']);
  const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const deriveState = (mag, run, jump, interact, paused) => paused ? 'paused' : interact ? 'interacting' : jump ? 'jumping' : mag > 0 ? (run ? 'running' : 'moving') : 'idle';
  const fillVec = (x, y, out) => { const fx = finite(x), fy = finite(y), l = Math.hypot(fx, fy); out.moveX = l > 1 ? fx / l : fx; out.moveY = l > 1 ? fy / l : fy; };

  function fillMobile(detail, out) {
    if (!detail || typeof detail !== 'object') { out.moveX = 0; out.moveY = 0; out.run = false; out.jump = false; out.interact = false; out.paused = false; out.mode = 'foot'; out.source = 'mobile'; return out; }
    const act = detail.action; fillVec(detail.x, detail.y, out);
    out.run = Boolean(detail.run); out.jump = act === 'jump' && detail.pressed !== false;
    out.interact = act === 'interact' && detail.pressed !== false; out.paused = Boolean(detail.paused);
    out.mode = detail.mode === 'drive' ? 'drive' : 'foot'; out.source = 'mobile'; return out;
  }
  function fillKeyboard(keys, out) {
    const has = (k) => Boolean(keys && (keys instanceof Set ? keys.has(k) : keys[k]));
    fillVec((has('d') || has('arrowright') ? 1 : 0) - (has('a') || has('arrowleft') ? 1 : 0), (has('w') || has('arrowup') ? 1 : 0) - (has('s') || has('arrowdown') ? 1 : 0), out);
    out.run = has('shift'); out.jump = has(' '); out.interact = has('e'); out.paused = false; out.mode = 'foot'; out.source = 'keyboard'; return out;
  }
  const adaptMobileSnapshot = (detail) => fillMobile(detail, {});
  const adaptKeyboardState = (keys) => fillKeyboard(keys, {});

  function createPlayerSystem() {
    let state = 'disabled', lastError = null, bridgeStatus = 'unknown', pauseReason = null, seq = 0;
    const heldKeys = new Set(), listeners = new Set(), transitions = [];
    const scratch = { moveX: 0, moveY: 0, run: false, jump: false, interact: false, paused: false, mode: 'foot', source: 'none' };
    const intent = { moveX: 0, moveY: 0, run: false, jump: false, interact: false, source: 'none', mode: 'foot', seq: 0 };
    let cachedIntent = EMPTY_INTENT, cachedSnapshot = Object.freeze({ state, bridgeStatus, lastError, intent: cachedIntent, transitions: 0 });
    const rebuildCache = () => {
      cachedIntent = Object.freeze({ ...intent });
      cachedSnapshot = Object.freeze({ state, bridgeStatus, lastError, intent: cachedIntent, transitions: transitions.length });
    };
    const notify = () => { for (const fn of listeners) { try { fn(cachedSnapshot); } catch (_) {} } };
    const zeroIntent = (source) => {
      heldKeys.clear();
      intent.moveX = 0; intent.moveY = 0; intent.run = false; intent.jump = false; intent.interact = false;
      intent.source = source || 'reset'; intent.seq = ++seq;
    };
    const canTransition = (to) => Boolean(TRANSITIONS[state] && TRANSITIONS[state].includes(to));

    function setState(to, reason) {
      if (to === 'idle' && bridgeStatus === 'disabled') return { ok: false, reason: 'bridge_disabled', from: state, to };
      if (!canTransition(to)) return { ok: false, reason: 'invalid_transition', from: state, to };
      const from = state; state = to;
      if (to === 'paused' || to === 'disabled' || to === 'error') zeroIntent(reason || to);
      pauseReason = to === 'paused' ? (reason || 'manual') : null;
      if (to !== 'error') lastError = null;
      if (transitions.length >= 64) transitions.shift();
      transitions.push(Object.freeze({ from, to, reason: reason || 'manual', seq: ++seq }));
      rebuildCache();
      if (from !== to) notify();
      return { ok: true, from, to };
    }

    function applyAdapted(a, reason) {
      if (state === 'disabled' || state === 'error' || state === 'paused') return { ok: false, reason: 'state_locked', state };
      const mag = Math.hypot(a.moveX, a.moveY), effRun = mag > 0 ? Boolean(a.run) : false;
      const target = deriveState(mag, effRun, a.jump, a.interact, a.paused);
      if (target !== state && !canTransition(target)) return { ok: false, reason: 'invalid_transition', from: state, to: target };
      if (target === 'paused') return setState('paused', a.source || reason);
      if (target === state && intent.moveX === a.moveX && intent.moveY === a.moveY && intent.run === effRun && intent.jump === a.jump && intent.interact === a.interact && intent.mode === a.mode && intent.source === a.source) {
        return { ok: true, from: state, to: state, unchanged: true };
      }
      intent.moveX = a.moveX; intent.moveY = a.moveY; intent.run = effRun;
      intent.jump = a.jump; intent.interact = a.interact; intent.source = a.source; intent.mode = a.mode; intent.seq = ++seq;
      if (target === state) { rebuildCache(); notify(); return { ok: true, from: state, to: state }; }
      return setState(target, reason);
    }

    function applyKeyboardEvent(type, key, isIgnored, isRepeat) {
      if (isIgnored) return { ok: false, reason: 'ignored-target' };
      if (isRepeat && type === 'keydown') return { ok: false, reason: 'repeat-ignored' };
      if (state === 'disabled' || state === 'error' || state === 'paused') return { ok: false, reason: 'state_locked', state };
      const k = String(key || '').toLowerCase();
      if (!KEY_SET.has(k)) return { ok: false, reason: 'unmapped-key' };
      if (type !== 'keydown' && type !== 'keyup') return { ok: false, reason: 'unknown-event' };
      const want = type === 'keydown';
      if (heldKeys.has(k) === want) return { ok: false, reason: 'no-change', state };
      if (want) heldKeys.add(k); else heldKeys.delete(k);
      const res = applyAdapted(fillKeyboard(heldKeys, scratch), 'keyboard-' + type);
      if (!res.ok) { if (want) heldKeys.delete(k); else heldKeys.add(k); }
      return res;
    }

    function resetSafe(reason) {
      if (state === 'disabled' || state === 'error' || state === 'paused') { zeroIntent(reason || 'focus-loss'); rebuildCache(); notify(); return { ok: true, from: state, to: state }; }
      return setState('paused', reason || 'focus-loss');
    }

    function resume(reason, onlyAutoReasons) {
      if (bridgeStatus === 'disabled') return { ok: false, reason: 'bridge_disabled', state };
      if (state !== 'paused') return { ok: false, reason: 'not_paused', state };
      if (onlyAutoReasons && pauseReason !== 'window-blur' && pauseReason !== 'tab-hidden') return { ok: false, reason: 'manual_pause', state };
      return setState('idle', reason || 'resume');
    }

    function disableByBridge() {
      bridgeStatus = 'disabled';
      if (state === 'disabled') { zeroIntent('bridge-disabled'); rebuildCache(); notify(); return { ok: true, from: 'disabled', to: 'disabled' }; }
      return setState('disabled', 'bridge-disabled');
    }

    function runDiagnostics() {
      const probe = createPlayerSystem(), log = [];
      const rec = (label, r) => log.push(Object.freeze({ label, ok: r.ok, from: r.from || probe.getSnapshot().state, to: r.to || probe.getSnapshot().state }));
      rec('invalid-from-disabled', probe.setState('moving', 'diag'));
      rec('enable', probe.setState('idle', 'diag'));
      rec('mobile-run', probe.applyMobileInput({ action: 'move', x: 3, y: 4, run: true, mode: 'foot' }));
      rec('manual-pause-zero', probe.setState('paused', 'manual'));
      rec('resume-after-pause', probe.resume('diag', false));
      rec('disable', probe.setState('disabled', 'diag'));
      const snap = probe.getSnapshot();
      const ok = log[0].ok === false && log.slice(1).every((x) => x.ok) && snap.state === 'disabled' && snap.intent.moveX === 0 && !snap.intent.run;
      return Object.freeze({ ok, log: Object.freeze(log), finalState: snap.state });
    }

    return {
      version: '1.1.3', states: STATES, transitions: TRANSITIONS, emptyIntent: EMPTY_INTENT,
      setState, setBridgeStatus(s) { bridgeStatus = String(s || 'unknown'); rebuildCache(); },
      failSafe(err) { lastError = String((err && err.message) || err || 'error'); return setState('error', 'error'); },
      disableByBridge, applyMobileInput(d) { return applyAdapted(fillMobile(d, scratch), 'mobile-input'); },
      applyKeyboardEvent, resetSafe, resume,
      getIntent: () => cachedIntent, getSnapshot: () => cachedSnapshot,
      getTransitionLog: () => Object.freeze(transitions.slice()),
      subscribe(fn) { if (typeof fn === 'function') listeners.add(fn); return () => listeners.delete(fn); },
      runDiagnostics,
    };
  }

  const core = { version: '1.1.3', STATES, TRANSITIONS, createPlayerSystem, adaptMobileSnapshot, adaptKeyboardState };
  if (typeof module !== 'undefined' && module.exports) module.exports = core;

  if (typeof window !== 'undefined' && !window.SanaaPlayer) {
    try {
      const instance = createPlayerSystem();
      const isTextOrModal = (el) => Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable || (typeof document !== 'undefined' && document.querySelector('dialog[open]'))));
      instance.setBridgeStatus(window.SANAA ? 'ready' : 'pending');
      window.addEventListener('sanaa:ready', () => instance.setBridgeStatus('ready'), { passive: true });
      window.addEventListener('sanaa:bridge-disabled', () => instance.disableByBridge(), { passive: true });
      window.addEventListener('sanaa:mobile-input', (e) => { if (instance.getSnapshot().state !== 'disabled') instance.applyMobileInput(e && e.detail); }, { passive: true });
      window.addEventListener('keydown', (e) => { if (instance.getSnapshot().state !== 'disabled' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) instance.applyKeyboardEvent('keydown', e.key, isTextOrModal(e.target), e.repeat); }, { passive: true });
      window.addEventListener('keyup', (e) => { if (instance.getSnapshot().state !== 'disabled') instance.applyKeyboardEvent('keyup', e.key, false, false); }, { passive: true });
      window.addEventListener('blur', () => instance.resetSafe('window-blur'), { passive: true });
      window.addEventListener('focus', () => { if (typeof document === 'undefined' || !document.hidden) instance.resume('window-focus', true); }, { passive: true });
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) instance.resetSafe('tab-hidden'); else instance.resume('tab-visible', true); }, { passive: true });
      Object.defineProperty(window, 'SanaaPlayer', { value: Object.freeze({ ...core, instance, runDiagnostics: () => instance.runDiagnostics(), getSnapshot: () => instance.getSnapshot(), getIntent: () => instance.getIntent() }), writable: false, configurable: false, enumerable: true });
    } catch (err) { try { console.error('[SANAA] P1.1 player init failed safely', err); } catch (_) {} }
  }
})();
