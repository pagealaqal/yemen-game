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
  followTargetHeight: 1.05,

  // Active Yemeni-attire roster (SANAA-006): one compact animated GLB per NPC.
  // The old 10-character cartoon cast remains in assets/npc as source material,
  // but is no longer referenced by the active roster. Player v8 remains above.
  // Positions: (x across, z forward in the player-facing -Z direction),
  // yaw = facing (0 faces the camera), phase = animation time offset.
  npcCast: Object.freeze([
    { stem: '01-young-man-brown-blazer', file: 'assets/yemeni-roster/01-young-man-brown-blazer.glb', name: 'شاب — بليزر بني', x: -1.75, z: -4.0, yaw: 0.3, clip: 'Walk', phase: 0.0 },
    { stem: '02-young-man-navy-blazer', file: 'assets/yemeni-roster/02-young-man-navy-blazer.glb', name: 'شاب — بليزر كحلي', x: 1.75, z: -4.3, yaw: -0.25, clip: 'Walk', phase: 0.35 },
    { stem: '03-young-man-grey-blazer', file: 'assets/yemeni-roster/03-young-man-grey-blazer.glb', name: 'شاب — بليزر رمادي', x: -1.55, z: -6.2, yaw: 0.15, clip: 'Walk', phase: 0.6 },
    { stem: '04-woman-hijab-abaya', file: 'assets/yemeni-roster/04-woman-hijab-abaya.glb', name: 'فتاة — حجاب وعباية', x: 1.55, z: -6.6, yaw: -0.3, clip: 'Walk', phase: 0.8 },
    { stem: '05-vendor-fruit-seller', file: 'assets/yemeni-roster/05-vendor-fruit-seller.glb', name: 'بائع الفواكه', x: -1.75, z: -8.0, yaw: 0.1, clip: 'Walk', phase: 0.45 },
    { stem: '06-bus-driver', file: 'assets/yemeni-roster/06-bus-driver.glb', name: 'سائق الحافلة', x: 1.75, z: -8.3, yaw: -0.2, clip: 'Walk', phase: 0.7 },
    { stem: '07-soldier', file: 'assets/yemeni-roster/07-soldier.glb', name: 'العسكري', x: -1.55, z: -10.0, yaw: 0.2, clip: 'Walk', phase: 0.9 },
    { stem: '08-traffic-officer', file: 'assets/yemeni-roster/08-traffic-officer.glb', name: 'رجل المرور', x: 1.55, z: -10.3, yaw: -0.2, clip: 'Walk', phase: 0.55 }
  ]),
  npcLodDistances: Object.freeze({ near: 8, far: 25 })
});
