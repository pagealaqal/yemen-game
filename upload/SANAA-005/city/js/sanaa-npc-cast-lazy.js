'use strict';

/*
 * Trial-only NPC cast — PERF COPY (Instinct, review only, not merged).
 * Changes vs the reviewed version, both viewer-side only:
 *   1. Lazy LOD loading: only the LOD each NPC draws at spawn is fetched; the
 *      other two load on first need, so the first frame does not wait for all
 *      30 files (48.2 MB) and their textures (165 MB decoded).
 *   2. One mixer per NPC stepped per frame (the visible LOD) instead of three.
 * GLB files, geometry, skins and materials are untouched.
 *
 * Branch copy (sanaa-003-trial-perf-opencode): Instinct's module
 * sha256 be9c9819d7a94f3b2fde9980da14c38254e19c430001d916cabc271db35cd64f plus
 * one integration patch, `syncPose()` called from `show()`: the incoming LOD
 * takes the outgoing LOD's clip phase and is posed at once, so the switch
 * does not jump to another part of the walk cycle. See REPORT-perf.md §2.
 */

export function applyMaterialProtection(THREE, root, intensity) {
  const envIntensity = typeof intensity === 'number' ? intensity : 0.6;
  let clamped = 0;
  let materials = 0;
  root.traverse((object) => {
    if (!object.isMesh) return;
    const mats = Array.isArray(object.material) ? object.material : [object.material];
    for (const mat of mats) {
      if (!mat || mat.metalness === undefined) continue;
      materials += 1;
      if (mat.metalness > 0.1) {
        mat.metalness = 0;
        clamped += 1;
      }
      mat.envMapIntensity = envIntensity;
      mat.needsUpdate = true;
    }
  });
  return { materials, clamped };
}

const LOD_COUNT = 3;

// [OpenCode integration patch #2] Bounded retry with backoff for a failed
// lazy LOD load. Without a cap, show()/update() kept requesting the failed
// level on every frame (and on every promise settle), so one broken file
// looped HTTP requests forever. Now: at most MAX_ATTEMPTS per level, with
// 1 s, 2 s, 4 s backoff between them; after the last failure the level is
// marked failed and the NPC simply stays on its current LOD (the failure is
// recorded in getStats().npcs.failures).
const RETRY_MAX_ATTEMPTS = 3;
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 4000;
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const retryBackoffMs = (attempts) => Math.min(RETRY_BASE_MS * Math.pow(2, Math.max(0, attempts - 1)), RETRY_MAX_MS);

function loadOne(loader, url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

export async function createNpcCast({ THREE, loader, entries, onProgress, lodDistances, cameraStart }) {
  const near = lodDistances && Number.isFinite(lodDistances.near) ? lodDistances.near : 8;
  const far = lodDistances && Number.isFinite(lodDistances.far) ? lodDistances.far : 25;
  const start = cameraStart && Number.isFinite(cameraStart.x) ? cameraStart : { x: 0, z: 0 };
  const root = new THREE.Group();
  root.name = 'npcCast';
  const items = [];
  const materialUuids = new Set();
  let clampedTotal = 0;
  let pending = 0;
  let completedLoads = 0;
  const failures = [];
  const totalLevels = entries.reduce((n, entry) => n + (entry.file ? 1 : LOD_COUNT), 0);

  const pickLevel = (distance) => (distance < near ? 0 : distance < far ? 1 : 2);
  const clampLevel = (it, level) => Math.max(0, Math.min(it.lods.length - 1, level));

  async function loadLevel(it, level) {
    const lod = it.lods[level];
    if (lod.loaded || lod.loading) return lod.ready;
    lod.loading = true;
    lod.attempts += 1;
    lod.ready = (async () => {
      try {
        const gltf = await loadOne(loader, lod.file);
        const obj = gltf.scene;
        let tris = 0;
        let verts = 0;
        obj.traverse((o) => {
          if (!o.isMesh) return;
          const geo = o.geometry;
          tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
          verts += geo.attributes.position.count;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) if (m) materialUuids.add(m.uuid);
        });
        clampedTotal += applyMaterialProtection(THREE, obj, 0.6).clamped;
        obj.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(obj);
        obj.position.set(it.x, (it.y || 0) + (Number.isFinite(box.min.y) ? -box.min.y : 0), it.z);
        obj.rotation.y = it.yaw || 0;
        obj.name = it.name + ' LOD' + level;
        obj.visible = false;
        const clipName = it.clip || 'walk';
        const clip = gltf.animations.find((a) => a.name === clipName) || gltf.animations[0];
        let mixer = null;
        let action = null;
        if (clip) {
          mixer = new THREE.AnimationMixer(obj);
          action = mixer.clipAction(clip);
          action.play();
          action.time = (it.phase || 0) * clip.duration;
          mixer.update(0);
        }
        root.add(obj);
        lod.object = obj;
        lod.mixer = mixer;
        lod.action = action;
        lod.clip = clip ? clip.name : null;
        lod.duration = clip ? clip.duration : 0;
        lod.triangles = tris;
        lod.vertices = verts;
        lod.footLift = Number.isFinite(box.min.y) ? -box.min.y : 0;
        lod.loaded = true;
      } catch (error) {
        failures.push({
          file: lod.file,
          attempt: lod.attempts,
          error: String((error && error.message) || error)
        });
        lod.nextRetryAt = nowMs() + retryBackoffMs(lod.attempts);
        if (lod.attempts >= RETRY_MAX_ATTEMPTS) lod.failed = true;
      } finally {
        lod.loading = false;
        pending -= 1;
        completedLoads += 1;
        if (onProgress) onProgress(completedLoads, totalLevels);
      }
      return lod;
    })();
    pending += 1;
    return lod.ready;
  }

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const dx = start.x - entry.x;
    const dz = start.z - entry.z;
    const levelCount = entry.file ? 1 : LOD_COUNT;
    const spawnLevel = entry.file ? 0 : pickLevel(Math.sqrt(dx * dx + dz * dz));
    const lods = [];
    for (let level = 0; level < levelCount; level += 1) {
      lods.push({
        level,
        file: entry.file || ('assets/npc/' + entry.stem + '-lod' + level + '.glb'),
        object: null,
        mixer: null,
        action: null,
        clip: null,
        duration: 0,
        triangles: 0,
        vertices: 0,
        footLift: 0,
        loaded: false,
        loading: false,
        attempts: 0,
        nextRetryAt: 0,
        failed: false,
        ready: null
      });
    }
    items.push({
      name: entry.name || entry.stem,
      stem: entry.stem,
      x: entry.x,
      y: Number.isFinite(entry.y) ? entry.y : 0,
      z: entry.z,
      yaw: entry.yaw || 0,
      clip: entry.clip || 'walk',
      phase: entry.phase || 0,
      lods,
      current: spawnLevel,
      distance: Math.sqrt(dx * dx + dz * dz)
    });
    await loadLevel(items[items.length - 1], spawnLevel);
    const spawnLod = items[items.length - 1].lods[spawnLevel];
    if (spawnLod.object) spawnLod.object.visible = true;
  }

  let lodOverride = null;

  // [OpenCode integration patch] keep the walk/run phase continuous when the
  // drawn LOD changes: the incoming level starts at the outgoing level's clip
  // phase (both LOD clips share the same duration) and is posed immediately,
  // so no frame is drawn mid-pose. Without this, a lazily loaded level starts
  // at its spawn phase and the character pops to another part of the cycle.
  function syncPose(it, level) {
    const cur = it.lods[it.current];
    const target = it.lods[level];
    if (!cur || !target || cur === target || !target.loaded) return;
    if (cur.action && target.action && cur.duration > 0 && target.duration > 0) {
      const phase = (cur.action.time / cur.duration) % 1;
      target.action.time = phase * target.duration;
      if (target.mixer) target.mixer.update(0);
    }
  }

  function show(it, level) {
    const target = it.lods[level];
    if (target.loaded) {
      syncPose(it, level);
      it.lods.forEach((l) => {
        if (l.object) l.object.visible = l.level === level;
      });
      it.current = level;
      return true;
    }
    if (target.failed) return false;
    if (!target.loading && nowMs() >= target.nextRetryAt) {
      loadLevel(it, level).then(() => show(it, level));
    }
    return false;
  }

  return {
    root,
    items,
    lodDistances: { near, far },
    setLodOverride(level) {
      lodOverride = level === 0 || level === 1 || level === 2 ? level : null;
      for (const it of items) show(it, clampLevel(it, lodOverride === null ? pickLevel(it.distance) : lodOverride));
      return lodOverride;
    },
    update(dt, camera) {
      if (!root.visible) return;
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        const cur = it.lods[it.current];
        if (cur.mixer) cur.mixer.update(dt);
        if (!camera) continue;
        const dx = camera.position.x - it.x;
        const dz = camera.position.z - it.z;
        it.distance = Math.sqrt(dx * dx + dz * dz);
        const want = clampLevel(it, lodOverride === null ? pickLevel(it.distance) : lodOverride);
        if (want !== it.current) show(it, want);
      }
    },
    setVisible(visible) {
      root.visible = Boolean(visible);
      return root.visible;
    },
    isVisible() {
      return root.visible;
    },
    getStats() {
      let visibleTriangles = 0;
      let trianglesAll = 0;
      let verticesAll = 0;
      let loadedLevels = 0;
      let failedLevels = 0;
      const perNpc = items.map((it) => {
        const lod = it.lods[it.current];
        visibleTriangles += lod.triangles;
        for (const l of it.lods) {
          if (l.failed) failedLevels += 1;
          if (!l.loaded) continue;
          loadedLevels += 1;
          trianglesAll += l.triangles;
          verticesAll += l.vertices;
        }
        return {
          name: it.name,
          distance: Number(it.distance.toFixed(2)),
          lod: it.current,
          triangles: lod.triangles,
          file: lod.file,
          attempts: lod.attempts,
          failed: !!lod.failed
        };
      });
      return {
        count: items.length,
        visible: root.visible,
        lodsPerNpc: items.reduce((max, it) => Math.max(max, it.lods.length), 0),
        lodDistances: { near, far },
        lodOverride,
        lazyLoad: items.some((it) => it.lods.length > 1),
        failedLevels,
        retryPolicy: {
          maxAttempts: RETRY_MAX_ATTEMPTS,
          baseMs: RETRY_BASE_MS,
          maxMs: RETRY_MAX_MS
        },
        loadedLevels,
        pendingLoads: pending,
        failures,
        trianglesAll,
        visibleTriangles,
        verticesAll,
        materials: materialUuids.size,
        metalnessClamped: clampedTotal,
        files: items.map((it) => it.lods[0].file),
        perNpc
      };
    }
  };
}
