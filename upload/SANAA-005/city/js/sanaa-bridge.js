/* SANAA Bridge v1.0.0 — classic script, works over file:// and local HTTP. */
(() => {
  'use strict';
  if (window.SanaaBridgeFactory || window.SANAA) return;

  let installed = false;

  // Deep copies only; never freeze or return engine-owned objects.
  function copy(v) {
    if (v === null || typeof v !== 'object') return typeof v === 'function' ? undefined : v;
    if (ArrayBuffer.isView(v)) return Object.freeze(Array.from(v));
    if (Array.isArray(v)) return Object.freeze(v.map(copy));
    const out = {};
    for (const k of Object.keys(v)) {
      const item = v[k];
      if (typeof item !== 'function' && item !== undefined) out[k] = copy(item);
    }
    return Object.freeze(out);
  }
  function num(v, name) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError('[SANAA] ' + name + ' must be a finite number');
    return v;
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function matrix(m) {
    if (!m || (m.length !== 16)) throw new TypeError('[SANAA] expected a 4x4 matrix');
    const a = new Float32Array(16);
    for (let i = 0; i < 16; i++) a[i] = num(m[i], 'matrix[' + i + ']');
    return a;
  }
  function emitter(listeners, safe, name, args) {
    const list = listeners.get(name);
    if (!list || list.length === 0) return;
    for (const e of list.slice()) {
      if (e.active) safe(e, name, args);
    }
  }

  function makeCollision(source, isInside, groundHeightAt, g) {
    let built = null;
    const IN = { x: -128, z: -152, w: 512, h: 416, size: 0.5 }; // 256 m x 208 m
    const AREA = { minX: -1050, maxX: 750, minZ: -1050, maxZ: 1260 };
    const CH = 16;

    const EMPTY = -32768;
    // Store centimeters in Int16 pairs to reduce collision-grid memory.
    const qLo = y => clamp(Math.floor(y * 100), -32000, 32000);
    const qHi = y => clamp(Math.ceil(y * 100), -32000, 32000);

    function* readGeometry() {
      const previous = source.gl.getParameter(source.gl.COPY_READ_BUFFER_BINDING);
      const gl = source.gl;
      try {
        for (const mesh of source.meshes) {
          let geometry;
          try {
            gl.bindBuffer(gl.COPY_READ_BUFFER, mesh.posBuf);
            const pos = new Float32Array(gl.getBufferParameter(gl.COPY_READ_BUFFER, gl.BUFFER_SIZE) / 4);
            gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, pos);
            gl.bindBuffer(gl.COPY_READ_BUFFER, mesh.idxBuf);
            const Ib = mesh.idxType === gl.UNSIGNED_INT ? Uint32Array : Uint16Array;
            const idx = new Ib(gl.getBufferParameter(gl.COPY_READ_BUFFER, gl.BUFFER_SIZE) / Ib.BYTES_PER_ELEMENT);
            gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, idx);
            geometry = { pos, idx };
          } finally {
            gl.bindBuffer(gl.COPY_READ_BUFFER, previous);
          }
          yield geometry;
        }
      } finally {
        gl.bindBuffer(gl.COPY_READ_BUFFER, previous);
      }
    }

    function build() {
      if (built) return built;
      if (!source) throw new Error('[SANAA] collision source unavailable');
      const t0 = performance.now();
      const count = IN.w * IN.h;
      const innerMin = new Int16Array(count).fill(32767);
      const innerMax = new Int16Array(count).fill(EMPTY);
      const chunks = new Map();
      let triangles = 0;
      let occupied = 0;

      function mark(x, z, lo, hi) {
        if (x < AREA.minX || x >= AREA.maxX || z < AREA.minZ || z >= AREA.maxZ) return;
        const channel = Math.abs(x - g.SAILA_X) < g.SAILA_HALF_W && z >= g.SAILA_Z_MIN && z <= g.SAILA_Z_MAX;
        if (hi <= (channel ? g.SAILA_DEPTH : 0) + 0.5) return;
        lo = qLo(lo); hi = qHi(hi);
        const ix = Math.floor((x - IN.x) / IN.size), iz = Math.floor((z - IN.z) / IN.size);
        if (ix >= 0 && iz >= 0 && ix < IN.w && iz < IN.h) {
          const k = iz * IN.w + ix;
          if (innerMax[k] === EMPTY) occupied++;
          if (lo < innerMin[k]) innerMin[k] = lo;
          if (hi > innerMax[k]) innerMax[k] = hi;
          return;
        }
        const cx = Math.floor(x), cz = Math.floor(z);
        const bx = Math.floor(cx / CH), bz = Math.floor(cz / CH);
        const key = (bx + 1024) * 4096 + (bz + 1024);
        let c = chunks.get(key);
        if (!c) {
          c = { min: new Int16Array(CH * CH).fill(32767), max: new Int16Array(CH * CH).fill(EMPTY) };
          chunks.set(key, c);
        }
        const k = (cz - bz * CH) * CH + (cx - bx * CH);
        if (c.max[k] === EMPTY) occupied++;
        if (lo < c.min[k]) c.min[k] = lo;
        if (hi > c.max[k]) c.max[k] = hi;
      }

      const ys = [0, 1, 2, 3, 4, 5, 6];
      for (const b of readGeometry()) {
        const p = b.pos, idx = b.idx;
        for (let i = 0; i + 2 < idx.length; i += 3) {
          const a = idx[i] * 3, c = idx[i + 1] * 3, d = idx[i + 2] * 3;
          const ax = p[a], ay = p[a + 1], az = p[a + 2];
          const bx = p[c], by = p[c + 1], bz = p[c + 2];
          const cx = p[d], cy = p[d + 1], cz = p[d + 2];
          const top = Math.max(ay, by, cy), bottom = Math.min(ay, by, cy);
          if (top <= g.SAILA_DEPTH + 0.5) continue;
          const ux = bx - ax, uy = by - ay, uz = bz - az;
          const vx = cx - ax, vy = cy - ay, vz = cz - az;
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const len = Math.hypot(nx, ny, nz);
          if (!len || Math.abs(ny) / len >= 0.5) continue;
          const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx);
          const minZ = Math.min(az, bz, cz), maxZ = Math.max(az, bz, cz);
          if (maxX < AREA.minX || minX >= AREA.maxX || maxZ < AREA.minZ || minZ >= AREA.maxZ) continue;
          triangles++;

          // Project onto the longest horizontal axis of the triangle and take
          // vertical slices, preserving the bottom and top of each slice.
          const dab = Math.hypot(bx - ax, bz - az), dac = Math.hypot(cx - ax, cz - az), dbc = Math.hypot(cx - bx, cz - bz);
          let px, pz, qx, qz;
          if (dab >= dac && dab >= dbc) { px = ax; pz = az; qx = bx; qz = bz; }
          else if (dac >= dbc) { px = ax; pz = az; qx = cx; qz = cz; }
          else { px = bx; pz = bz; qx = cx; qz = cz; }
          const L = Math.hypot(qx - px, qz - pz);
          if (L < 1e-6) { mark(ax, az, bottom, top); continue; }
          const dx = (qx - px) / L, dz = (qz - pz) / L;
          const nearInner = maxX >= IN.x && minX < IN.x + IN.w * IN.size && maxZ >= IN.z && minZ < IN.z + IN.w * IN.size;
          const step = nearInner ? 0.25 : 0.5;
          const n = Math.max(1, Math.ceil(L / step));
          const ta = (ax - px) * dx + (az - pz) * dz;
          const tb = (bx - px) * dx + (bz - pz) * dz;
          const tc = (cx - px) * dx + (cz - pz) * dz;
          for (let s = 0; s <= n; s++) {
            const t = (L * s) / n;
            let m = 0;
            // Three edges plus degenerate cases handled by endpoints.
            if ((ta <= t && tb >= t) || (tb <= t && ta >= t)) ys[m++] = tb === ta ? ay : ay + (by - ay) * (t - ta) / (tb - ta);
            if (ta === tb && t === ta) ys[m++] = by;
            if ((tb <= t && tc >= t) || (tc <= t && tb >= t)) ys[m++] = tc === tb ? by : by + (cy - by) * (t - tb) / (tc - tb);
            if (tb === tc && t === tb) ys[m++] = cy;
            if ((tc <= t && ta >= t) || (ta <= t && tc >= t)) ys[m++] = ta === tc ? cy : cy + (ay - cy) * (t - tc) / (ta - tc);
            if (ta === tc && t === ta) ys[m++] = ay;
            if (!m) continue;
            let lo = ys[0], hi = ys[0];
            for (let k = 1; k < m; k++) { if (ys[k] < lo) lo = ys[k]; if (ys[k] > hi) hi = ys[k]; }
            mark(px + dx * t, pz + dz * t, lo, hi);
          }
        }
      }
      source = null; // release retained CPU geometry
      built = {
        innerMin, innerMax, chunks,
        info: Object.freeze({
          buildMs: +(performance.now() - t0).toFixed(1), triangles, occupied,
          innerCellSize: 0.5, outerCellSize: 1,
          gridBytes: innerMin.byteLength + innerMax.byteLength + chunks.size * CH * CH * 4
        })
      };
      return built;
    }

    function cell(x, z) {
      const gr = build();
      const ix = Math.floor((x - IN.x) / 0.5), iz = Math.floor((z - IN.z) / 0.5);
      if (ix >= 0 && iz >= 0 && ix < IN.w && iz < IN.h) {
        const k = iz * IN.w + ix;
        return gr.innerMax[k] === EMPTY ? null : [gr.innerMin[k] / 100, gr.innerMax[k] / 100, 0.5];
      }
      const cx = Math.floor(x), cz = Math.floor(z);
      const bx = Math.floor(cx / CH), bz = Math.floor(cz / CH);
      const c = gr.chunks.get((bx + 1024) * 4096 + (bz + 1024));
      if (!c) return null;
      const k = (cz - bz * CH) * CH + cx - bx * CH;
      return c.max[k] === EMPTY ? null : [c.min[k] / 100, c.max[k] / 100, 1];
    }
    function blockedRaw(x, z, y) {
      const c = cell(x, z);
      if (!c) return false;
      return c[1] > y + 0.45 && c[0] < y + 1.6;
    }
    function height(x, z, y) { return y === undefined ? groundHeightAt(x, z) : num(y, 'y'); }

    return Object.freeze({
      prepare() { return build().info; },
      getInfo() { return built ? built.info : Object.freeze({ built: false }); },
      isBlocked(x, z, y) {
        num(x, 'x'); num(z, 'z');
        return blockedRaw(x, z, height(x, z, y));
      },
      queryCircle(x, z, r, y) {
        num(x, 'x'); num(z, 'z'); num(r, 'r');
        if (r < 0 || r > 20) throw new RangeError('[SANAA] radius must be between 0 and 20');
        const h = height(x, z, y);
        let hit = false, depth = 0, sx = 0, sz = 0;
        const size = (x >= IN.x - r - 1 && x < IN.x + IN.w * .5 + r + 1 && z >= IN.z - r - 1 && z < IN.z + IN.h * .5 + r + 1) ? 0.5 : 1;
        for (let gx = Math.floor((x - r) / size) * size; gx <= x + r; gx += size) {
          for (let gz = Math.floor((z - r) / size) * size; gz <= z + r; gz += size) {
            const cx = gx + size / 2, cz = gz + size / 2;
            if (!blockedRaw(cx, cz, h)) continue;
            const qx = clamp(x, gx, gx + size), qz = clamp(z, gz, gz + size);
            const d = Math.hypot(x - qx, z - qz);
            if (d > r || (d === r && d > 0)) continue;
            let nx = x - cx, nz = z - cz;
            const centerD = Math.hypot(nx, nz);
            const pen = centerD === 0 ? r + size / 2 : Math.max(0, r - d) + (d === 0 ? size / 2 : 0);
            if (centerD > 1e-9) { nx /= centerD; nz /= centerD; } else { nx = 1; nz = 0; }
            hit = true;
            sx += nx * Math.max(pen, 1e-4); sz += nz * Math.max(pen, 1e-4);
            if (pen > depth) depth = pen;
          }
        }
        const sl = Math.hypot(sx, sz);
        return Object.freeze({ hit, nx: sl > 1e-9 ? sx / sl : 0, nz: sl > 1e-9 ? sz / sl : 0, depth });
      },
      raycast2D(x0, z0, x1, z1, y) {
        num(x0, 'x0'); num(z0, 'z0'); num(x1, 'x1'); num(z1, 'z1');
        const d = Math.hypot(x1 - x0, z1 - z0);
        if (d > 5000) throw new RangeError('[SANAA] ray longer than 5000 m');
        const n = Math.max(1, Math.ceil(d / 0.25));
        for (let i = 0; i <= n; i++) {
          const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
          if (blockedRaw(x, z, height(x, z, y))) return Object.freeze({ hit: true, x, z, distance: d * t, t });
        }
        return Object.freeze({ hit: false, x: x1, z: z1, distance: d, t: 1 });
      }
    });
  }

  function factory(E) {
    if (installed) throw new Error('[SANAA] bridge already installed');
    if (!E || E.apiLevel !== 1) throw new Error('[SANAA] unsupported apiLevel');
    const { gl, canvas, state, vehicles, vehMeshes, peds, pedParts, pedArchetypes, stats, drawMesh,
      sampleLoopAt, flyTo, Mat4, MeshBuilder, mainProg, shadowProg, texCityDiff, texCityEmis, geo: g } = E;

    const hooks = { update: [], draw: [], shadow: [] };
    const events = new Map();
    let sequence = 0;
    let frame = 0;
    let phase = null;
    let mode = 'explore';
    let saved = null;
    let ready = false;
    const hookNames = new Set(['update', 'draw', 'shadow']);

    function call(e, name, args) {
      if (!e.active) return;
      try {
        e.fn(...args);
      } catch (err) {
        e.errors++;
        console.error('[SANAA] ' + name + ' callback error (' + e.errors + '/3)', err);
        if (e.errors >= 3) {
          e.active = false;
          e.remove();
          console.error('[SANAA] ' + name + ' callback disabled after 3 errors');
        }
      }
    }
    function entry(fn, priority) {
      if (priority !== undefined && !Number.isFinite(priority)) throw new TypeError('[SANAA] priority must be finite');
      if (typeof fn !== 'function') throw new TypeError('[SANAA] callback must be a function');
      return { fn, priority: priority || 0, order: sequence++, errors: 0, active: true, remove: null };
    }
    function addHook(name, fn, options) {
      const priority = typeof options === 'number' ? options : options && options.priority;
      const e = entry(fn, priority);
      hooks[name].push(e);
      hooks[name].sort((a, b) => a.priority - b.priority || a.order - b.order);
      e.remove = () => {
        if (!e.active && !hooks[name].includes(e)) return false;
        e.active = false;
        const i = hooks[name].indexOf(e);
        if (i >= 0) hooks[name].splice(i, 1);
        return i >= 0;
      };
      return () => e.remove();
    }
    function addEvent(name, fn) {
      if (typeof name !== 'string' || !name) throw new TypeError('[SANAA] event name must be a non-empty string');
      const e = entry(fn, 0);
      if (!events.has(name)) events.set(name, []);
      events.get(name).push(e);
      e.remove = () => {
        const list = events.get(name);
        const i = list ? list.indexOf(e) : -1;
        e.active = false;
        if (i >= 0) list.splice(i, 1);
        if (list && !list.length) events.delete(name);
        return i >= 0;
      };
      if (name === 'ready' && ready) queueMicrotask(() => call(e, 'ready', [Object.freeze({ version: '1.0.0' })]));
      return () => e.remove();
    }
    function removeSubs(list, fn) {
      if (!list) return false;
      let removed = false;
      for (const e of list.slice()) if (e.fn === fn) { e.remove(); removed = true; }
      return removed;
    }
    function publish(name, payload) {
      if (!events.has(name)) return;
      emitter(events, call, name, [payload]);
    }
    function on(name, fn, options) {
      return hookNames.has(name) ? addHook(name, fn, options) : addEvent(name, fn);
    }
    function off(name, fn) {
      return removeSubs(hookNames.has(name) ? hooks[name] : events.get(name), fn);
    }
    function emit(name, payload) {
      if (typeof name !== 'string' || !name || hookNames.has(name)) throw new TypeError('[SANAA] invalid event name');
      publish(name, copy(payload));
    }

    // ---- Static world data ----
    const landmarks = copy(g.LANDMARKS);
    const wall = copy(g.WALL_LOOP);
    const bastions = copy(g.BASTION_CIRCLES);
    const roads = copy(g.ROAD_PTS);
    const roundabouts = copy(g.ROUNDABOUTS);
    const sailaWidth = bz => (bz === 320 || bz === -380 || bz === -10 || bz === 530 || bz === 800) ? 10 : 7.6;
    const bridges = copy([
      ...g.OVERPASS_BRIDGES.map(b => ({ ...b, type: 'overpass' })),
      ...g.SAILA_BRIDGE_ZS.map(z => ({ id: 'saila_' + z, type: 'saila', x: g.SAILA_X, z, halfSpan: g.SAILA_HALF_W, halfW: sailaWidth(z), deckY: 0.08 }))
    ]);
    const presets = copy(g.CAM_PRESETS);
    const saila = copy({ x: g.SAILA_X, halfWidth: g.SAILA_HALF_W, depth: g.SAILA_DEPTH, zMin: g.SAILA_Z_MIN, zMax: g.SAILA_Z_MAX });
    let trafficRoutes = null;

    function groundHeightAt(x, z, refY) {
      num(x, 'x'); num(z, 'z');
      if (refY !== undefined) num(refY, 'refY');
      let base = (x > g.SAILA_X - g.SAILA_HALF_W - 1.5 && x < g.SAILA_X + g.SAILA_HALF_W + 1.5) ? 0.08 : 0.06;
      if (Math.abs(x - g.SAILA_X) < g.SAILA_HALF_W && z >= g.SAILA_Z_MIN && z <= g.SAILA_Z_MAX) {
        const onBridge = g.SAILA_BRIDGE_ZS.some(bz => Math.abs(z - bz) <= sailaWidth(bz));
        base = onBridge ? 0.08 : g.SAILA_DEPTH;
      }
      if (refY === undefined) {
        // Without a reference height, return the ground/channel level.
        return base;
      }
      let best = base;
      for (const br of g.OVERPASS_BRIDGES) {
        if (Math.abs(z - br.z) <= br.halfW && Math.abs(x - br.x) < br.halfSpan) {
          const y = g.bridgeDeckY(br, x) + 0.04;
          if (Math.abs(y - refY) < Math.abs(best - refY)) best = y;
        }
      }
      return best;
    }

    const world = Object.freeze({
      getStats: () => copy(stats),
      getLandmarks: () => landmarks,
      getLandmark(id) { return landmarks.find(l => l.id === id) || null; },
      getRoadPoints: () => roads,
      getTrafficRoutes() {
        if (!trafficRoutes) {
          const seen = new Map();
          for (const v of initialVehicles) {
            if (!seen.has(v.loop)) seen.set(v.loop, {
              id: v.name, totalLen: v.loop.totalLen,
              points: v.loop.pts.map(p => [p.x, p.y, p.z])
            });
          }
          trafficRoutes = copy(Array.from(seen.values()));
        }
        return trafficRoutes;
      },
      getWallLoop: () => wall,
      getBastions: () => bastions,
      getRoundabouts: () => roundabouts,
      getBridges: () => bridges,
      getSaila: () => saila,
      getCameraPresets: () => presets,
      getSunHour: () => state.sunHour,
      isInsideOldCity: (x, z) => g.pointInPoly(num(x, 'x'), num(z, 'z'), g.WALL_LOOP),
      pointInPoly(x, z, poly) {
        num(x, 'x'); num(z, 'z');
        if (poly === undefined) return g.pointInPoly(x, z, g.WALL_LOOP);
        if (!Array.isArray(poly)) throw new TypeError('[SANAA] polygon must be an array of [x,z]');
        for (const p of poly) {
          if (!p || typeof p.length !== 'number' || p.length < 2) throw new TypeError('[SANAA] invalid polygon point');
          num(p[0], 'polygon x'); num(p[1], 'polygon z');
        }
        return g.pointInPoly(x, z, poly);
      },
      distToWall: (x, z) => g.distToWall(num(x, 'x'), num(z, 'z')),
      distToRoad: (x, z) => g.distToRoad(num(x, 'x'), num(z, 'z')),
      groundHeightAt
    });
    const initialVehicles = vehicles.slice();
    const collision = makeCollision(
      { gl, meshes: [E.meshes.cityTex, E.meshes.houseTex, E.meshes.modernTex, E.meshes.landmarkTex, E.meshes.solid] },
      world.isInsideOldCity, groundHeightAt, g);

    // ---- Camera and UI ----
    function getCamera() {
      const c = state.cam;
      const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
      return copy({
        yaw: c.yaw, pitch: c.pitch, dist: c.dist, target: Array.from(c.target),
        position: [c.target[0] + Math.sin(c.yaw) * cp * c.dist, Math.max(1.8, c.target[1] + sp * c.dist), c.target[2] + Math.cos(c.yaw) * cp * c.dist],
        mode, autoOrbit: !!state.autoOrbit
      });
    }
    function setPins(onOff) {
      window.__SANAA_API.setPins(!!onOff);
    }
    function syncOrbit() {
      const b = document.getElementById('btn-orbit');
      if (b) b.setAttribute('aria-pressed', String(!!state.autoOrbit));
    }
    const gameKeys = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift', ' ', 'f', 'e']);
    function isGameKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return false;
      const dlg = document.querySelector('dialog[open]');
      if (dlg) return false;
      const k = typeof e.key === 'string' ? e.key.toLowerCase() : '';
      const codes = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyE', 'Space', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
      return gameKeys.has(k) || codes.includes(e.code);
    }
    function captureKey(e) {
      if (mode !== 'play' || !isGameKey(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      publish('input', copy({ type: e.type, key: e.key, code: e.code, repeat: !!e.repeat }));
    }
    function capturePointer(e) {
      if (mode !== 'play' || e.target !== canvas) return;
      e.stopImmediatePropagation();
      publish('input', copy({ type: e.type, x: e.clientX || 0, y: e.clientY || 0, button: e.button || 0, deltaY: e.deltaY || 0 }));
    }
    const pointerTypes = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'contextmenu'];
    function listenInput(enable) {
      const f = enable ? 'addEventListener' : 'removeEventListener';
      window[f]('keydown', captureKey, true);
      window[f]('keyup', captureKey, true);
      // Wheel must remain default-prevented on the canvas, as in the original.
      for (const t of pointerTypes) window[f](t, t === 'wheel' ? captureWheel : capturePointer, { capture: true, passive: false });
    }
    function captureWheel(e) {
      if (mode !== 'play' || e.target !== canvas) return;
      e.preventDefault();
      capturePointer(e);
    }

    function setMode(next) {
      if (next !== 'explore' && next !== 'play') throw new RangeError("[SANAA] mode must be 'explore' or 'play'");
      if (next === mode) return mode;
      const previous = mode;
      if (next === 'play') {
        saved = {
          yaw: state.cam.yaw, pitch: state.cam.pitch, dist: state.cam.dist, target: Array.from(state.cam.target),
          autoOrbit: state.autoOrbit, showPins: state.showPins
        };
        mode = 'play';
        state.camAnim = null;
        state.autoOrbit = false;
        syncOrbit();
        setPins(false);
        listenInput(true);
      } else {
        mode = 'explore';
        listenInput(false);
        state.camAnim = null;
        state.cam.yaw = saved.yaw; state.cam.pitch = saved.pitch; state.cam.dist = saved.dist;
        state.cam.target = Array.from(saved.target);
        state.autoOrbit = saved.autoOrbit;
        syncOrbit();
        setPins(saved.showPins);
        saved = null;
      }
      const payload = Object.freeze({ mode, previous });
      publish('mode', payload);
      publish('mode:changed', payload);
      return mode;
    }
    function requirePlay() {
      if (mode !== 'play') throw new Error("[SANAA] camera control requires camera.setMode('play')");
    }
    const camera = Object.freeze({
      get: getCamera,
      getMode: () => mode,
      setMode,
      set(p) {
        requirePlay();
        if (!p || typeof p !== 'object') throw new TypeError('[SANAA] camera settings must be an object');
        for (const k of Object.keys(p)) if (!['yaw', 'pitch', 'dist', 'target'].includes(k)) throw new TypeError('[SANAA] unknown camera field: ' + k);
        const c = state.cam;
        const yaw = p.yaw === undefined ? c.yaw : num(p.yaw, 'yaw');
        const pitch = p.pitch === undefined ? c.pitch : clamp(num(p.pitch, 'pitch'), 0.08, 1.48);
        const dist = p.dist === undefined ? c.dist : clamp(num(p.dist, 'dist'), 3.5, 3150);
        let target = Array.from(c.target);
        if (p.target !== undefined) {
          if (!p.target || p.target.length !== 3) throw new TypeError('[SANAA] target must be [x,y,z]');
          target = [num(p.target[0], 'target[0]'), num(p.target[1], 'target[1]'), num(p.target[2], 'target[2]')];
        }
        state.camAnim = null;
        state.cam.yaw = yaw; state.cam.pitch = pitch; state.cam.dist = dist; state.cam.target = target;
        return getCamera();
      },
      flyToLandmark(id) {
        requirePlay();
        const lm = g.LANDMARKS.find(l => l.id === id);
        if (!lm) throw new RangeError('[SANAA] unknown landmark: ' + id);
        flyTo(lm.cam);
      }
    });

    // ---- Traffic and pedestrians ----
    const ids = new WeakMap();
    let nextVehicle = 1, nextPed = 1;
    for (const v of vehicles) ids.set(v, 'v' + nextVehicle++);
    for (const p of peds) ids.set(p, 'p' + nextPed++);
    function vehicleSnap(v) {
      return Object.freeze({ id: ids.get(v), type: v.type, x: v.x, y: v.y, z: v.z, yaw: v.yaw,
        halfLen: v.halfLen, halfW: v.halfW, vel: v.vel });
    }
    function pedSnap(p) {
      return Object.freeze({ id: ids.get(p), archetype: pedArchetypes[p.partIdx], x: p.x, y: p.baseY, z: p.z,
        yaw: p.yaw, speed: p.speed, state: p.state, zone: p.zone });
    }
    function near(list, snap, x, z, r) {
      num(x, 'x'); num(z, 'z'); num(r, 'r');
      if (r < 0) throw new RangeError('[SANAA] radius must be >= 0');
      const r2 = r * r;
      return Object.freeze(list.filter(o => (o.x - x) ** 2 + (o.z - z) ** 2 <= r2)
        .sort((a, b) => ((a.x - x) ** 2 + (a.z - z) ** 2) - ((b.x - x) ** 2 + (b.z - z) ** 2))
        .map(snap));
    }
    const detachedV = new WeakMap(), detachedP = new WeakMap();
    function detachFrom(list, map, id, kind) {
      const i = list.findIndex(o => ids.get(o) === id);
      if (i < 0) return null;
      const o = list[i];
      list.splice(i, 1);
      const h = Object.freeze({ kind, id });
      map.set(h, o);
      return h;
    }
    function reinsert(list, all, o) {
      // Restore original relative ordering without replacing the engine array.
      const rank = all.indexOf(o);
      let i = 0;
      while (i < list.length && all.indexOf(list[i]) < rank) i++;
      list.splice(i, 0, o);
    }
    const initialPeds = peds.slice();
    const traffic = Object.freeze({
      listNear: (x, z, r) => near(vehicles, vehicleSnap, x, z, r),
      count: () => vehicles.length,
      detach(id) {
        requirePlay();
        const v = vehicles.find(o => ids.get(o) === id);
        if (!v || v.type.startsWith('cart_') || v.type === 'motorcycle_red' || v.type === 'tuktuk_blue') return null;
        return detachFrom(vehicles, detachedV, id, 'vehicle');
      },
      attach(handle, position) {
        const v = detachedV.get(handle);
        if (!v) return false;
        let x = v.x, z = v.z;
        if (position !== undefined) {
          if (!position || typeof position !== 'object') throw new TypeError('[SANAA] invalid position');
          x = num(position.x, 'x'); z = num(position.z, 'z');
          if (position.yaw !== undefined) num(position.yaw, 'yaw');
        }
        const loop = v.loop;
        let bestS = v.s, bestD = Infinity;
        for (let i = 0; i < loop.pts.length; i++) {
          const a = loop.pts[i], b = loop.pts[(i + 1) % loop.pts.length];
          const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
          const t = l2 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1) : 0;
          const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
          if (d < bestD) {
            const end = i === loop.pts.length - 1 ? loop.totalLen : b.s;
            bestD = d; bestS = a.s + (end - a.s) * t;
          }
        }
        const steps = Math.ceil(loop.totalLen / 2);
        for (let k = 0; k <= steps; k++) {
          const offset = (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * 2;
          const s = ((bestS + offset) % loop.totalLen + loop.totalLen) % loop.totalLen;
          const pt = sampleLoopAt(loop, s);
          const clash = vehicles.some(o => Math.abs(o.y - pt.y) <= 2.2 &&
            Math.hypot(o.x - pt.x, o.z - pt.z) < v.halfLen + o.halfLen + 4.5);
          if (clash) continue;
          v.s = s; v.x = pt.x; v.y = pt.y; v.z = pt.z; v.yaw = pt.yaw; v.pitch = pt.pitch; v.vel = 0;
          reinsert(vehicles, initialVehicles, v);
          detachedV.delete(handle);
          return true;
        }
        return false;
      }
    });
    const pedestrians = Object.freeze({
      listNear: (x, z, r) => near(peds, pedSnap, x, z, r),
      count: () => peds.length,
      detach(id) { requirePlay(); return detachFrom(peds, detachedP, id, 'pedestrian'); },
      attach(handle) {
        const p = detachedP.get(handle);
        if (!p) return false;
        reinsert(peds, initialPeds, p);
        detachedP.delete(handle);
        return true;
      }
    });

    // ---- Opaque rendering assets ----
    const handles = new WeakMap();
    const personCache = new Map(), vehicleCache = new Map();
    const joints = ['torso', 'head', 'armLUpper', 'armLFore', 'armRUpper', 'armRFore', 'legLUpper', 'legLLower', 'legRUpper', 'legRLower'];
    let handleId = 0;
    function handle(kind, value, extra = {}) {
      const h = Object.freeze({ kind, id: ++handleId, ...extra });
      handles.set(h, value);
      return h;
    }
    function resolve(h, kind) {
      const v = handles.get(h);
      if (!v || h.kind !== kind) throw new TypeError('[SANAA] invalid or disposed ' + kind + ' handle');
      return v;
    }
    const assets = Object.freeze({
      listPersonArchetypes: () => Object.freeze(pedArchetypes.slice()),
      listVehicleTypes: () => Object.freeze(Object.keys(vehMeshes)),
      getPersonParts(archetype = 'hero_youth_thobe_shawl') {
        const i = pedArchetypes.indexOf(archetype);
        if (i < 0) throw new RangeError('[SANAA] unknown person archetype: ' + archetype);
        if (!personCache.has(i)) personCache.set(i, handle('person', pedParts[i], { archetype }));
        return personCache.get(i);
      },
      getVehicleSpec(type) {
        if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(vehMeshes, type)) throw new RangeError('[SANAA] unknown vehicle type: ' + type);
        if (!vehicleCache.has(type)) {
          const s = vehMeshes[type];
          vehicleCache.set(type, handle('vehicle', s, {
            type, halfLen: s.halfLen, halfW: s.halfW, maxVel: s.maxVel, wheelR: s.wheelR,
            wheels: copy(s.wheels.map(w => ({ x: w.x, y: w.y, z: w.z, steer: !!w.steer })))
          }));
        }
        return vehicleCache.get(type);
      }
    });

    function requirePhase(p) {
      if (phase !== p) throw new Error('[SANAA] this render operation is only allowed during the ' + p + ' hook');
    }
    let currentShadow = null;
    function preserveBindings(fn) {
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      const arr = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
      try { return fn(); }
      finally {
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, arr);
      }
    }
    function partsOf(h) {
      const v = handles.get(h);
      if (!v) throw new TypeError('[SANAA] invalid or disposed render handle');
      if (h.kind === 'mesh') return [v];
      if (h.kind === 'person') return joints.map(j => v[j]);
      if (h.kind === 'vehicle') return [v.parts[1].mesh];
      throw new TypeError('[SANAA] unsupported render handle');
    }
    const render = Object.freeze({
      buildMesh(fn) {
        if (typeof fn !== 'function') throw new TypeError('[SANAA] buildMesh expects a callback');
        const mb = new MeshBuilder();
        const facade = {};
        for (const k of ['addBox', 'addTri', 'addQuad', 'addCylinder', 'addSphere', 'addDome']) {
          facade[k] = (...args) => { mb[k](...args); };
        }
        fn(Object.freeze(facade));
        if (!mb.idx.length) throw new Error('[SANAA] cannot upload an empty mesh');
        const mesh = preserveBindings(() => mb.upload(gl));
        return handle('mesh', mesh, { triangles: mesh.tris });
      },
      disposeMesh(h) {
        const m = resolve(h, 'mesh');
        for (const k of ['posBuf', 'normBuf', 'uvBuf', 'colBuf', 'idxBuf']) if (m[k]) gl.deleteBuffer(m[k]);
        if (m.vao) gl.deleteVertexArray(m.vao);
        handles.delete(h);
      },
      drawMesh(h, mat) {
        requirePhase('draw');
        drawMesh(resolve(h, 'mesh'), matrix(mat), 0, texCityDiff, texCityEmis, 0, 0.08, 0, 0.2);
      },
      drawPerson(h, jointMats) {
        requirePhase('draw');
        const p = resolve(h, 'person');
        if (!jointMats) throw new TypeError('[SANAA] joint matrices required');
        const list = joints.map(j => matrix(jointMats[j]));
        joints.forEach((j, i) => drawMesh(p[j], list[i], 0, texCityDiff, texCityEmis, 0, j === 'head' ? 0.12 : 0.08, 0, j === 'head' ? 0.36 : 0.28));
      },
      drawVehicle(h, mat, wMats, legMats, braking = false) {
        requirePhase('draw');
        const s = resolve(h, 'vehicle');
        const m = matrix(mat);
        const wheels = wMats ? Array.from(wMats, matrix) : s.wheels.map(w => Mat4.mulLocalSpinX(m, w.x, w.y, w.z, 0, 0));
        if (wheels.length !== s.wheels.length) throw new RangeError('[SANAA] wheel matrix count mismatch');
        const legs = legMats ? Array.from(legMats, matrix) : (s.animalLegs || []).map(l => Mat4.mulLocalJointXYZ(m, l.lx, l.ly, l.lz, 0, 0, 0));
        if (s.animalLegs && legs.length !== s.animalLegs.length) throw new RangeError('[SANAA] leg matrix count mismatch');
        for (const p of s.parts) drawMesh(p.mesh, m, 0, texCityDiff, texCityEmis, 0, p.spec, p.fresnel, p.wrap || 0);
        if (braking && s.brakeMesh) drawMesh(s.brakeMesh, m, 0, texCityDiff, texCityEmis, 0, 0.25, 0, 0);
        s.wheels.forEach((w, i) => {
          drawMesh(w.mesh.rubber, wheels[i], 0, texCityDiff, texCityEmis, 0, w.mesh.isWood ? 0.14 : 0.10, 0, 0);
          drawMesh(w.mesh.metal, wheels[i], 0, texCityDiff, texCityEmis, 0, w.mesh.isWood ? 0.24 : 0.92, w.mesh.isWood ? 0 : 0.65, 0);
        });
        if (s.animalLegs) s.animalLegs.forEach((l, i) => drawMesh(l.mesh, legs[i], 0, texCityDiff, texCityEmis, 0, 0.08, 0, 0.2));
      },
      castShadow(h, mat) {
        requirePhase('shadow');
        const m = matrix(mat);
        if (h && h.kind === 'person') throw new TypeError('[SANAA] use castShadow with a custom mesh or vehicle; for people use ctx.castShadowPerson');
        for (const p of partsOf(h)) currentShadow(p, m);
      },
      castShadowPerson(h, jointMats) {
        requirePhase('shadow');
        const p = resolve(h, 'person');
        const list = joints.map(j => matrix(jointMats[j]));
        joints.forEach((j, i) => currentShadow(p[j], list[i]));
      }
    });

    // Restore engine GL bindings if a registered render hook ran.
    function runRenderHooks(name, makeCtx, restore) {
      const before = {
        vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
        program: gl.getParameter(gl.CURRENT_PROGRAM)
      };
      phase = name;
      try {
        restore();
        const ctx = makeCtx();
        for (const e of hooks[name].slice()) call(e, name, [ctx]);
      } finally {
        phase = null;
        currentShadow = null;
        gl.useProgram(before.program);
        gl.bindVertexArray(before.vao);
      }
    }

    // ---- Optional performance monitoring; no instrumentation until enabled ----
    let perfState = null;
    const perf = Object.freeze({
      enable() {
        if (perfState) return true;
        const ps = {
          intervals: [], drawCalls: 0, drawElements: 0, drawArrays: 0, triangles: 0,
          currentDrawElements: 0, currentDrawArrays: 0, currentTriangles: 0,
          shadowDrawCalls: 0, mainDrawCalls: 0, curShadow: 0,
          last: null, frames: 0, restore: []
        };
        function install(name, wrapper) {
          if (typeof gl[name] !== 'function') return;
          const own = Object.prototype.hasOwnProperty.call(gl, name);
          const original = gl[name];
          const wrapped = wrapper(original);
          gl[name] = wrapped;
          ps.restore.push(() => {
            if (gl[name] === wrapped) {
              if (own) gl[name] = original; else delete gl[name];
            }
          });
        }
        function tri(mode, count) { return mode === gl.TRIANGLES ? count / 3 : 0; }
        install('drawElements', orig => function (mode, count, type, offset) {
          ps.currentDrawElements++; ps.currentTriangles += tri(mode, count);
          return orig.call(this, mode, count, type, offset);
        });
        install('drawArrays', orig => function (mode, first, count) {
          ps.currentDrawArrays++; ps.currentTriangles += tri(mode, count);
          return orig.call(this, mode, first, count);
        });
        install('drawElementsInstanced', orig => function (mode, count, type, offset, instances) {
          ps.currentDrawElements++; ps.currentTriangles += tri(mode, count) * instances;
          return orig.call(this, mode, count, type, offset, instances);
        });
        install('drawArraysInstanced', orig => function (mode, first, count, instances) {
          ps.currentDrawArrays++; ps.currentTriangles += tri(mode, count) * instances;
          return orig.call(this, mode, first, count, instances);
        });
        perfState = ps;
        return true;
      },
      disable() {
        if (perfState) {
          for (const restore of perfState.restore) restore();
          perfState = null;
        }
        return false;
      },
      reset() {
        if (!perfState) return;
        perfState.intervals.length = 0;
        perfState.last = null;
        perfState.frames = 0;
      },
      get() {
        const ps = perfState;
        const mem = performance.memory;
        const memory = mem ? { usedJSHeapSize: mem.usedJSHeapSize, totalJSHeapSize: mem.totalJSHeapSize } : null;
        if (!ps) return copy({ enabled: false, memory });
        const a = ps.intervals.slice().sort((x, y) => x - y);
        const sum = a.reduce((x, y) => x + y, 0);
        const q = f => a.length ? a[Math.min(a.length - 1, Math.max(0, Math.ceil(f * a.length) - 1))] : null;
        return copy({
          enabled: true, frames: ps.frames, samples: a.length,
          fps: sum > 0 ? 1000 * a.length / sum : null,
          frameTimeMs: { mean: a.length ? sum / a.length : null, p50: q(.5), p95: q(.95), p99: q(.99) },
          drawCalls: ps.drawCalls, drawElements: ps.drawElements, drawArrays: ps.drawArrays,
          triangles: ps.triangles, shadowDrawCalls: ps.shadowDrawCalls, mainDrawCalls: ps.mainDrawCalls,
          canvas: { width: canvas.width, height: canvas.height },
          memory: memory || { available: false }
        });
      }
    });

    const capabilities = new Set(['world.read', 'camera.read', 'camera.control', 'hooks', 'events',
      'collision', 'perf', 'traffic.read', 'traffic.detach', 'peds.read', 'peds.detach', 'render', 'assets', 'math', 'ui']);
    const math = Object.freeze({
      Mat4: Object.freeze({
        identity: (...a) => Mat4.identity(...a),
        mul: (...a) => Mat4.mul(...a),
        trs: (...a) => Mat4.trs(...a),
        trsPitchRoll: (...a) => Mat4.trsPitchRoll(...a),
        mulLocalJointXYZ: (...a) => Mat4.mulLocalJointXYZ(...a),
        mulLocalSpinX: (...a) => Mat4.mulLocalSpinX(...a)
      })
    });
    const ui = Object.freeze({
      setPins: onOff => setPins(!!onOff),
      setTrafficVisible(onOff) { state.showTraffic = !!onOff; }
    });
    const api = Object.freeze({
      version: '1.0.0',
      apiLevel: 1,
      has: cap => capabilities.has(cap),
      getCapabilities: () => Object.freeze(Array.from(capabilities)),
      on, off, emit,
      onUpdate: (fn, options) => addHook('update', fn, options),
      onDraw: (fn, options) => addHook('draw', fn, options),
      onShadow: (fn, options) => addHook('shadow', fn, options),
      events: Object.freeze({ on: addEvent, off: (name, fn) => removeSubs(events.get(name), fn), emit }),
      world, collision, camera, traffic, peds: pedestrians, render, assets, math, ui, perf
    });

    const internal = Object.freeze({
      update(dt, now) {
        frame++;
        if (perfState) {
          perfState.currentDrawElements = 0;
          perfState.currentDrawArrays = 0;
          perfState.currentTriangles = 0;
          perfState.curShadow = 0;
        }
        if (!hooks.update.length) return;
        for (const e of hooks.update.slice()) call(e, 'update', [dt, now]);
      },
      shadow(drawSh, lightVP, now, dt) {
        const track = perfState;
        if (hooks.shadow.length) {
          currentShadow = drawSh;
          runRenderHooks('shadow', () => Object.freeze({
            lightVP: copy(lightVP), now, dt, frame,
            castShadow: render.castShadow, castShadowPerson: render.castShadowPerson
          }), () => gl.useProgram(shadowProg));
        }
        if (track) track.curShadow = track.currentDrawElements + track.currentDrawArrays;
      },
      draw(vp, camPos, now, dt, vehicleTransforms, showTraffic) {
        if (hooks.draw.length) {
          runRenderHooks('draw', () => Object.freeze({
            vp: copy(vp), camPos: copy(camPos), now, dt, frame, render,
            vehicles: copy(Array.isArray(vehicleTransforms) ? vehicleTransforms : []),
            showTraffic: showTraffic !== false
          }), () => gl.useProgram(mainProg));
        }
        if (perfState) {
          const ps = perfState, t = performance.now();
          if (ps.last !== null) {
            ps.intervals.push(t - ps.last);
            if (ps.intervals.length > 120) ps.intervals.shift();
          }
          ps.last = t;
          ps.frames++;
          ps.drawElements = ps.currentDrawElements;
          ps.drawArrays = ps.currentDrawArrays;
          ps.drawCalls = ps.drawElements + ps.drawArrays;
          ps.triangles = ps.currentTriangles;
          ps.shadowDrawCalls = ps.curShadow;
          ps.mainDrawCalls = ps.drawCalls - ps.curShadow;
        }
        if (events.has('frame')) publish('frame', Object.freeze({ dt, now, frame }));
      }
    });

    Object.defineProperty(window, 'SANAA', { value: api, writable: false, configurable: false, enumerable: true });
    installed = true;
    delete window.SanaaBridgeFactory;
    setTimeout(() => {
      ready = true;
      const payload = Object.freeze({ version: api.version });
      // Notify existing subscribers before marking ready is unnecessary:
      // subscribers added later are notified directly by addEvent.
      publish('ready', payload);
      window.dispatchEvent(new CustomEvent('sanaa:ready', { detail: payload }));
    }, 0);
    return internal;
  }

  window.SanaaBridgeFactory = factory;
})();
