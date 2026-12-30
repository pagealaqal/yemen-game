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
  // v4: v3 (torso lean fixed) with the run cycle rebuilt — heel recovery, knee
  // drive, arm pump, straight back, level head (owner report on the run pose,
  // 2026-12-30). Geometry, skins, materials and images are byte-identical to v2;
  // only animation data differs.
  glbPath: 'assets/sanaa-003-player-rigged-v4.glb',
  glbSha256:
    '65f8c9ddf0f33602d735671757ec3174d275b72b4b0edde721a9d03bb4f1f521',
  glbBytes: 9282564,
  sourceHeightUnits: 0.998046875,
  targetHeightUnits: 1.75,
  scale: 896 / 511,
  yOffset: 0.875,
  yawOffset: Math.PI / 2,
  clipNames: Object.freeze(['idle', 'walk', 'run', 'jump']),
  // Durations measured from the approved GLB's animation samplers.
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
