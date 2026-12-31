/*
 * SANAA-005 wiring loader for the byte-identical SANAA-004 bridge.
 *
 * Why this loader exists (wiring finding, reported in REPORT.md §4):
 * sanaa-004-bridge.js is a UMD module whose factory() defines
 * window.SanaaBridge itself (Object.defineProperty, writable:false) before
 * the UMD wrapper assigns root.SanaaBridge = api. In a classic browser
 * script under 'use strict' that assignment throws
 * "Cannot assign to read only property 'SanaaBridge'" — the bridge was only
 * ever loaded under Node (require), where `module.exports` is taken and the
 * global assignment is never reached.
 *
 * This loader executes the exact same bytes (no change to the bridge file)
 * with a CommonJS `module` shim, so the `module.exports` branch is taken,
 * the factory still publishes the frozen window.SanaaBridge, and the
 * bridge API is the unmodified SANAA-004 surface.
 */
(function () {
  'use strict';
  try {
    if (window.SanaaBridge) return;
    var xhr = new XMLHttpRequest();
    xhr.open('GET', 'js/sanaa-004-bridge.js', false);
    xhr.send(null);
    if (xhr.status !== 200 && xhr.status !== 0) throw new Error('HTTP ' + xhr.status);
    var module = { exports: {} };
    var fn = new Function('module', 'exports', xhr.responseText);
    fn(module, module.exports);
    if (!window.SanaaBridge) throw new Error('bridge did not publish window.SanaaBridge');
  } catch (err) {
    console.error('[SANAA-005] SANAA-004 bridge load failed', err);
  }
})();
