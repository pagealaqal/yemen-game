'use strict';

/*
 * SANAA-003 player character descriptor and animation state machine.
 *
 * Isolated and deterministic: pure data plus pure transition functions.
 * No rendering, no page integration, no I/O. The realistic direction of
 * preview #895 is approved (owner selected model 1 in Pachat #906); the
 * actual in-game model, scene proportions and S23 Ultra check are pending.
 */

(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SanaaCharacter = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var ANIMATION_STATES = Object.freeze(['idle', 'walk', 'run', 'jump']);

  // Horizontal speed (world units per second) at or below which a grounded
  // character is idle, and above which a grounded character runs instead
  // of walking. The player controller uses the same thresholds.
  var IDLE_MAX_SPEED = 0.05;
  var RUN_MIN_SPEED = 7;

  function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.keys(value).forEach(function (key) {
        deepFreeze(value[key]);
      });
      Object.freeze(value);
    }
    return value;
  }

  /*
   * Realistic descriptor for a Yemeni player character (owner selected
   * model 1, the realistic look, in Pachat #906). This is data only: a
   * future renderer or model builder consumes it; gates stay open.
   */
  var CHARACTER_DESCRIPTOR = deepFreeze({
    id: 'sanaa-player-character',
    version: '0.1.0',
    style: 'realistic',
    visualStatus: 'direction-approved-in-game-model-pending',
    proportions: {
      heightUnits: 1.75,
      headToBodyRatio: 0.14,
      shoulderWidthUnits: 0.46,
      capsuleRadiusUnits: 0.35,
      capsuleHeightUnits: 1.75
    },
    wardrobe: [
      {
        id: 'thobe',
        label: 'Thobe (long robe)',
        coverage: 'shoulders-to-ankles',
        silhouette: 'straight, slightly tapered, long sleeves',
        palette: ['#f3ead8', '#e8dcc3', '#d9c9a8'],
        material: { roughness: 0.85, metalness: 0 }
      },
      {
        id: 'jambiya-belt',
        label: 'Jambiya belt (curved dagger at the waist)',
        coverage: 'waist',
        silhouette: 'wide embroidered belt, curved jambiya worn at the front',
        palette: ['#5b3a24', '#8a5a33', '#c9a227'],
        material: { roughness: 0.6, metalness: 0.25 },
        note: 'Cultural dress descriptor only; not a usable weapon in this batch.'
      },
      {
        id: 'head-covering',
        label: 'Head covering (wrapped cloth)',
        coverage: 'head',
        silhouette: 'wrapped cloth with a soft fold over the crown',
        palette: ['#efe6d4', '#b8a888', '#7a6a52'],
        material: { roughness: 0.9, metalness: 0 }
      },
      {
        id: 'sandals',
        label: 'Sandals',
        coverage: 'feet',
        silhouette: 'flat leather sandals with toe strap',
        palette: ['#6b4a2f', '#4e3421'],
        material: { roughness: 0.75, metalness: 0 }
      }
    ],
    skinTonePalette: ['#c68863', '#a96f4c', '#8a5638'],
    animations: {
      idle: {
        state: 'idle',
        loop: true,
        durationSeconds: 2.4,
        rootMotion: false,
        blendSeconds: 0.2,
        speedRangeUnitsPerSecond: [0, IDLE_MAX_SPEED],
        description: 'Standing, subtle breathing and weight shift; thobe hem still.'
      },
      walk: {
        state: 'walk',
        loop: true,
        durationSeconds: 0.9,
        rootMotion: false,
        blendSeconds: 0.15,
        speedRangeUnitsPerSecond: [IDLE_MAX_SPEED, RUN_MIN_SPEED],
        description: 'Measured walk; arms swing lightly, robe hem follows the legs.'
      },
      run: {
        state: 'run',
        loop: true,
        durationSeconds: 0.62,
        rootMotion: false,
        blendSeconds: 0.12,
        speedRangeUnitsPerSecond: [RUN_MIN_SPEED, null],
        description: 'Forward-leaning run; head covering and hem trail behind.'
      },
      jump: {
        state: 'jump',
        loop: false,
        durationSeconds: 0.8,
        rootMotion: false,
        blendSeconds: 0.08,
        speedRangeUnitsPerSecond: [0, null],
        description: 'Take-off crouch, airborne tuck, landing settle; held while airborne.'
      }
    }
  });

  function isAnimationState(value) {
    return ANIMATION_STATES.indexOf(value) !== -1;
  }

  function createCharacterState() {
    return { animation: 'idle', grounded: true, speed: 0 };
  }

  /*
   * Pure transition: given the current state and a movement context
   * { grounded, speed, jumping }, return the next state as a new object.
   * Airborne always wins (jump); on the ground speed selects idle, walk
   * or run. Invalid context values fail safe to a grounded idle.
   */
  function transitionCharacterState(current, context) {
    var ctx = context && typeof context === 'object' ? context : {};
    var speed =
      typeof ctx.speed === 'number' && Number.isFinite(ctx.speed) && ctx.speed > 0
        ? ctx.speed
        : 0;
    var grounded = ctx.grounded !== false;
    var animation;
    if (!grounded || ctx.jumping === true) {
      animation = 'jump';
    } else if (speed <= IDLE_MAX_SPEED) {
      animation = 'idle';
    } else if (speed <= RUN_MIN_SPEED) {
      animation = 'walk';
    } else {
      animation = 'run';
    }
    void current;
    return { animation: animation, grounded: grounded, speed: speed };
  }

  function createCharacter() {
    return {
      descriptor: CHARACTER_DESCRIPTOR,
      state: createCharacterState()
    };
  }

  function updateCharacter(character, context) {
    var base =
      character && typeof character === 'object' ? character : createCharacter();
    return {
      descriptor: CHARACTER_DESCRIPTOR,
      state: transitionCharacterState(base.state, context)
    };
  }

  return Object.freeze({
    ANIMATION_STATES: ANIMATION_STATES,
    IDLE_MAX_SPEED: IDLE_MAX_SPEED,
    RUN_MIN_SPEED: RUN_MIN_SPEED,
    CHARACTER_DESCRIPTOR: CHARACTER_DESCRIPTOR,
    isAnimationState: isAnimationState,
    createCharacterState: createCharacterState,
    transitionCharacterState: transitionCharacterState,
    createCharacter: createCharacter,
    updateCharacter: updateCharacter
  });
});
