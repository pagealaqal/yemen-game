'use strict';

/*
 * SANAA-003 trial — asset constants for the approved rigged player GLB.
 *
 * The approved GLB is NEVER modified by this trial. A separately named
 * delivery copy uses WebP/quantized compression; the source path/hash below
 * remain pinned for audit. Only these wrapper transforms are applied so the asset matches the controller convention
 * (see SANAA-003/integration-plan-opencode/INTEGRATION-PLAN.md §3.2):
 *   scale  = 1.75 / 0.998046875 = 896 / 511
 *   yOffset = 0.4990234375 * scale = 0.875   (feet on y = 0)
 *   yawOffset = +90° around Y               (+X front -> -Z front)
 */

export const ASSET_CONFIG = Object.freeze({
  // v8: 26 clips with the owner's exact names (Idle, Walk, Run, Sprint, Jump,
  // Fall, Land, Crouch, Climb, Turn, Jump Start, Jump Loop, Jump Land,
  // Hard Landing, Running Jump, Long Jump, Vault Low, Vault High, Climb Up,
  // Climb Down, Mantle, Drop Down, Roll Landing, Get Up, Ladder Climbing,
  // Obstacle Traversal). ALL 26 clips are authored procedurally for this
  // character (authored8.py / clips.py): Idle 2.0 s, Walk 1.0 s, Run 0.7 s,
  // Jump 0.8 s with Jump Start/Loop/Land on the Jump apex pose, Roll Landing
  // 0.95 s (360 deg roll) + Get Up. No clip and no byte is taken from the
  // base-character retargeted pack. Geometry, skins, materials and images are
  // byte-identical to v2/v6; only the animation data differs.
  glbPath: 'assets/compressed/player-webp2048.glb',
  glbSha256:
    '8759156db89a71f9d6dd31b831422b3acd1dc03f290dd61627b06deaa62e5f9e',
  glbBytes: 1985008,
  approvedGlbPath: 'assets/sanaa-003-player-rigged-v8.glb',
  approvedGlbSha256: '980e7ee0cc3011fee65c6c32849ec5f31f6133425d56489f067236bb07e6f7a1',
  approvedGlbBytes: 9965840,
  sourceHeightUnits: 0.998046875,
  targetHeightUnits: 1.75,
  scale: 896 / 511,
  yOffset: 0.875,
  yawOffset: Math.PI / 2,
  clipNames: Object.freeze(['idle', 'walk', 'run', 'jump']),
  // Trial-only name map: the controller/descriptor states are lowercase
  // (idle/walk/run/jump) while the v8 GLB carries the owner's capitalised
  // clip names. dev/js is untouched; the visual layer resolves these aliases.
  clipAliases: Object.freeze({ idle: 'Idle', walk: 'Walk', run: 'Run', jump: 'Jump' }),
  // Durations measured from the v8 GLB's animation samplers.
  clipDurations: Object.freeze({
    idle: 2.0,
    walk: 1.0,
    run: 0.7,
    jump: 0.8
  }),
  // Blend times from SanaaCharacter.CHARACTER_DESCRIPTOR.animations[*].blendSeconds.
  blendSeconds: Object.freeze({
    idle: 0.2,
    walk: 0.15,
    run: 0.12,
    jump: 0.08
  }),
  jumpClip: 'jump',
  // Controller capsule (contract value, unchanged by this trial).
  capsuleRadius: 0.35,
  capsuleHeight: 1.75,
  // Defaults for the trial scene; all optional overrides exist in the page URL.
  followDistance: 3.3,
  followHeight: 2.0,
  followTargetHeight: 1.05,

  // Trial-only NPC cast: the ten NPC characters (30 approved originals remain
  // under assets/npc; their compressed counterparts live in this separate dir).
  npcAssetDir: 'assets/compressed/npc',
  // Distance switching uses the horizontal distance camera -> NPC:
  //   < npcLodDistances.near  -> LOD0   (81-86k tris for 01-04, 27k for 05-10)
  //   < npcLodDistances.far   -> LOD1   (58-61k / 9-10.7k)
  //   otherwise               -> LOD2   (same geometry as LOD1, 256 maps)
  // Positions: (x across, z forward in the player-facing -Z direction),
  // yaw = facing (0 faces the camera), phase = animation time offset.
  npcCast: Object.freeze([
    { stem: '01-casual-man', name: '01 Casual Man', x: -0.95, z: -4.0, yaw: 0.3, clip: 'walk', phase: 0.0 },
    { stem: '02-businessman', name: '02 Businessman', x: 0.95, z: -4.3, yaw: -0.25, clip: 'walk', phase: 0.35 },
    { stem: '10-construction-worker', name: '10 Construction Worker', x: -0.2, z: -4.55, yaw: 0.05, clip: 'walk', phase: 0.15 },
    { stem: '03-chef', name: '03 Chef', x: -1.55, z: -6.2, yaw: 0.15, clip: 'walk', phase: 0.6 },
    { stem: '04-doctor', name: '04 Doctor', x: 1.55, z: -6.6, yaw: -0.3, clip: 'walk', phase: 0.8 },
    { stem: '05-teacher', name: '05 Teacher', x: 0.15, z: -7.6, yaw: 0.1, clip: 'walk', phase: 0.45 },
    { stem: '06-fisherman', name: '06 Fisherman', x: -2.1, z: -8.8, yaw: 0.45, clip: 'walk', phase: 0.7 },
    { stem: '07-hiker', name: '07 Hiker', x: 2.2, z: -9.1, yaw: -0.45, clip: 'walk', phase: 0.25 },
    { stem: '08-boxer', name: '08 Boxer', x: -1.2, z: -10.6, yaw: 0.2, clip: 'walk', phase: 0.9 },
    { stem: '09-beekeeper', name: '09 Beekeeper', x: 1.2, z: -11.0, yaw: -0.2, clip: 'walk', phase: 0.55 }
  ]),
  npcLodDistances: Object.freeze({ near: 8, far: 25 })
});
