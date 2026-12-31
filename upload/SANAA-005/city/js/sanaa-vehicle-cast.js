import * as THREE from 'three';

export const VEHICLE_MODEL_MAP = Object.freeze({
  sedan_modern: 1,
  sedan_classic: 2,
  taxi: 3,
  pickup_shas_red: 4,
  suv_landcruiser_tan: 5,
  truck_cargo_ornate: 6,
  motorcycle_red: 7,
  bus_dabab: 8,
  pickup_shas_white: 9,
  truck_mini_white: 10
});

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function modelForwardOffset(id, box) {
  const size = box.getSize(new THREE.Vector3());
  // The supplied GLBs are normalized. Models 06 and 07 run lengthwise on Z;
  // the remaining models run lengthwise on X. Their local +axis is treated as
  // forward; the parent is then aligned to the city's +Z-at-yaw-zero convention.
  const lengthAxis = size.x >= size.z ? 'x' : 'z';
  if ((id === 6 || id === 7) !== (lengthAxis === 'z')) {
    throw new Error(`vehicle_${String(id).padStart(2, '0')} expected long axis ${id === 6 || id === 7 ? 'Z' : 'X'}, got ${lengthAxis}`);
  }
  return lengthAxis === 'x' ? -Math.PI / 2 : 0;
}

export async function createVehicleCast({ loader, assetRoot = './assets/vehicles/', onProgress = () => {} }) {
  if (!loader || typeof loader.load !== 'function') throw new TypeError('GLTFLoader is required');
  const root = new THREE.Group();
  root.name = 'SANAA-005 imported vehicle traffic';
  root.visible = true;
  const models = new Map();
  const instancesByType = new Map();
  const allInstances = [];
  const fileNames = [];

  const loadOne = (id) => new Promise((resolve, reject) => {
    const name = `vehicle_${String(id).padStart(2, '0')}_animated.glb`;
    loader.load(`${assetRoot}${name}`, (gltf) => {
      try {
        const bounds = new THREE.Box3().setFromObject(gltf.scene);
        if (bounds.isEmpty()) throw new Error(`${name}: empty scene`);
        const size = bounds.getSize(new THREE.Vector3());
        const length = Math.max(size.x, size.z);
        if (!Number.isFinite(length) || length < 0.5) throw new Error(`${name}: invalid horizontal dimensions`);
        const model = {
          id, name, scene: gltf.scene, box: bounds, length,
          forwardOffset: modelForwardOffset(id, bounds),
          clips: Array.isArray(gltf.animations) ? gltf.animations.length : 0,
          clipNames: (gltf.animations || []).map((clip) => clip.name),
          instances: 0
        };
        models.set(id, model);
        fileNames.push(name);
        onProgress({ loaded: models.size, total: 10, name });
        resolve(model);
      } catch (error) { reject(error); }
    }, undefined, reject);
  });

  await Promise.all(Array.from({ length: 10 }, (_, i) => loadOne(i + 1)));

  function createInstance(type, id) {
    const model = models.get(id);
    const wrapper = new THREE.Group();
    wrapper.name = `SANAA vehicle ${type} / ${model.name}`;
    const visual = model.scene.clone(true);
    const targetLength = clamp((2 * (modelHalfLength[type] || 2.0)) * 0.92, 2.2, 9.2);
    const scale = targetLength / model.length;
    visual.scale.setScalar(scale);
    visual.position.y = -model.box.min.y * scale;
    visual.rotation.y = model.forwardOffset;
    wrapper.add(visual);
    wrapper.userData = { type, modelId: id, scale, clipCount: model.clips };
    root.add(wrapper);
    model.instances += 1;
    allInstances.push(wrapper);
    return wrapper;
  }

  // Used only to set a plausible visual length relative to the original traffic
  // templates. Exact model-specific city collision widths stay engine-owned.
  const modelHalfLength = Object.freeze({
    sedan_modern: 2.25, sedan_classic: 2.15, taxi: 2.15,
    pickup_shas_red: 2.45, suv_landcruiser_tan: 2.55,
    truck_cargo_ornate: 3.45, motorcycle_red: 1.35, bus_dabab: 2.8,
    pickup_shas_white: 2.7, truck_mini_white: 3.0
  });

  function update(transforms, visible = true) {
    const perType = new Map();
    if (visible && Array.isArray(transforms)) {
      for (const v of transforms) {
        const id = VEHICLE_MODEL_MAP[v.type];
        if (!id || !models.has(id)) continue;
        let index = perType.get(v.type) || 0;
        perType.set(v.type, index + 1);
        let group = instancesByType.get(v.type);
        if (!group) { group = []; instancesByType.set(v.type, group); }
        if (!group[index]) group[index] = createInstance(v.type, id);
        const object = group[index];
        object.visible = true;
        object.position.set(v.x, v.y, v.z);
        object.rotation.order = 'YXZ';
        object.rotation.set(v.pitch || 0, v.yaw || 0, v.roll || 0);
      }
    }
    for (const [type, group] of instancesByType) {
      const count = perType.get(type) || 0;
      for (let i = count; i < group.length; i += 1) group[i].visible = false;
    }
    if (!visible) for (const object of allInstances) object.visible = false;
    return perType;
  }

  return {
    root,
    update,
    getStats() {
      const instances = allInstances.filter((item) => item.visible);
      return {
        sourceModelsLoaded: models.size,
        sourceModelsTotal: 10,
        animatedFiles: models.size,
        embeddedClips: Array.from(models.values()).reduce((n, model) => n + model.clips, 0),
        clipNames: Array.from(models.values()).flatMap((model) => model.clipNames),
        clipPlayback: 'disabled: city traffic simulator owns world-space motion; source clips contain root translation only, wheels fixed',
        activeInstances: instances.length,
        totalInstances: allInstances.length,
        activeTypes: Array.from(new Set(instances.map((item) => item.userData.type))).sort(),
        loadedFiles: fileNames.slice().sort()
      };
    }
  };
}
