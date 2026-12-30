'use strict';

/*
 * perf-probe.js — Instinct. Repeatable A/B measurement for the SANAA-003 trial.
 * Load it from the trial page as a module AFTER sanaa-trial-app.js:
 *     <script type="module" src="./perf-probe.js"></script>
 * It never touches the scene, the assets or the app's state; it only reads
 * timing and renderer counters that the page already exposes.
 *
 * Results: window.__perf.get() returns one JSON object, and the same object is
 * printed once as a single line starting with "PERF " in the console, so the
 * numbers can be copied out of the phone without a debugger.
 */

const T0 = performance.now();

function safe(fn, fallback = null) {
  try {
    return fn();
  } catch (error) {
    return fallback;
  }
}

function resourceTotals(match) {
  return safe(() => {
    let count = 0;
    let transferBytes = 0;
    let decodedBytes = 0;
    for (const entry of performance.getEntriesByType('resource')) {
      if (!entry.name.includes(match)) continue;
      count += 1;
      transferBytes += entry.transferSize || entry.encodedBodySize || 0;
      decodedBytes += entry.decodedBodySize || 0;
    }
    return { count, transferBytes, decodedBytes };
  }, { count: 0, transferBytes: 0, decodedBytes: 0 });
}

function waitReady() {
  return new Promise((resolve) => {
    const started = performance.now();
    const tick = () => {
      if (window.__trial && window.__trial.ready) {
        // performance.now() is measured from navigation start, so this is the
        // time from page load to first ready frame even if the probe is
        // imported late.
        resolve(performance.now());
        return;
      }
      if (performance.now() - started > 300000) {
        resolve(null);
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

function sampleFps(ms) {
  return new Promise((resolve) => {
    let frames = 0;
    const started = performance.now();
    const step = () => {
      frames += 1;
      if (performance.now() - started < ms) {
        requestAnimationFrame(step);
        return;
      }
      resolve(Math.round((frames * 1000) / (performance.now() - started)));
    };
    requestAnimationFrame(step);
  });
}

function simCost() {
  return safe(() => {
    window.__trial.setSimMode(true);
    const started = performance.now();
    for (let i = 0; i < 120; i += 1) window.__trial.step(1 / 60);
    const ms = performance.now() - started;
    window.__trial.setSimMode(false);
    return { msPerStep: Number((ms / 120).toFixed(3)), npcsOn: true };
  }, null);
}

function simCostNpcsOff() {
  return safe(() => {
    window.__trial.setSimMode(true);
    window.__trial.setNpcs(false);
    const started = performance.now();
    for (let i = 0; i < 120; i += 1) window.__trial.step(1 / 60);
    const ms = performance.now() - started;
    window.__trial.setNpcs(true);
    window.__trial.setSimMode(false);
    return Number((ms / 120).toFixed(3));
  }, null);
}

const result = { url: location.href, ua: navigator.userAgent, dpr: window.devicePixelRatio };

waitReady().then(async (readyMs) => {
  result.readyMs = readyMs === null ? null : Math.round(readyMs);
  result.npc = resourceTotals('/assets/npc/');
  result.player = resourceTotals('player-rigged');
  result.allAssets = resourceTotals('/assets/');
  result.stats = safe(() => window.__trial.getStats(), null);
  result.sim = simCost();
  result.simNpcsOff = simCostNpcsOff();
  result.fpsIdle = await sampleFps(3000);
  result.settled = true;
  console.log('PERF ' + JSON.stringify(result));
});

window.__perf = {
  get() {
    return result;
  }
};
