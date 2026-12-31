(() => {
  'use strict';

  // SANAA-002 / P1.3-r3 — Player Camera Follow (v1.3.2)
  // Separate camera module. It reads the player system (P1.1/P1.2) through
  // getKinematics()/getSnapshot() only and never mutates it. It owns no
  // render loop, no timers and no input listeners: the page calls update()
  // once per frame from its existing loop and passes the guards that must
  // win over follow (measure page, user dragging, flyTo animation,
  // auto-orbit). Follow moves only the orbit target; yaw/pitch/dist stay
  // the user's (presets, drag and wheel keep working untouched).
  // r2 enforces measurePage locking inside setMode/applyTo and blocks
  // applyTo internally after any yielded or failed update.
  // r3 enforces cam.target length === 3 with finite numbers and guarantees
  // applyTo never throws on frozen or non-writable target arrays.

  const MODES = Object.freeze(['static', 'follow']);
  const FOLLOW = Object.freeze({
    MAX_DT: 0.05,          // s, same clamp as player kinematics
    LAMBDA: 4.0,           // 1/s, exponential damping time constant
    TARGET_HEIGHT: 1.6,    // m above player origin (eye-ish look target)
    DEFAULT_DIST: 9,       // m, applied once when follow is enabled on a cam
    DEFAULT_PITCH: 0.32,   // rad, applied once when follow is enabled on a cam
    DEADZONE: 0.05,        // m, below this the target is left exactly as-is
  });
  const LOCKED_STATES = new Set(['paused', 'disabled', 'error']);
  const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const isValidTargetArray = (t) => (
    Array.isArray(t) && t.length === 3
    && finite(t[0]) !== null && finite(t[1]) !== null && finite(t[2]) !== null
  );

  function readPlayer(player) {
    if (!player || typeof player !== 'object') return null;
    let kin = null, state = null;
    try {
      kin = typeof player.getKinematics === 'function' ? player.getKinematics() : player.kinematics || player;
      const snap = typeof player.getSnapshot === 'function' ? player.getSnapshot() : player.snapshot;
      state = snap && typeof snap.state === 'string' ? snap.state : (typeof player.state === 'string' ? player.state : null);
    } catch (_) { return null; }
    const p = kin && kin.position;
    if (!p || finite(p.x) === null || finite(p.y) === null || finite(p.z) === null) return null;
    return { x: p.x, y: p.y, z: p.z, state };
  }

  function createCameraFollow(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const lambda = finite(opts.lambda) !== null && opts.lambda > 0 ? opts.lambda : FOLLOW.LAMBDA;
    const targetHeight = finite(opts.targetHeight) !== null ? opts.targetHeight : FOLLOW.TARGET_HEIGHT;
    const deadzone = finite(opts.deadzone) !== null && opts.deadzone >= 0 ? opts.deadzone : FOLLOW.DEADZONE;
    let mode = 'static'; // explicit default: follow is opt-in only
    let measurePage = Boolean(opts.measurePage);
    let seeded = false;
    let canApply = false;
    let blockReason = null;
    const target = { x: 0, y: 0, z: 0 };
    let steps = 0;
    let cached = Object.freeze({ mode, measurePage, seeded, target: Object.freeze({ ...target }), steps });

    const rebuild = () => {
      cached = Object.freeze({ mode, measurePage, seeded, target: Object.freeze({ ...target }), steps });
    };
    const blockApply = (reason) => { canApply = false; blockReason = reason; };

    function seedFrom(camOrTarget) {
      const t = camOrTarget && Array.isArray(camOrTarget.target) ? camOrTarget.target
        : camOrTarget && Array.isArray(camOrTarget) ? camOrTarget : null;
      if (!isValidTargetArray(t)) return { ok: false, reason: 'invalid_target' };
      target.x = t[0]; target.y = t[1]; target.z = t[2];
      seeded = true; rebuild();
      return { ok: true, snapshot: cached };
    }

    function setMode(next, cam) {
      if (!MODES.includes(next)) return { ok: false, reason: 'invalid_mode', mode };
      if (next === 'follow' && measurePage) return { ok: false, reason: 'measure_page_locked', mode, snapshot: cached };
      if (next === mode) return { ok: true, mode, unchanged: true, snapshot: cached };
      mode = next;
      blockApply('not_updated');
      if (mode === 'follow' && cam && typeof cam === 'object') {
        // One-time framing only. After this, yaw/pitch/dist are the user's:
        // presets, drag, pinch and wheel are never fought by follow.
        if (!seeded) seedFrom(cam);
        if (finite(cam.dist) !== null) cam.dist = FOLLOW.DEFAULT_DIST;
        if (finite(cam.pitch) !== null) cam.pitch = FOLLOW.DEFAULT_PITCH;
      }
      rebuild();
      return { ok: true, mode, snapshot: cached };
    }

    function setMeasurePage(on) {
      const v = Boolean(on);
      if (v) blockApply('measure_page_locked');
      if (v === measurePage) return { ok: true, measurePage, unchanged: true, snapshot: cached };
      measurePage = v; rebuild();
      return { ok: true, measurePage, snapshot: cached };
    }

    // guards: { measurePage, dragging, camAnim, autoOrbit } — any truthy
    // guard makes follow yield this frame with zero mutation and blocks
    // applyTo until a subsequent valid, non-yielded update succeeds.
    function update(dt, player, guards) {
      if (typeof dt !== 'number' || !Number.isFinite(dt) || dt <= 0) {
        blockApply('invalid_dt');
        return { ok: false, reason: 'invalid_dt' };
      }
      const g = guards && typeof guards === 'object' ? guards : {};
      if (measurePage || g.measurePage) {
        blockApply('measure_page_locked');
        return { ok: true, mode, yielded: 'measure_page', unchanged: true, snapshot: cached };
      }
      if (mode !== 'follow') {
        blockApply('not_follow');
        return { ok: true, mode, unchanged: true, snapshot: cached };
      }
      if (g.dragging) {
        blockApply('dragging');
        return { ok: true, mode, yielded: 'dragging', unchanged: true, snapshot: cached };
      }
      if (g.camAnim) {
        blockApply('cam_anim');
        return { ok: true, mode, yielded: 'cam_anim', unchanged: true, snapshot: cached };
      }
      if (g.autoOrbit) {
        blockApply('auto_orbit');
        return { ok: true, mode, yielded: 'auto_orbit', unchanged: true, snapshot: cached };
      }
      const p = readPlayer(player);
      if (!p) {
        blockApply('invalid_player');
        return { ok: false, reason: 'invalid_player', snapshot: cached };
      }
      if (p.state && LOCKED_STATES.has(p.state)) {
        // paused/disabled/error: freeze exactly and block applyTo. The player
        // position is frozen too, so resuming continues damping — no jump.
        blockApply('player_' + p.state);
        return { ok: true, mode, yielded: 'player_' + p.state, unchanged: true, snapshot: cached };
      }
      const desiredX = p.x, desiredY = p.y + targetHeight, desiredZ = p.z;
      if (!seeded) {
        // First follow frame with no seeded cam target: start on the player
        // instead of sweeping in from the origin.
        target.x = desiredX; target.y = desiredY; target.z = desiredZ;
        seeded = true; canApply = true; blockReason = null; steps++; rebuild();
        return { ok: true, mode, seeded: true, displacement: 0, snapshot: cached };
      }
      const dx = desiredX - target.x, dy = desiredY - target.y, dz = desiredZ - target.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= deadzone) {
        canApply = true; blockReason = null;
        return { ok: true, mode, unchanged: true, displacement: 0, snapshot: cached };
      }
      const cdt = dt > FOLLOW.MAX_DT ? FOLLOW.MAX_DT : dt;
      // Frame-rate independent exponential damping.
      // Pure exponential: exactly frame-rate independent, and alpha is
      // bounded by 1-exp(-lambda*MAX_DT), so no frame can jump the target
      // onto the player; it always sweeps smoothly.
      const alpha = 1 - Math.exp(-lambda * cdt);
      target.x += dx * alpha; target.y += dy * alpha; target.z += dz * alpha;
      canApply = true; blockReason = null; steps++; rebuild();
      return { ok: true, mode, dt: cdt, clamped: dt > FOLLOW.MAX_DT, alpha, displacement: dist * alpha, snapshot: cached };
    }

    // Write the smoothed target into the page cam ({yaw,pitch,dist,target}).
    // cam.target must be a writable Array of exactly 3 finite numbers. Only
    // target is written; yaw/pitch/dist are never touched here. Enforces
    // measurePage, canApply, length/finiteness, and non-throwing writes.
    function applyTo(cam) {
      if (!cam || !isValidTargetArray(cam.target)) return { ok: false, reason: 'invalid_cam' };
      if (measurePage) return { ok: false, reason: 'measure_page_locked', mode };
      if (mode !== 'follow' || !seeded) return { ok: true, mode, unchanged: true };
      if (!canApply) return { ok: false, reason: blockReason || 'apply_blocked', mode };
      const t = cam.target;
      if (Object.isFrozen(t)) return { ok: false, reason: 'target_not_writable', mode };
      const d0 = Object.getOwnPropertyDescriptor(t, 0);
      const d1 = Object.getOwnPropertyDescriptor(t, 1);
      const d2 = Object.getOwnPropertyDescriptor(t, 2);
      if ((d0 && d0.writable === false && !d0.set) || (d1 && d1.writable === false && !d1.set) || (d2 && d2.writable === false && !d2.set)) {
        return { ok: false, reason: 'target_not_writable', mode };
      }
      const ox = t[0], oy = t[1], oz = t[2];
      try {
        t[0] = target.x; t[1] = target.y; t[2] = target.z;
      } catch (_) {
        try { t[0] = ox; t[1] = oy; t[2] = oz; } catch (__) {}
        return { ok: false, reason: 'target_not_writable', mode };
      }
      return { ok: true, mode };
    }

    function reset() {
      mode = 'static'; seeded = false; canApply = false; blockReason = null; steps = 0;
      target.x = 0; target.y = 0; target.z = 0;
      rebuild();
      return { ok: true, snapshot: cached };
    }

    function runDiagnostics() {
      const probe = createCameraFollow();
      const still = { getKinematics: () => ({ position: { x: 10, y: 0.06, z: 20 } }), getSnapshot: () => ({ state: 'idle' }) };
      const log = [];
      const rec = (label, r) => log.push(Object.freeze({ label, ok: r.ok }));
      const guardCam = { yaw: 0, pitch: 0.3, dist: 54, target: [100, 200, 300] };
      const frozenCam = { yaw: 0, pitch: 0.3, dist: 54, target: Object.freeze([10, 20, 30]) };
      rec('static-default', probe.update(0.016, still));
      rec('enable-follow', probe.setMode('follow'));
      rec('seed-on-player', probe.update(0.016, still));
      const frozenApply = probe.applyTo(frozenCam);
      rec('measure-yield', probe.update(0.016, still, { measurePage: true }));
      const blockedApply = probe.applyTo(guardCam);
      rec('drag-yield', probe.update(0.016, still, { dragging: true }));
      const mp = createCameraFollow({ measurePage: true });
      const mpLock = mp.setMode('follow', guardCam);
      const snap = probe.getSnapshot();
      const ok = log.every((x) => x.ok) && frozenApply.ok === false && blockedApply.ok === false && mpLock.ok === false && guardCam.dist === 54 && guardCam.target[0] === 100 && snap.mode === 'follow' && snap.target.x === 10 && snap.target.z === 20;
      return Object.freeze({ ok, log: Object.freeze(log), mode: snap.mode });
    }

    return {
      version: '1.3.2', modes: MODES, FOLLOW,
      setMode, getMode: () => mode,
      setMeasurePage, isMeasurePage: () => measurePage,
      seedFrom, update, applyTo, reset, runDiagnostics,
      getSnapshot: () => cached,
      // Export shape: mode is always written explicitly, default 'static'.
      exportState: () => Object.freeze({ version: '1.3.2', mode, measurePage, target: Object.freeze({ ...target }) }),
    };
  }

  const core = { version: '1.3.2', MODES, FOLLOW, createCameraFollow };
  if (typeof module !== 'undefined' && module.exports) module.exports = core;

  if (typeof window !== 'undefined' && !window.SanaaCamera) {
    try {
      const path = window.location && typeof window.location.pathname === 'string' ? window.location.pathname : '';
      const instance = createCameraFollow({ measurePage: /measure/i.test(path) });
      Object.defineProperty(window, 'SanaaCamera', {
        value: Object.freeze({ ...core, instance, getSnapshot: () => instance.getSnapshot(), exportState: () => instance.exportState() }),
        writable: false, configurable: false, enumerable: true,
      });
    } catch (err) { try { console.error('[SANAA] P1.3-r3 camera init failed safely', err); } catch (_) {} }
  }
})();
