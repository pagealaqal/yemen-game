/*
 * SANAA-003 — OpenCode player-character model builder (Three.js).
 *
 * Builds the whole character as ONE SkinnedMesh with ONE shared
 * MeshStandardMaterial using vertex colours (one draw call for the player).
 * Geometry, rig and palette come from sanaa-model-spec.js; all poses come from
 * sanaa-model-animation.js (pure functions, no root motion).
 *
 * The module imports the repository's own three.module.js by relative path, so
 * it loads unchanged in the browser (preview.html) and in Node (tests).
 */

import * as THREE from '../../three.module.js';
import { BONES, PARTS, TARGET } from './sanaa-model-spec.js';
import { CLIPS, poseAt } from './sanaa-model-animation.js';

function makeGeometry(g) {
  switch (g.type) {
    case 'box':
      return new THREE.BoxGeometry(g.width, g.height, g.depth);
    case 'sphere':
      return new THREE.SphereGeometry(
        g.radius,
        g.widthSegments ?? 16,
        g.heightSegments ?? 12,
        g.phiStart ?? 0,
        g.phiLength ?? Math.PI * 2,
        g.thetaStart ?? 0,
        g.thetaLength ?? Math.PI
      );
    case 'cylinder':
      return new THREE.CylinderGeometry(
        g.radiusTop,
        g.radiusBottom,
        g.height,
        g.radialSegments ?? 16,
        1,
        g.openEnded === true
      );
    case 'capsule':
      return new THREE.CapsuleGeometry(g.radius, g.length, g.capSegments ?? 4, g.radialSegments ?? 12);
    case 'torus':
      return new THREE.TorusGeometry(g.radius, g.tube, g.radialSegments ?? 10, g.tubularSegments ?? 24);
    case 'lathe':
      return new THREE.LatheGeometry(
        g.points.map(([r, y]) => new THREE.Vector2(r, y)),
        g.segments ?? 24
      );
    case 'tube': {
      const curve = new THREE.CatmullRomCurve3(g.points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
      return new THREE.TubeGeometry(curve, g.tubularSegments ?? 16, g.radius, g.radialSegments ?? 8, false);
    }
    default:
      throw new Error(`unknown geometry type: ${g.type}`);
  }
}

function mergePartsIntoGeometry() {
  const boneIndex = new Map(BONES.map((b, i) => [b.name, i]));
  const positions = [];
  const normals = [];
  const colors = [];
  const skinIndices = [];
  const skinWeights = [];

  for (const part of PARTS) {
    const bi = boneIndex.get(part.bone);
    if (bi === undefined) throw new Error(`part ${part.name} bound to unknown bone ${part.bone}`);

    const raw = makeGeometry(part.geometry);
    const geometry = raw.index ? raw.toNonIndexed() : raw;

    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(...part.position),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...part.rotation)),
      new THREE.Vector3(...part.scale)
    );
    geometry.applyMatrix4(matrix);

    const pos = geometry.getAttribute('position');
    const nor = geometry.getAttribute('normal');
    const color = new THREE.Color(part.color);
    for (let i = 0; i < pos.count; i += 1) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      colors.push(color.r, color.g, color.b);
      skinIndices.push(bi, 0, 0, 0);
      skinWeights.push(1, 0, 0, 0);
    }
    geometry.dispose();
    raw.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  merged.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  merged.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function buildSkeleton() {
  const bones = {};
  const list = [];
  for (const def of BONES) {
    const bone = new THREE.Bone();
    bone.name = def.name;
    bone.position.set(def.position[0], def.position[1], def.position[2]);
    if (def.parent) bones[def.parent].add(bone);
    bones[def.name] = bone;
    list.push(bone);
  }
  return { bones, list, root: list[0] };
}

/**
 * Build the SANAA-003 player character model.
 * Returns { group, mesh, skeleton, bones, stats, setAnimation, update, poseAt }.
 */
export function createSanaaCharacterModel() {
  const geometry = mergePartsIntoGeometry();
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.05
  });
  material.name = 'sanaa-openCode-vertex-colour';

  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = 'sanaa-003-player-opencode';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  const { bones, list, root } = buildSkeleton();
  mesh.add(root);
  mesh.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(list);
  mesh.bind(skeleton);

  const group = new THREE.Group();
  group.name = 'SANAA-003 player model (OpenCode)';
  group.add(mesh);
  group.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(mesh);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const hipBindY = BONES.find((b) => b.name === 'hips').position[1];

  let animation = 'idle';
  let time = 0;

  function applyPose(pose) {
    for (const name of Object.keys(pose)) {
      const bone = bones[name];
      if (!bone) continue;
      const p = pose[name];
      bone.rotation.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0);
      if (name === 'hips') bone.position.y = hipBindY + (p.dy ?? 0);
    }
  }

  function setAnimation(name) {
    if (!Object.prototype.hasOwnProperty.call(CLIPS, name)) return false;
    animation = name;
    time = 0;
    applyPose(poseAt(animation, time));
    return true;
  }

  function update(dt) {
    const step = typeof dt === 'number' && Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    time += step;
    const clip = CLIPS[animation];
    if (!clip.loop && time > clip.duration) time = clip.duration;
    applyPose(poseAt(animation, time));
    return time;
  }

  function getAnimation() {
    return { animation, time };
  }

  const stats = Object.freeze({
    heightUnits: Number(size.y.toFixed(4)),
    widthUnits: Number(size.x.toFixed(4)),
    depthUnits: Number(size.z.toFixed(4)),
    bottomY: Number(box.min.y.toFixed(4)),
    topY: Number(box.max.y.toFixed(4)),
    centerX: Number(center.x.toFixed(4)),
    centerZ: Number(center.z.toFixed(4)),
    partCount: PARTS.length,
    boneCount: BONES.length,
    meshCount: 1,
    drawCalls: 1,
    vertexCount: geometry.getAttribute('position').count,
    triangleCount: geometry.getAttribute('position').count / 3,
    materialCount: 1,
    targetHeightUnits: TARGET.heightUnits
  });

  applyPose(poseAt(animation, 0));

  return {
    group,
    mesh,
    skeleton,
    bones,
    stats,
    setAnimation,
    update,
    getAnimation,
    poseAt,
    geometry,
    material
  };
}
