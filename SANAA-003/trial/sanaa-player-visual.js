'use strict';

/*
 * SANAA-003 trial — player visual adapter between the player controller and
 * the approved rigged GLB.
 *
 * Responsibilities (and only these):
 *   - wrapper transforms: scale 896/511, lift +0.875, inner yaw +90° so the
 *     asset's +X front faces -Z at facingYaw = 0 (INTEGRATION-PLAN §3.2);
 *   - wrapper position and yaw come from the controller step result only
 *     (this module never integrates movement or root motion);
 *   - AnimationMixer with the four approved clips (idle/walk/run/jump),
 *     smooth cross-fades driven by stepResult.animation, jump is LoopOnce
 *     (+ clampWhenFinished) and returns to the controller state once its
 *     single play-through has finished;
 *   - explicit failure when a required clip is missing (no silent idle);
 *   - root-motion guard: any .position track on a scene-level node (scene,
 *     mesh node, root bone) is stripped from the clips at load time;
 *   - measurement helpers for the automated test (bind/rest bounds, skinned
 *     bounds, foot contact).
 *
 * The GLB itself (geometry, skin, textures, materials) is never modified or
 * rebuilt here: the loaded gltf.scene is added as-is under the inner group.
 */

export function isRootMotionTrackName(trackName, sceneLevelNames) {
  if (!trackName || typeof trackName !== 'string') return false;
  const dot = trackName.lastIndexOf('.');
  if (dot <= 0) return false;
  const nodeName = trackName.slice(0, dot);
  const property = trackName.slice(dot + 1);
  if (property !== 'position') return false;
  return sceneLevelNames.has(nodeName);
}

export function createPlayerVisual({ THREE, gltf, config, descriptor }) {
  if (!THREE) throw new Error('createPlayerVisual: THREE is required');
  if (!gltf || !gltf.scene) throw new Error('createPlayerVisual: gltf.scene is required');
  const cfg = config || {};
  const scale =
    typeof cfg.scale === 'number' && Number.isFinite(cfg.scale) ? cfg.scale : 896 / 511;
  const yOffset =
    typeof cfg.yOffset === 'number' && Number.isFinite(cfg.yOffset) ? cfg.yOffset : 0.875;
  const yawOffset =
    typeof cfg.yawOffset === 'number' && Number.isFinite(cfg.yawOffset)
      ? cfg.yawOffset
      : Math.PI / 2;
  const requiredClips = Array.isArray(cfg.clipNames)
    ? cfg.clipNames.slice()
    : ['idle', 'walk', 'run', 'jump'];
  // (cfg.clipAliases maps a state name to the GLB's own clip name, see below)
  const blurbs = cfg.blendSeconds || {};
  const blendFor = (name) => {
    const d = descriptor && descriptor.animations && descriptor.animations[name];
    if (d && typeof d.blendSeconds === 'number') return d.blendSeconds;
    return typeof blurbs[name] === 'number' ? blurbs[name] : 0.15;
  };

  // ---- wrapper hierarchy ------------------------------------------------
  // wrapper: moved/yawed by the controller step result (root of the visual)
  //   inner: fixed asset correction (scale + lift + yaw +90°)
  const wrapper = new THREE.Group();
  wrapper.name = 'player-wrapper';
  const inner = new THREE.Group();
  inner.name = 'player-inner';
  inner.scale.setScalar(scale);
  inner.position.set(0, yOffset, 0);
  inner.rotation.y = yawOffset;
  wrapper.add(inner);
  inner.add(gltf.scene);
  wrapper.updateMatrixWorld(true);

  // ---- mesh/material stats (read-only) -----------------------------------
  const meshes = [];
  const skinnedMeshes = [];
  const materials = new Set();
  let triangles = 0;
  let vertices = 0;
  gltf.scene.traverse((object) => {
    if (object.isMesh) {
      meshes.push(object);
      if (object.isSkinnedMesh) skinnedMeshes.push(object);
      const geometry = object.geometry;
      const position = geometry.getAttribute('position');
      if (position) vertices += position.count;
      triangles += geometry.index ? geometry.index.count / 3 : position ? position.count / 3 : 0;
      const mats = Array.isArray(object.material) ? object.material : [object.material];
      for (const mat of mats) if (mat) materials.add(mat.uuid);
    }
  });

  // ---- clips + root-motion guard ------------------------------------------
  const sceneLevelNames = new Set();
  if (gltf.scene.name) sceneLevelNames.add(gltf.scene.name);
  for (const child of gltf.scene.children) {
    if (child && child.name) sceneLevelNames.add(child.name);
  }
  const strippedTracks = [];
  const cleanClips = [];
  const sourceClips = Array.isArray(gltf.animations) ? gltf.animations : [];
  for (const source of sourceClips) {
    const kept = [];
    for (const track of source.tracks) {
      if (isRootMotionTrackName(track.name, sceneLevelNames)) {
        strippedTracks.push({ clip: source.name, track: track.name });
        continue;
      }
      kept.push(track);
    }
    cleanClips.push(
      new THREE.AnimationClip(source.name, source.duration, kept)
    );
  }

  const clipAliases =
    cfg.clipAliases && typeof cfg.clipAliases === 'object' ? cfg.clipAliases : {};
  const clipsByName = new Map();
  for (const clip of cleanClips) clipsByName.set(clip.name, clip);
  const resolveClip = (name) => {
    const direct = clipsByName.get(name);
    if (direct) return direct;
    const mapped = clipAliases[name];
    return typeof mapped === 'string' ? clipsByName.get(mapped) : undefined;
  };
  const missingClips = requiredClips.filter((name) => !resolveClip(name));
  if (missingClips.length > 0) {
    const error = new Error('missingClip: ' + missingClips.join(', '));
    error.code = 'missingClip';
    error.missingClips = missingClips;
    throw error;
  }

  // ---- mixer + actions -----------------------------------------------------
  const mixer = new THREE.AnimationMixer(gltf.scene);
  const actions = {};
  const clipDurations = {};
  for (const name of requiredClips) {
    const clip = resolveClip(name);
    clipDurations[name] = clip.duration;
    const action = mixer.clipAction(clip);
    if (name === (cfg.jumpClip || 'jump')) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    }
    action.enabled = true;
    actions[name] = action;
  }

  let current = null; // active clip name
  let desired = 'idle'; // last controller animation state seen
  let jumpPlaying = false;
  let jumpFinished = true;
  let prevGrounded = true;
  let invalidAnimation = null;
  const transitionLog = []; // { t, from, to } in mixer time for diagnostics/tests

  mixer.addEventListener('finished', (event) => {
    if (event.action === actions['jump']) {
      jumpFinished = true;
      jumpPlaying = false;
      if (desired !== 'jump' && current === 'jump') {
        fadeTo(desired, blendFor(desired), false);
      }
    }
  });

  function fadeTo(name, blend, restart) {
    const next = actions[name];
    if (!next) return;
    const prevName = current;
    if (prevName === name && !restart) return;
    const prev = prevName ? actions[prevName] : null;
    const useBlend = typeof blend === 'number' && blend > 0 && prev && prev !== next;
    if (useBlend) {
      next.reset();
      next.enabled = true;
      next.setEffectiveTimeScale(1);
      next.setEffectiveWeight(1);
      next.play();
      prev.crossFadeTo(next, blend, false);
    } else {
      if (prev && prev !== next) prev.stop();
      next.reset();
      next.enabled = true;
      next.setEffectiveTimeScale(1);
      next.setEffectiveWeight(1);
      next.play();
    }
    if (prevName !== name) {
      transitionLog.push({ t: mixer.time, from: prevName, to: name });
      if (transitionLog.length > 200) transitionLog.shift();
    }
    current = name;
    if (name === (cfg.jumpClip || 'jump')) {
      jumpPlaying = true;
      jumpFinished = false;
    }
  }

  // Initial pose: idle at full weight (no blend from nothing).
  fadeTo('idle', 0, true);
  desired = 'idle';

  /*
   * sync(stepResult, facingYaw, dt)
   *   stepResult: the controller's reused step result object (read now).
   *   facingYaw: controller facingYaw in radians (wrapper.rotation.y = -yaw).
   *   dt: seconds since previous sync; advances the AnimationMixer.
   */
  function sync(stepResult, facingYaw, dt) {
    if (!stepResult || typeof stepResult !== 'object') return;
    const pos = stepResult.position;
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z)) {
      wrapper.position.set(pos.x, pos.y, pos.z);
    }
    if (typeof facingYaw === 'number' && Number.isFinite(facingYaw)) {
      wrapper.rotation.y = -facingYaw;
    }
    const anim = stepResult.animation;
    if (requiredClips.indexOf(anim) === -1) {
      invalidAnimation = String(anim);
      // Fail explicitly, do not silently pretend idle.
      return;
    }
    invalidAnimation = null;
    desired = anim;
    const grounded = stepResult.grounded !== false;

    if (anim === 'jump') {
      const newJump =
        current !== 'jump' ||
        (prevGrounded === true && stepResult.grounded === false);
      if (newJump) {
        fadeTo('jump', blendFor('jump'), true);
      }
      // While airborne the jump clip plays once; if it already ended and the
      // controller still reports jump, clampWhenFinished holds the last frame.
    } else if (current === 'jump' && jumpPlaying && !jumpFinished) {
      // Landing before the single jump play-through ends: let the 0.8 s jump
      // clip finish its landing settle, then the 'finished' handler fades to
      // the controller's state. (INTEGRATION-PLAN §4: jump is LoopOnce +
      // clampWhenFinished and returns when the controller is grounded.)
    } else {
      fadeTo(anim, blendFor(anim), false);
    }
    prevGrounded = grounded;

    if (typeof dt === 'number' && Number.isFinite(dt) && dt > 0) {
      mixer.update(dt);
    }
  }

  // Diagnostic: snap the mixer to a specific clip/time (close-up stills only).
  function debugPose(clipName, time) {
    const action = actions[clipName];
    if (!action) throw new Error('unknown clip: ' + clipName);
    for (const name of requiredClips) {
      const a = actions[name];
      if (a === action) continue;
      a.stop();
      a.setEffectiveWeight(0);
    }
    action.reset();
    action.enabled = true;
    action.setEffectiveWeight(1);
    action.setEffectiveTimeScale(0);
    action.play();
    action.time = Math.max(0, Math.min(time, action.getClip().duration));
    current = clipName;
    desired = clipName;
    mixer.update(0);
  }

  function getStats() {
    const weights = {};
    for (const name of requiredClips) {
      const a = actions[name];
      // Contribution to the current pose: only running actions count.
      weights[name] = a && a.isRunning() ? a.getEffectiveWeight() : 0;
    }
    return {
      meshes: meshes.length,
      skinnedMeshes: skinnedMeshes.length,
      materials: materials.size,
      triangles,
      vertices,
      clips: sourceClips.map((c) => ({ name: c.name, duration: c.duration, tracks: c.tracks.length })),
      clipDurations,
      strippedTracks: strippedTracks.slice(),
      missingClips: missingClips.slice(),
      activeClip: current,
      weights,
      invalidAnimation,
      wrapperPosition: wrapper.position.toArray(),
      wrapperYaw: wrapper.rotation.y
    };
  }

  function getClipState() {
    const state = {};
    for (const name of requiredClips) {
      const a = actions[name];
      state[name] = {
        isRunning: Boolean(a && a.isRunning()),
        weight: a && a.isRunning() ? a.getEffectiveWeight() : 0,
        time: a ? a.time : 0,
        duration: clipDurations[name],
        loop: a ? a.loop : null
      };
    }
    return { activeClip: current, clips: state, mixerTime: mixer.time, transitions: transitionLog.slice() };
  }

  // Rest/bind pose bounds in world space, transformed by the wrapper.
  function measureBindBounds() {
    wrapper.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const mesh of meshes) {
      const position = mesh.geometry.getAttribute('position');
      if (!position) continue;
      for (let i = 0; i < position.count; i += 1) {
        v.fromBufferAttribute(position, i);
        v.applyMatrix4(mesh.matrixWorld);
        box.expandByPoint(v);
      }
    }
    return { min: box.min.toArray(), max: box.max.toArray() };
  }

  // Current skinned pose bounds in world space (after mixer update).
  function measureSkinnedBounds() {
    wrapper.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const mesh of skinnedMeshes) {
      if (mesh.skeleton) mesh.skeleton.update();
      const position = mesh.geometry.getAttribute('position');
      if (!position) continue;
      for (let i = 0; i < position.count; i += 1) {
        mesh.getVertexPosition(i, v); // skinned, mesh local
        v.applyMatrix4(mesh.matrixWorld);
        box.expandByPoint(v);
      }
    }
    return { min: box.min.toArray(), max: box.max.toArray() };
  }

  // Lowest skinned point relative to the wrapper origin (ground contact).
  function measureFootContact() {
    const bounds = measureSkinnedBounds();
    const rootY = wrapper.position.y;
    return {
      footMinY: bounds.min[1],
      rootY,
      gap: bounds.min[1] - rootY,
      min: bounds.min,
      max: bounds.max
    };
  }

  function dispose() {
    mixer.stopAllAction();
    if (wrapper.parent) wrapper.parent.remove(wrapper);
  }

  return {
    root: wrapper,
    inner,
    scene: gltf.scene,
    mixer,
    sync,
    debugPose,
    getStats,
    getClipState,
    measureBindBounds,
    measureSkinnedBounds,
    measureFootContact,
    dispose
  };
}
