'use strict';

/*
 * Trial-only NPC cast for the SANAA-003 trial scene.
 *
 * Loads the ten optimised NPC LOD0 files (npc-lod0-quantized delivery, LOD0
 * only per the combined-trial scope) through the local Three r160 GLTFLoader
 * and places them ahead of the player. The files are used exactly as
 * delivered (geometry, skins, textures, materials unchanged); the only
 * viewer-side step is the metallic protection shared with the player:
 * a metalness clamp and an environment light (see applyMaterialProtection).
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

export async function createNpcCast({ THREE, loader, entries, onProgress }) {
  const root = new THREE.Group();
  root.name = 'npcCast';
  const items = [];
  const materialUuids = new Set();
  let triangles = 0;
  let vertices = 0;
  let clampedTotal = 0;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const gltf = await loadOne(loader, entry.file);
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
    obj.name = entry.name || entry.file;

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
    items.push({
      name: obj.name,
      file: entry.file,
      object: obj,
      clip: clip ? clip.name : null,
      duration: clip ? clip.duration : 0,
      triangles: tris,
      vertices: verts,
      lifted: footLift
    });
    triangles += tris;
    vertices += verts;
    if (onProgress) onProgress(i + 1, entries.length);
  }

  return {
    root,
    items,
    update(dt) {
      if (!root.visible) return;
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        if (it.mixer) it.mixer.update(dt);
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
      return {
        count: items.length,
        visible: root.visible,
        triangles,
        vertices,
        materials: materialUuids.size,
        metalnessClamped: clampedTotal,
        files: items.map((it) => it.file)
      };
    }
  };
}
