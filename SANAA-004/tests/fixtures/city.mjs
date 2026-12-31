// SANAA-004 synthetic city fixture — deterministic, dependency-free.
// Used by the performance gate (2,000 boxes, dense old-city clusters,
// ramps and bridges) and by contract tests. Not real engine data: the
// WebGL2 city is not in the repository yet.

export const FIXTURE_BOUNDS = Object.freeze({ minX: -1050, maxX: 750, minZ: -1050, maxZ: 1260 });

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pointFreeOfObstacles(x, z, margin, obstacles) {
  for (let i = 0; i < obstacles.length; i += 1) {
    const o = obstacles[i];
    if (x > o.minX - margin && x < o.maxX + margin && z > o.minZ - margin && z < o.maxZ + margin) return false;
  }
  return true;
}

function obstaclesNear(x, z, radius, obstacles) {
  let n = 0;
  for (let i = 0; i < obstacles.length; i += 1) {
    const o = obstacles[i];
    if (x > o.minX - radius && x < o.maxX + radius && z > o.minZ - radius && z < o.maxZ + radius) n += 1;
  }
  return n;
}

export function makeSyntheticCity(options = {}) {
  const seed = options.seed ?? 0x5a4aa004;
  const rng = mulberry32(seed);
  const bounds = options.bounds ?? FIXTURE_BOUNDS;
  const targetObstacles = options.obstacles ?? 2000;
  const cellSize = options.cellSize ?? 8;

  const obstacles = [];
  const surfaces = [{ type: 'floor', minX: bounds.minX, maxX: bounds.maxX, minZ: bounds.minZ, maxZ: bounds.maxZ, y: 0 }];
  const streetPoints = [];

  // Dense old-city clusters: 14 clusters x 100 boxes (10x10), tight alleys.
  const denseClusters = 14;
  const clusterCenters = [];
  for (let c = 0; c < denseClusters; c += 1) {
    const ccx = -430 + (c % 5) * 115 + rng() * 20;
    const ccz = -380 + Math.floor(c / 5) * 190 + rng() * 20;
    clusterCenters.push({ x: ccx, z: ccz });
    const boxW = 8 + rng() * 2.5;
    const gap = 3 + rng() * 1.5;
    const pitch = boxW + gap;
    const x0 = ccx - (10 * pitch) / 2;
    const z0 = ccz - (10 * pitch) / 2;
    for (let row = 0; row < 10; row += 1) {
      for (let col = 0; col < 10; col += 1) {
        const w = 8 + rng() * 3;
        const d = 8 + rng() * 3;
        const h = 6 + rng() * 12;
        const minX = x0 + col * pitch;
        const minZ = z0 + row * pitch;
        obstacles.push({
          kind: 'building',
          minX,
          maxX: minX + w,
          minZ,
          maxZ: minZ + d,
          minY: 0,
          maxY: h,
        });
      }
    }
    // Alleys between rows/cols inside the cluster: fixed crossing points.
    streetPoints.push({ x: x0 + 5 * pitch - gap / 2, z: z0 + 5 * pitch - gap / 2 });
    streetPoints.push({ x: x0 + 5 * pitch - gap / 2, z: z0 + 2 * pitch - gap / 2 });
    // A ramp (8m long, 3m wide, rise 2.4m) along the first alley of each cluster.
    surfaces.push({
      type: 'ramp',
      axis: 'x',
      minX: x0 + gap / 2,
      maxX: x0 + gap / 2 + 8,
      minZ: z0 + 2 * pitch - gap / 2 - 1.5,
      maxZ: z0 + 2 * pitch - gap / 2 + 1.5,
      y0: 0,
      y1: 2.4,
    });
  }

  // Souq: one very tight market block (20 x 10 small boxes, ~1m alleys).
  // This is the densest block and supplies the worst-case query point.
  const souqX0 = 250;
  const souqZ0 = -430;
  const souqW = 3.2;
  const souqGap = 1.0;
  const souqPitch = souqW + souqGap;
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 20; col += 1) {
      const minX = souqX0 + col * souqPitch;
      const minZ = souqZ0 + row * souqPitch;
      obstacles.push({
        kind: 'shop',
        minX,
        maxX: minX + souqW,
        minZ,
        maxZ: minZ + souqW,
        minY: 0,
        maxY: 3 + rng() * 4,
      });
    }
  }
  const souqCrossX = souqX0 + 10 * souqPitch - souqGap / 2;
  const souqCrossZ = souqZ0 + 5 * souqPitch - souqGap / 2;
  streetPoints.unshift({ x: souqCrossX, z: souqCrossZ });
  streetPoints.unshift({ x: souqX0 + 3 * souqPitch - souqGap / 2, z: souqCrossZ });

  // Mid-density clusters: 10 clusters x 20 boxes (5x4), wider gaps.
  const midClusters = 10;
  for (let c = 0; c < midClusters; c += 1) {
    const ccx = -480 + (c % 5) * 190 + rng() * 30;
    const ccz = 520 + Math.floor(c / 5) * 210 + rng() * 30;
    const pitch = 22 + rng() * 4;
    const x0 = ccx - (5 * pitch) / 2;
    const z0 = ccz - (4 * pitch) / 2;
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        const w = 10 + rng() * 5;
        const d = 10 + rng() * 5;
        const h = 5 + rng() * 20;
        const minX = x0 + col * pitch;
        const minZ = z0 + row * pitch;
        obstacles.push({
          kind: 'building',
          minX,
          maxX: minX + w,
          minZ,
          maxZ: minZ + d,
          minY: 0,
          maxY: h,
        });
      }
    }
  }

  // Bridge decks (elevated floor surfaces at y=5) + their access ramps.
  const bridgeCenters = [];
  for (let b = 0; b < 12; b += 1) {
    const bx = -470 + (b % 6) * 200 + (rng() * 20 - 10);
    const bz = 430 + Math.floor(b / 6) * 300 + (rng() * 20 - 10);
    bridgeCenters.push({ x: bx, z: bz });
    surfaces.push({ type: 'floor', minX: bx - 10, maxX: bx + 10, minZ: bz - 3, maxZ: bz + 3, y: 5 });
    surfaces.push({ type: 'ramp', axis: 'x', minX: bx - 34, maxX: bx - 10, minZ: bz - 2, maxZ: bz + 2, y0: 0, y1: 5 });
    surfaces.push({ type: 'ramp', axis: 'x', minX: bx + 10, maxX: bx + 34, minZ: bz - 2, maxZ: bz + 2, y0: 5, y1: 0 });
  }

  // Scattered single boxes to reach exactly targetObstacles.
  const scatter = Math.max(0, targetObstacles - obstacles.length);
  const margin = 40;
  for (let s = 0; s < scatter; s += 1) {
    const w = 5 + rng() * 9;
    const d = 5 + rng() * 9;
    const h = 4 + rng() * 18;
    let minX = bounds.minX + margin + rng() * (bounds.maxX - bounds.minX - 2 * margin - w);
    let minZ = bounds.minZ + margin + rng() * (bounds.maxZ - bounds.minZ - 2 * margin - d);
    // Keep scatter clear of the dense core so the dense worst case stays worst.
    if (minX > -520 && minX < 140 && minZ > -470 && minZ < 470) {
      minX += 300;
    }
    obstacles.push({ kind: 'building', minX, maxX: minX + w, minZ, maxZ: minZ + d, minY: 0, maxY: h });
  }

  // Free street points (alley crossings), keeping only points a capsule fits.
  const freeStreet = streetPoints.filter((p) => pointFreeOfObstacles(p.x, p.z, 0.4, obstacles));
  // If a cluster alley is blocked by scatter, fall back to the first free
  // alley crossing we have.
  if (freeStreet.length === 0) {
    for (let c = 0; c < clusterCenters.length; c += 1) {
      const cc = clusterCenters[c];
      for (let k = 0; k < 40; k += 1) {
        const cand = { x: cc.x + (rng() * 40 - 20), z: cc.z + (rng() * 40 - 20) };
        if (pointFreeOfObstacles(cand.x, cand.z, 0.45, obstacles)) {
          freeStreet.push(cand);
          break;
        }
      }
    }
  }

  // Hot point: free point with the most obstacles within 2.5 m (worst case).
  let hotPoint = freeStreet[0] ?? { x: 0, z: 0 };
  let hotCount = -1;
  const hotCandidates = [];
  for (const p of freeStreet.slice(0, 24)) {
    hotCandidates.push(p);
    for (let k = 0; k < 4; k += 1) {
      hotCandidates.push({ x: p.x + (rng() * 1.2 - 0.6), z: p.z + (rng() * 1.2 - 0.6) });
    }
  }
  for (const p of hotCandidates) {
    if (!pointFreeOfObstacles(p.x, p.z, 0.36, obstacles)) continue;
    const n = obstaclesNear(p.x, p.z, 2.5, obstacles);
    if (n > hotCount) {
      hotCount = n;
      hotPoint = p;
    }
  }

  // Query sample points: walkable streets, near-wall points, and hot points.
  const samplePoints = [];
  for (const p of freeStreet) samplePoints.push({ x: p.x, z: p.z });
  for (let i = 0; i < 32 && samplePoints.length < 96; i += 1) {
    const o = obstacles[Math.floor(rng() * obstacles.length)];
    const side = Math.floor(rng() * 4);
    const off = 0.38 + rng() * 0.2;
    let px;
    let pz;
    if (side === 0) { px = o.minX - off; pz = (o.minZ + o.maxZ) / 2; }
    else if (side === 1) { px = o.maxX + off; pz = (o.minZ + o.maxZ) / 2; }
    else if (side === 2) { px = (o.minX + o.maxX) / 2; pz = o.minZ - off; }
    else { px = (o.minX + o.maxX) / 2; pz = o.maxZ + off; }
    samplePoints.push({ x: px, z: pz });
  }
  for (let i = 0; i < 24; i += 1) {
    samplePoints.push({ x: hotPoint.x, z: hotPoint.z });
  }
  while (samplePoints.length < 128) {
    const p = freeStreet[samplePoints.length % freeStreet.length] ?? hotPoint;
    samplePoints.push({ x: p.x + (rng() * 0.6 - 0.3), z: p.z + (rng() * 0.6 - 0.3) });
  }

  // Ray sample segments: alley walks, wall crossings, and long city rays.
  const sampleRays = [];
  for (let i = 0; i < 64; i += 1) {
    const p = samplePoints[i % samplePoints.length];
    const kind = i % 4;
    if (kind === 0) {
      sampleRays.push({ x0: p.x, z0: p.z, x1: p.x + 3, z1: p.z });
    } else if (kind === 1) {
      sampleRays.push({ x0: p.x, z0: p.z, x1: p.x, z1: p.z + 6 });
    } else if (kind === 2) {
      sampleRays.push({ x0: p.x, z0: p.z, x1: p.x + 12, z1: p.z + 12 });
    } else {
      const q = samplePoints[(i + 17) % samplePoints.length];
      sampleRays.push({ x0: p.x, z0: p.z, x1: q.x, z1: q.z });
    }
  }

  const spawns = freeStreet.slice(0, 12).map((p, i) => ({
    x: p.x,
    z: p.z,
    y: 0,
    yaw: (i % 4) * (Math.PI / 2),
  }));

  const world = {
    id: 'sanaa-004-synthetic-city',
    bounds,
    cellSize,
    obstacles,
    surfaces,
    spawns,
    spawnYaw: 0,
  };

  const meta = {
    seed,
    boxCount: obstacles.length,
    surfaceCount: surfaces.length,
    hotPoint: { x: hotPoint.x, z: hotPoint.z, obstaclesWithin2_5m: hotCount },
    denseClusters: clusterCenters,
    bridges: bridgeCenters,
    streetPoints: freeStreet,
    samplePoints,
    sampleRays,
    spawns,
  };

  return { world, meta };
}

// Phase-2 deterministic moves for the frame benchmark: a scripted walk in
// the dense core (turn every 120 frames, respawn at the hot point).
export function makeFrameScript(hotPoint) {
  return [
    { x: hotPoint.x, z: hotPoint.z },
    { x: hotPoint.x + 0.6, z: hotPoint.z },
    { x: hotPoint.x, z: hotPoint.z + 0.6 },
    { x: hotPoint.x - 0.6, z: hotPoint.z },
  ];
}
