'use strict';

/*
 * SANAA-003 trial — asset constants for the approved rigged player GLB.
 *
 * The approved GLB is NEVER modified by this trial; only these wrapper
 * transforms are applied so the asset matches the controller convention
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
  glbPath: 'assets/sanaa-003-player-rigged-v8.glb',
  glbSha256:
    '980e7ee0cc3011fee65c6c32849ec5f31f6133425d56489f067236bb07e6f7a1',
  glbBytes: 9965840,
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
  followTargetHeight: 1.05
});
