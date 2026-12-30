/*
 * SANAA-003 — independent player-character model (OpenCode candidate).
 *
 * Pure, deterministic data: bones and parts for the realistic-direction
 * SANAA-003 character described in dev/js/sanaa-character.js (owner model 1,
 * Pachat #906). No Three.js import and no I/O here: the Three.js builder
 * (sanaa-character-model.js), the Node tests and any other renderer can all
 * read the same spec.
 *
 * Coordinates: metres/units, Y up, character faces +Z, feet on y = 0.
 * Every colour is taken from the character descriptor's palettes; parts with
 * palette 'detail' (eyes, brows, mouth) are small face details outside the
 * wardrobe palettes.
 */

export const TARGET = Object.freeze({
  heightUnits: 1.75,
  shoulderWidthUnits: 0.46,
  capsuleRadiusUnits: 0.35,
  groundY: 0
});

/*
 * Bone hierarchy (bind pose, local offsets). Legs hang off the root so the
 * hips bob moves only the torso; the root never translates (no root motion).
 */
export const BONES = Object.freeze([
  Object.freeze({ name: 'root', parent: null, position: Object.freeze([0, 0, 0]) }),
  Object.freeze({ name: 'hips', parent: 'root', position: Object.freeze([0, 0.92, 0]) }),
  Object.freeze({ name: 'spine', parent: 'hips', position: Object.freeze([0, 0.10, 0]) }),
  Object.freeze({ name: 'head', parent: 'spine', position: Object.freeze([0, 0.435, 0]) }),
  Object.freeze({ name: 'armL', parent: 'spine', position: Object.freeze([-0.235, 0.36, 0]) }),
  Object.freeze({ name: 'armR', parent: 'spine', position: Object.freeze([0.235, 0.36, 0]) }),
  Object.freeze({ name: 'legL', parent: 'root', position: Object.freeze([-0.10, 0.90, 0]) }),
  Object.freeze({ name: 'legR', parent: 'root', position: Object.freeze([0.10, 0.90, 0]) })
]);

const parts = [];
function part(entry) {
  parts.push(Object.freeze({
    name: entry.name,
    bone: entry.bone,
    palette: entry.palette,
    color: entry.color,
    geometry: Object.freeze(entry.geometry),
    position: Object.freeze(entry.position || [0, 0, 0]),
    rotation: Object.freeze(entry.rotation || [0, 0, 0]),
    scale: Object.freeze(entry.scale || [1, 1, 1])
  }));
}

/* ---------- thobe (long robe, shoulders to ankles) ---------- */
/*
 * One lathe profile, squashed in Z (scale z = 0.63) to an oval section:
 * hem radius 0.255, waist 0.206, chest 0.230 at y = 1.36 (shoulder width
 * 0.46 = 2 * 0.230), neckline 0.095 at y = 1.462.
 */
part({
  name: 'thobe-body',
  bone: 'spine',
  palette: 'thobe',
  color: '#f3ead8',
  geometry: {
    type: 'lathe',
    points: [
      [0.255, 0.14], [0.246, 0.32], [0.232, 0.60], [0.216, 0.84],
      [0.206, 0.98], [0.210, 1.10], [0.222, 1.24], [0.230, 1.36],
      [0.226, 1.41], [0.176, 1.445], [0.095, 1.462]
    ],
    segments: 36
  },
  scale: [1, 1, 0.63]
});
part({
  name: 'thobe-hem-trim',
  bone: 'spine',
  palette: 'thobe',
  color: '#d9c9a8',
  geometry: { type: 'cylinder', radiusTop: 0.251, radiusBottom: 0.253, height: 0.024, radialSegments: 36, openEnded: true },
  position: [0, 0.155, 0],
  scale: [1, 1, 0.63]
});
part({
  name: 'thobe-collar',
  bone: 'spine',
  palette: 'thobe',
  color: '#e8dcc3',
  geometry: { type: 'cylinder', radiusTop: 0.082, radiusBottom: 0.095, height: 0.03, radialSegments: 28, openEnded: true },
  position: [0, 1.468, 0],
  scale: [1, 1, 0.75]
});

/* ---------- jambiya belt (wide embroidered belt + curved jambiya) ---------- */
part({
  name: 'belt-band',
  bone: 'spine',
  palette: 'jambiya-belt',
  color: '#5b3a24',
  geometry: { type: 'cylinder', radiusTop: 0.223, radiusBottom: 0.219, height: 0.14, radialSegments: 36, openEnded: true },
  position: [0, 1.055, 0],
  scale: [1, 1, 0.63]
});
part({
  name: 'belt-trim-upper',
  bone: 'spine',
  palette: 'jambiya-belt',
  color: '#c9a227',
  geometry: { type: 'cylinder', radiusTop: 0.225, radiusBottom: 0.225, height: 0.014, radialSegments: 36, openEnded: true },
  position: [0, 1.126, 0],
  scale: [1, 1, 0.63]
});
part({
  name: 'belt-trim-lower',
  bone: 'spine',
  palette: 'jambiya-belt',
  color: '#c9a227',
  geometry: { type: 'cylinder', radiusTop: 0.221, radiusBottom: 0.221, height: 0.014, radialSegments: 36, openEnded: true },
  position: [0, 0.984, 0],
  scale: [1, 1, 0.63]
});
part({
  name: 'jambiya-sheath',
  bone: 'spine',
  palette: 'jambiya-belt',
  color: '#8a5a33',
  geometry: {
    type: 'tube',
    points: [[0, 1.06, 0.158], [0.008, 0.99, 0.184], [0.028, 0.90, 0.186], [0.052, 0.86, 0.168]],
    radius: 0.026,
    tubularSegments: 20,
    radialSegments: 9
  }
});
part({
  name: 'jambiya-hilt',
  bone: 'spine',
  palette: 'jambiya-belt',
  color: '#8a5a33',
  geometry: { type: 'cylinder', radiusTop: 0.020, radiusBottom: 0.027, height: 0.10, radialSegments: 12 },
  position: [0, 1.155, 0.158],
  rotation: [0.12, 0, 0]
});
part({
  name: 'jambiya-pommel',
  bone: 'spine',
  palette: 'jambiya-belt',
  color: '#c9a227',
  geometry: { type: 'sphere', radius: 0.031, widthSegments: 14, heightSegments: 10 },
  position: [0, 1.212, 0.164]
});
part({
  name: 'jambiya-guard',
  bone: 'spine',
  palette: 'jambiya-belt',
  color: '#c9a227',
  geometry: { type: 'box', width: 0.092, height: 0.022, depth: 0.048 },
  position: [0, 1.102, 0.158]
});
part({
  name: 'jambiya-sheath-band',
  bone: 'spine',
  palette: 'jambiya-belt',
  color: '#c9a227',
  geometry: { type: 'sphere', radius: 0.017, widthSegments: 10, heightSegments: 8 },
  position: [0.016, 0.962, 0.192]
});

/* ---------- neck & head & face ---------- */
part({
  name: 'neck',
  bone: 'spine',
  palette: 'skin',
  color: '#a96f4c',
  geometry: { type: 'cylinder', radiusTop: 0.052, radiusBottom: 0.06, height: 0.105, radialSegments: 18 },
  position: [0, 1.478, 0.008]
});
part({
  name: 'head',
  bone: 'head',
  palette: 'skin',
  color: '#c68863',
  geometry: { type: 'sphere', radius: 0.105, widthSegments: 26, heightSegments: 18 },
  position: [0, 1.605, 0.008],
  scale: [0.93, 1.09, 0.99]
});
part({
  name: 'nose',
  bone: 'head',
  palette: 'skin',
  color: '#a96f4c',
  geometry: { type: 'sphere', radius: 0.018, widthSegments: 10, heightSegments: 8 },
  position: [0, 1.6, 0.106],
  scale: [0.8, 1.2, 1.35]
});
part({
  name: 'eye-left',
  bone: 'head',
  palette: 'detail',
  color: '#2a211b',
  geometry: { type: 'sphere', radius: 0.0115, widthSegments: 10, heightSegments: 8 },
  position: [-0.038, 1.625, 0.096]
});
part({
  name: 'eye-right',
  bone: 'head',
  palette: 'detail',
  color: '#2a211b',
  geometry: { type: 'sphere', radius: 0.0115, widthSegments: 10, heightSegments: 8 },
  position: [0.038, 1.625, 0.096]
});
part({
  name: 'brow-left',
  bone: 'head',
  palette: 'detail',
  color: '#3a2c22',
  geometry: { type: 'box', width: 0.036, height: 0.007, depth: 0.014 },
  position: [-0.038, 1.642, 0.097],
  rotation: [0, 0, 0.08]
});
part({
  name: 'brow-right',
  bone: 'head',
  palette: 'detail',
  color: '#3a2c22',
  geometry: { type: 'box', width: 0.036, height: 0.007, depth: 0.014 },
  position: [0.038, 1.642, 0.097],
  rotation: [0, 0, -0.08]
});
part({
  name: 'mouth',
  bone: 'head',
  palette: 'detail',
  color: '#7a4a3a',
  geometry: { type: 'box', width: 0.036, height: 0.006, depth: 0.01 },
  position: [0, 1.556, 0.097]
});

/* ---------- wrapped head covering ---------- */
/* Dome top sits exactly on y = 1.75: centre 1.615 + radius 0.135. */
part({
  name: 'head-cover-dome',
  bone: 'head',
  palette: 'head-covering',
  color: '#efe6d4',
  geometry: { type: 'sphere', radius: 0.135, widthSegments: 28, heightSegments: 14, thetaStart: 0, thetaLength: 1.05 },
  position: [0, 1.615, 0.002]
});
part({
  name: 'head-cover-wrap',
  bone: 'head',
  palette: 'head-covering',
  color: '#b8a888',
  geometry: { type: 'torus', radius: 0.104, tube: 0.028, radialSegments: 12, tubularSegments: 28 },
  position: [0, 1.676, 0.004],
  rotation: [Math.PI / 2, 0, 0]
});
part({
  name: 'head-cover-fold',
  bone: 'head',
  palette: 'head-covering',
  color: '#b8a888',
  geometry: { type: 'torus', radius: 0.068, tube: 0.022, radialSegments: 10, tubularSegments: 22 },
  position: [0.014, 1.712, -0.012],
  rotation: [Math.PI / 2 + 0.22, 0, 0.18]
});
part({
  name: 'head-cover-drape',
  bone: 'head',
  palette: 'head-covering',
  color: '#efe6d4',
  geometry: { type: 'sphere', radius: 0.06, widthSegments: 14, heightSegments: 10 },
  position: [0, 1.548, -0.094],
  scale: [1.15, 1.5, 0.55]
});
part({
  name: 'head-cover-tail',
  bone: 'head',
  palette: 'head-covering',
  color: '#7a6a52',
  geometry: { type: 'box', width: 0.05, height: 0.16, depth: 0.024 },
  position: [0.02, 1.5, -0.128],
  rotation: [0.12, 0, 0.06]
});

/* ---------- sleeves, cuffs, hands ---------- */
for (const side of [-1, 1]) {
  const tag = side === -1 ? 'left' : 'right';
  const x = side * 0.25;
  part({
    name: `shoulder-${tag}`,
    bone: side === -1 ? 'armL' : 'armR',
    palette: 'thobe',
    color: '#f3ead8',
    geometry: { type: 'sphere', radius: 0.067, widthSegments: 16, heightSegments: 12 },
    position: [side * 0.232, 1.368, 0]
  });
  part({
    name: `sleeve-${tag}`,
    bone: side === -1 ? 'armL' : 'armR',
    palette: 'thobe',
    color: '#f3ead8',
    geometry: { type: 'capsule', radius: 0.06, length: 0.44, capSegments: 6, radialSegments: 16 },
    position: [x, 1.10, 0],
    rotation: [0, 0, -side * 0.035]
  });
  part({
    name: `cuff-${tag}`,
    bone: side === -1 ? 'armL' : 'armR',
    palette: 'thobe',
    color: '#e8dcc3',
    geometry: { type: 'cylinder', radiusTop: 0.062, radiusBottom: 0.062, height: 0.045, radialSegments: 16, openEnded: true },
    position: [x + side * 0.0075, 0.845, 0.002],
    rotation: [0, 0, -side * 0.035]
  });
  part({
    name: `hand-${tag}`,
    bone: side === -1 ? 'armL' : 'armR',
    palette: 'skin',
    color: '#c68863',
    geometry: { type: 'sphere', radius: 0.05, widthSegments: 14, heightSegments: 10 },
    position: [x + side * 0.013, 0.775, 0.012],
    scale: [0.8, 1.15, 0.9]
  });
}

/* ---------- legs, feet, sandals ---------- */
for (const side of [-1, 1]) {
  const tag = side === -1 ? 'left' : 'right';
  const x = side * 0.10;
  const bone = side === -1 ? 'legL' : 'legR';
  part({
    name: `shin-${tag}`,
    bone,
    palette: 'thobe',
    color: '#d9c9a8',
    geometry: { type: 'capsule', radius: 0.047, length: 0.64, capSegments: 4, radialSegments: 12 },
    position: [x, 0.5, 0]
  });
  part({
    name: `ankle-${tag}`,
    bone,
    palette: 'skin',
    color: '#a96f4c',
    geometry: { type: 'cylinder', radiusTop: 0.04, radiusBottom: 0.038, height: 0.11, radialSegments: 14 },
    position: [x, 0.105, 0.004]
  });
  part({
    name: `foot-${tag}`,
    bone,
    palette: 'skin',
    color: '#a96f4c',
    geometry: { type: 'sphere', radius: 0.05, widthSegments: 14, heightSegments: 10 },
    position: [x, 0.052, 0.032],
    scale: [0.9, 0.5, 2.2]
  });
  part({
    name: `sandal-sole-${tag}`,
    bone,
    palette: 'sandals',
    color: '#4e3421',
    geometry: { type: 'box', width: 0.115, height: 0.03, depth: 0.27 },
    position: [x, 0.015, 0.032]
  });
  part({
    name: `sandal-strap-toe-${tag}`,
    bone,
    palette: 'sandals',
    color: '#6b4a2f',
    geometry: { type: 'box', width: 0.105, height: 0.018, depth: 0.034 },
    position: [x, 0.07, 0.105]
  });
  part({
    name: `sandal-strap-mid-${tag}`,
    bone,
    palette: 'sandals',
    color: '#6b4a2f',
    geometry: { type: 'box', width: 0.108, height: 0.018, depth: 0.034 },
    position: [x, 0.074, 0.02]
  });
  part({
    name: `sandal-heel-${tag}`,
    bone,
    palette: 'sandals',
    color: '#6b4a2f',
    geometry: { type: 'box', width: 0.108, height: 0.03, depth: 0.03 },
    position: [x, 0.045, -0.078]
  });
}

export const PARTS = Object.freeze(parts);

/* Wardrobe groups the contract expects to be visible in the model. */
export const REQUIRED_GROUPS = Object.freeze(['thobe', 'jambiya-belt', 'head-covering', 'sandals', 'skin']);
