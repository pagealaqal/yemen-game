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
  // v5: all 16 animations of the owner-supplied `base-character` retargeted onto
  // the SANAA-003 player skeleton (idle/walk/run/jump keep their lowercase names
  // for the controller descriptor; the other 12 keep the source names).
  // Geometry, skins, materials and images are byte-identical to v2/v4; only
  // the animation data differs.
  glbPath: 'assets/sanaa-003-player-rigged-v5.glb',
  glbSha256:
    '1b750abc5a41a841d7701d8f6e3153807d8cad4431ff872e105ea652e171d497',
  glbBytes: 9967132,
  sourceHeightUnits: 0.998046875,
  targetHeightUnits: 1.75,
  scale: 896 / 511,
  yOffset: 0.875,
  yawOffset: Math.PI / 2,
  clipNames: Object.freeze(['idle', 'walk', 'run', 'jump']),
  // Durations measured from the approved GLB's animation samplers (v5).
  clipDurations: Object.freeze({
    idle: 4.1666667,
    walk: 1.25,
    run: 0.875,
    jump: 1.0416667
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
