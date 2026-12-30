/*
 * SANAA-003 — OpenCode model animation poses.
 *
 * Pure, deterministic math: given an animation name and a time in seconds,
 * return the pose offsets for the 8-bone rig. No Three.js, no clocks, no
 * randomness. Clip durations and root-motion: false come from the character
 * descriptor (dev/js/sanaa-character.js); the Node test checks they match.
 *
 * Pose fields per bone: hips { dy, rx, ry, rz }, spine { rx, ry, rz },
 * head { rx, ry, rz }, armL/armR { rx, rz }, legL/legR { rx }. All angles
 * are radians applied to the bone's bind rotation; dy is added to the bone's
 * bind Y. No field ever translates the root: the controller owns position.
 */

export const CLIPS = Object.freeze({
  idle: Object.freeze({ duration: 2.4, loop: true }),
  walk: Object.freeze({ duration: 0.9, loop: true }),
  run: Object.freeze({ duration: 0.62, loop: true }),
  jump: Object.freeze({ duration: 0.8, loop: false })
});

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function phase(animation, time) {
  const clip = CLIPS[animation];
  if (!clip) return null;
  const t = typeof time === 'number' && Number.isFinite(time) ? time : 0;
  if (clip.loop) {
    const wrapped = ((t % clip.duration) + clip.duration) % clip.duration;
    return { clip, p: wrapped / clip.duration, a: (wrapped / clip.duration) * Math.PI * 2 };
  }
  return { clip, p: clamp01(t / clip.duration), a: clamp01(t / clip.duration) * Math.PI * 2 };
}

const REST = Object.freeze({
  hips: Object.freeze({ dy: 0, rx: 0, ry: 0, rz: 0 }),
  spine: Object.freeze({ rx: 0, ry: 0, rz: 0 }),
  head: Object.freeze({ rx: 0, ry: 0, rz: 0 }),
  armL: Object.freeze({ rx: 0, rz: 0 }),
  armR: Object.freeze({ rx: 0, rz: 0 }),
  legL: Object.freeze({ rx: 0 }),
  legR: Object.freeze({ rx: 0 })
});

export function restPose() {
  return {
    hips: { ...REST.hips },
    spine: { ...REST.spine },
    head: { ...REST.head },
    armL: { ...REST.armL },
    armR: { ...REST.armR },
    legL: { ...REST.legL },
    legR: { ...REST.legR }
  };
}

export function poseAt(animation, time) {
  const ph = phase(animation, time);
  if (!ph) return restPose();
  const { p, a } = ph;
  const pose = restPose();

  if (animation === 'idle') {
    const breath = Math.sin(a);
    const sway = Math.sin(a * 0.5);
    pose.hips.dy = 0.004 * breath;
    pose.hips.rz = 0.005 * sway;
    pose.hips.ry = 0.008 * sway;
    pose.spine.rx = 0.014 + 0.008 * breath;
    pose.spine.ry = 0.018 * sway;
    pose.spine.rz = -0.006 * sway;
    pose.head.rx = -0.01 * breath;
    pose.head.ry = 0.045 * sway;
    pose.armL.rx = 0.02 * breath;
    pose.armL.rz = -0.05;
    pose.armR.rx = 0.02 * Math.sin(a + Math.PI);
    pose.armR.rz = 0.05;
    return pose;
  }

  if (animation === 'walk') {
    const step = Math.sin(a);
    const bob = Math.abs(Math.sin(a));
    pose.hips.dy = 0.014 * bob - 0.007;
    pose.hips.ry = 0.055 * step;
    pose.hips.rz = 0.02 * step;
    pose.spine.rx = 0.045;
    pose.spine.ry = -0.065 * step;
    pose.spine.rz = -0.016 * step;
    pose.head.rx = -0.02;
    pose.head.ry = 0.045 * step;
    pose.armL.rx = 0.38 * step;
    pose.armL.rz = -0.06 + 0.02 * step;
    pose.armR.rx = -0.38 * step;
    pose.armR.rz = 0.06 + 0.02 * step;
    pose.legL.rx = -0.3 * step;
    pose.legR.rx = 0.3 * step;
    return pose;
  }

  if (animation === 'run') {
    const step = Math.sin(a);
    const bob = Math.abs(Math.sin(a));
    pose.hips.dy = 0.03 * bob - 0.012;
    pose.hips.ry = 0.09 * step;
    pose.hips.rz = 0.03 * step;
    pose.spine.rx = 0.16;
    pose.spine.ry = -0.11 * step;
    pose.spine.rz = -0.03 * step;
    pose.head.rx = -0.1;
    pose.head.ry = 0.05 * step;
    pose.armL.rx = 0.75 * step;
    pose.armL.rz = -0.1;
    pose.armR.rx = -0.75 * step;
    pose.armR.rz = 0.1;
    pose.legL.rx = -0.55 * step;
    pose.legR.rx = 0.55 * step;
    return pose;
  }

  /* jump: non-looping — crouch (0-0.25), airborne tuck (0.25-0.75), land (0.75-1) */
  if (animation === 'jump') {
    const crouch = p < 0.25 ? Math.sin((p / 0.25) * Math.PI * 0.5) : 0;
    const air = p >= 0.25 && p < 0.75 ? Math.sin(((p - 0.25) / 0.5) * Math.PI) : 0;
    const land = p >= 0.75 ? Math.sin(((p - 0.75) / 0.25) * Math.PI) : 0;
    pose.hips.dy = -0.09 * crouch + 0.06 * air - 0.05 * land;
    pose.spine.rx = 0.12 * crouch + 0.05 * air + 0.02 * land;
    pose.head.rx = -0.05 * crouch - 0.02 * air;
    pose.armL.rx = -0.5 * air - 0.25 * crouch;
    pose.armR.rx = -0.5 * air - 0.25 * crouch;
    pose.armL.rz = -0.14 * air - 0.05;
    pose.armR.rz = 0.14 * air + 0.05;
    pose.legL.rx = -0.3 * air - 0.12 * crouch;
    pose.legR.rx = -0.3 * air - 0.12 * crouch;
    return pose;
  }

  return pose;
}
