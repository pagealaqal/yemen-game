'use strict';

/*
 * Trial-only NPC cast for the SANAA-003 trial scene (NPC pass 3 files).
 *
 * Each NPC is loaded as three LOD levels (assets/npc/<stem>-lod{0,1,2}.glb)
 * and exactly one of them is drawn, chosen by the horizontal distance from
 * the camera:
 *   distance <  near (8 m)  -> LOD0
 *   distance <  far (25 m)  -> LOD1
 *   otherwise               -> LOD2
 * The files are used exactly as delivered (geometry, skins, textures,
 * materials unchanged); the only viewer-side step is the metallic protection
 * shared with the player (metalness clamp + environment light).
 * All three levels advance the same `walk` clip from the same phase so the
 * distance switch keeps the animation pose continuous (LOD clips have
 * identical durations: walk 1.0 s, run 0.625 s).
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

function loadOne(loader, url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

const LOD_COUNT = 3;

export async function createNpcCast({ THREE, loader, entries, onProgress, lodDistances }) {
  const near = lodDistances && Number.isFinite(lodDistances.near) ? lodDistances.near : 8;
  const far = lodDistances && Number.isFinite(lodDistances.far) ? lodDistances.far : 25;
  const root = new THREE.Group();
  root.name = 'npcCast';
  const items = [];
  const materialUuids = new Set();
  let trianglesAll = 0;
  let verticesAll = 0;
  let clampedTotal = 0;
  let done = 0;
  const totalLoads = entries.length * LOD_COUNT;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const lods = [];
    for (let level = 0; level < LOD_COUNT; level += 1) {
      const file = 'assets/npc/' + entry.stem + '-lod' + level + '.glb';
      const gltf = await loadOne(loader, file);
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
      const prot = applyMaterialProtection(THREE, obj, 0.6);
      clampedTotal += prot.clamped;

      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      const footLift = Number.isFinite(box.min.y) ? -box.min.y : 0;
      obj.position.set(entry.x, footLift, entry.z);
      obj.rotation.y = entry.yaw || 0;
      obj.name = (entry.name || entry.stem) + ' LOD' + level;
      obj.visible = level === 0;

      const clipName = entry.clip || 'walk';
      const clip = gltf.animations.find((a) => a.name === clipName) || gltf.animations[0];
      let mixer = null;
      let action = null;
      if (clip) {
        mixer = new THREE.AnimationMixer(obj);
        action = mixer.clipAction(clip);
        action.play();
        action.time = (entry.phase || 0) * clip.duration;
        mixer.update(0);
      }

      root.add(obj);
      lods.push({
        level,
        file,
        object: obj,
        clip: clip ? clip.name : null,
        duration: clip ? clip.duration : 0,
        triangles: tris,
        vertices: verts,
        footLift,
        mixer,
        action
      });
      trianglesAll += tris;
      verticesAll += verts;

      done += 1;
      if (onProgress) onProgress(done, totalLoads, entry.stem, level);
    }
    items.push({
      name: entry.name || entry.stem,
      stem: entry.stem,
      x: entry.x,
      z: entry.z,
      lods,
      current: 0,
      distance: 0
    });
  }

  function pickLevel(distance) {
    if (distance < near) return 0;
    if (distance < far) return 1;
    return 2;
  }

  let lodOverride = null;

  return {
    root,
    items,
    lodDistances: { near, far },
    setLodOverride(level) {
      if (level === null || level === undefined) lodOverride = null;
      else if (level === 0 || level === 1 || level === 2) lodOverride = level;
      else lodOverride = null;
      for (const it of items) {
        const want = lodOverride === null ? it.current : lodOverride;
        it.lods.forEach((l, i) => {
          l.object.visible = i === want;
        });
        it.current = want;
      }
      return lodOverride;
    },
    update(dt, camera) {
      if (!root.visible) return;
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        for (let l = 0; l < it.lods.length; l += 1) {
          const mixer = it.lods[l].mixer;
          if (mixer) mixer.update(dt);
        }
        if (camera) {
          const dx = camera.position.x - it.x;
          const dz = camera.position.z - it.z;
          it.distance = Math.sqrt(dx * dx + dz * dz);
          const want = lodOverride === null ? pickLevel(it.distance) : lodOverride;
          if (want !== it.current) {
            it.lods.forEach((l, k) => {
              l.object.visible = k === want;
            });
            it.current = want;
          }
        }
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
      const perNpc = items.map((it) => {
        const lod = it.lods[it.current];
        visibleTriangles += lod.triangles;
        return {
          name: it.name,
          distance: Number(it.distance.toFixed(2)),
          lod: it.current,
          triangles: lod.triangles,
          file: lod.file
        };
      });
      return {
        count: items.length,
        visible: root.visible,
        lodsPerNpc: LOD_COUNT,
        lodDistances: { near, far },
        lodOverride: lodOverride,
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
