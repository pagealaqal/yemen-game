/*
 * SANAA-003 — OpenCode model preview scene.
 *
 * A Sana'a street/facade context with a reference door of known height
 * (DOOR_HEIGHT = 2.10 units), a measurement ruler (0.25 ticks, labelled at
 * 0.50/1.00/1.50/1.75/2.00) and a 1.75 height line, so the character's scale
 * can be read against the building. Procedural canvas textures only — no
 * external assets. Browser only (uses document canvas); not imported by the
 * Node tests.
 */

import * as THREE from '../../three.module.js';

export const DOOR_HEIGHT = 2.1;
export const RULER_X = -0.86;

function canvasTex(w, h, draw, rx = 1, ry = 1) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const rnd = (() => {
  let s = 987654321;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
})();

function speckle(g, w, h, n, alpha) {
  for (let i = 0; i < n; i += 1) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? 255 : 0},${rnd() > 0.5 ? 240 : 10},220,${alpha * rnd()})`;
    g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2);
  }
}

function makeTextures() {
  const stoneTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#6f5f4a';
    g.fillRect(0, 0, w, h);
    const rows = 6;
    const rh = h / rows;
    for (let r = 0; r < rows; r += 1) {
      let x = (r % 2) * -40;
      while (x < w) {
        const bw = 90 + rnd() * 80;
        const tone = 118 + rnd() * 46;
        g.fillStyle = `rgb(${tone + 18},${tone - 2},${tone - 38})`;
        g.beginPath();
        g.roundRect(x + 3, r * rh + 3, bw - 6, rh - 6, 9);
        g.fill();
        g.fillStyle = 'rgba(255,244,214,.16)';
        g.fillRect(x + 6, r * rh + 5, bw - 12, 5);
        g.fillStyle = 'rgba(30,20,10,.28)';
        g.fillRect(x + 6, (r + 1) * rh - 9, bw - 12, 5);
        x += bw;
      }
    }
    speckle(g, w, h, 2600, 0.2);
  }, 2, 1);

  const brickTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#7c5238';
    g.fillRect(0, 0, w, h);
    const rows = 14;
    const rh = h / rows;
    for (let r = 0; r < rows; r += 1) {
      let x = (r % 2) * -32;
      while (x < w) {
        const bw = 58 + rnd() * 26;
        const tone = 128 + rnd() * 52;
        g.fillStyle = `rgb(${tone + 34},${tone - 16},${tone - 58})`;
        g.fillRect(x + 2, r * rh + 2, bw - 4, rh - 4);
        g.fillStyle = 'rgba(255,230,190,.13)';
        g.fillRect(x + 3, r * rh + 3, bw - 6, 3);
        x += bw;
      }
    }
    for (let i = 0; i < 20; i += 1) {
      g.fillStyle = `rgba(238,228,205,${0.05 + rnd() * 0.12})`;
      g.beginPath();
      g.ellipse(rnd() * w, rnd() * h, 26 + rnd() * 70, 12 + rnd() * 34, rnd() * 3, 0, 7);
      g.fill();
    }
    speckle(g, w, h, 3000, 0.18);
  }, 2, 1.4);

  const gypsumTex = canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#f2ead8';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(150,132,102,.85)';
    g.lineWidth = 4;
    g.strokeRect(10, 10, w - 20, h - 20);
    g.strokeRect(26, 26, w - 52, h - 52);
    speckle(g, w, h, 900, 0.1);
  }, 3, 1);

  const woodTex = canvasTex(256, 512, (g, w, h) => {
    g.fillStyle = '#5d3d22';
    g.fillRect(0, 0, w, h);
    const planks = 5;
    const pw = w / planks;
    for (let p = 0; p < planks; p += 1) {
      const tone = 82 + rnd() * 30;
      g.fillStyle = `rgb(${tone + 26},${tone - 8},${tone - 42})`;
      g.fillRect(p * pw + 2, 0, pw - 4, h);
      g.strokeStyle = 'rgba(35,20,8,.55)';
      g.lineWidth = 2;
      for (let i = 0; i < 9; i += 1) {
        const x = p * pw + 5 + rnd() * (pw - 10);
        g.beginPath();
        g.moveTo(x, 0);
        g.bezierCurveTo(x + 4, h * 0.33, x - 4, h * 0.66, x + 2, h);
        g.stroke();
      }
    }
    speckle(g, w, h, 700, 0.14);
  });

  const qamariyaTex = canvasTex(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h - 8;
    const R = w / 2 - 6;
    const cols = ['#e8a13a', '#2e8f86', '#b83a48', '#e8d27a', '#3a6ea8', '#d96f32'];
    const seg = 9;
    for (let i = 0; i < seg; i += 1) {
      const a0 = Math.PI + (i * Math.PI) / seg;
      const a1 = Math.PI + ((i + 1) * Math.PI) / seg;
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, R, a0, a1);
      g.closePath();
      g.fillStyle = cols[i % cols.length];
      g.globalAlpha = 0.92;
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = '#f4ecd9';
      g.lineWidth = 7;
      g.stroke();
    }
    g.beginPath();
    g.arc(cx, cy, R, Math.PI, 2 * Math.PI);
    g.strokeStyle = '#f7f1df';
    g.lineWidth = 13;
    g.stroke();
  });
  qamariyaTex.wrapS = qamariyaTex.wrapT = THREE.ClampToEdgeWrapping;

  const pavingTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#8d7c62';
    g.fillRect(0, 0, w, h);
    const n = 4;
    const s = w / n;
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) {
        const tone = 128 + rnd() * 34;
        g.fillStyle = `rgb(${tone + 16},${tone - 4},${tone - 40})`;
        g.beginPath();
        g.roundRect(i * s + 4, j * s + 4, s - 8, s - 8, 10);
        g.fill();
      }
    }
    speckle(g, w, h, 2400, 0.16);
  }, 12, 12);

  return { stoneTex, brickTex, gypsumTex, woodTex, qamariyaTex, pavingTex };
}

function makeLabelSprite(text, scale = 0.5, bg = 'rgba(12,18,28,.82)', fg = '#ffffff') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(8, 16, 496, 96, 26);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,.35)';
  g.lineWidth = 4;
  g.stroke();
  g.fillStyle = fg;
  g.font = 'bold 58px system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.direction = 'rtl';
  g.fillText(text, 256, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(scale, scale / 4, 1);
  return sprite;
}

export function buildPreviewScene(scene) {
  const tex = makeTextures();
  const M = {
    stone: new THREE.MeshStandardMaterial({ map: tex.stoneTex, bumpMap: tex.stoneTex, bumpScale: 0.5, roughness: 0.95 }),
    brick: new THREE.MeshStandardMaterial({ map: tex.brickTex, bumpMap: tex.brickTex, bumpScale: 0.4, roughness: 0.96 }),
    gypsum: new THREE.MeshStandardMaterial({ map: tex.gypsumTex, bumpMap: tex.gypsumTex, bumpScale: 0.3, roughness: 0.86 }),
    white: new THREE.MeshStandardMaterial({ color: 0xf4ecd9, roughness: 0.85 }),
    wood: new THREE.MeshStandardMaterial({ map: tex.woodTex, bumpMap: tex.woodTex, bumpScale: 0.3, roughness: 0.9 }),
    darkWood: new THREE.MeshStandardMaterial({ color: 0x4a3018, roughness: 0.9 }),
    glassDark: new THREE.MeshStandardMaterial({ color: 0x1d2c38, roughness: 0.25, metalness: 0.35 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc9973f, roughness: 0.35, metalness: 0.85 }),
    qamariya: new THREE.MeshStandardMaterial({
      map: tex.qamariyaTex,
      transparent: true,
      side: THREE.DoubleSide,
      emissive: 0xffffff,
      emissiveMap: tex.qamariyaTex,
      emissiveIntensity: 0.3,
      roughness: 0.4
    }),
    paving: new THREE.MeshStandardMaterial({ map: tex.pavingTex, roughness: 1 }),
    ruler: new THREE.MeshStandardMaterial({ color: 0x2b3440, roughness: 0.5, metalness: 0.4 }),
    mark: new THREE.MeshStandardMaterial({ color: 0xffb347, emissive: 0x7a4a00, emissiveIntensity: 0.6, roughness: 0.4 })
  };

  const addBox = (w, h, d, mat, x, y, z, ry = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  /* ---------- light ---------- */
  const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x8a6f4d, 0.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
  sun.position.set(6, 12, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -8;
  sun.shadow.camera.right = 8;
  sun.shadow.camera.top = 12;
  sun.shadow.camera.bottom = -4;
  sun.shadow.camera.far = 40;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  /* ---------- ground ---------- */
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), M.paving);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  /* ---------- Sana'a tower-house facade behind the character ---------- */
  const facade = new THREE.Group();
  facade.position.set(0, 0, -3.0);
  scene.add(facade);

  const W = 9.2;
  const D = 5.0;
  const FZ = D / 2;

  facade.add(addBox(W + 0.7, 0.55, D + 0.7, M.stone, 0, 0.275, 0));
  facade.add(addBox(W, 2.95, D, M.stone, 0, 2.0, 0));
  facade.add(addBox(W + 0.34, 0.42, D + 0.34, M.gypsum, 0, 3.68, 0));
  const floorH = 2.55;
  const floors = 3;
  for (let f = 0; f < floors; f += 1) {
    const shrink = f * 0.16;
    const y = 3.89 + floorH * (f + 0.5);
    facade.add(addBox(W - shrink, floorH, D - shrink, M.brick, 0, y, 0));
    facade.add(addBox(W - shrink + 0.3, 0.32, D - shrink + 0.3, M.gypsum, 0, y + floorH / 2 + 0.05, 0));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        facade.add(addBox(0.34, floorH, 0.34, M.white, sx * ((W - shrink) / 2), y, sz * ((D - shrink) / 2)));
      }
    }
  }
  const topY = 3.89 + floorH * floors + 0.2;
  facade.add(addBox(W - 0.5, 0.3, D - 0.5, M.stone, 0, topY, 0));

  const windowUnit = (x, y, z, ry = 0, s = 1) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    g.scale.setScalar(s);
    facade.add(g);
    g.add(addBox(1.06, 1.62, 0.1, M.white, 0, 0, 0));
    g.add(addBox(0.84, 1.06, 0.12, M.darkWood, 0, -0.2, 0.015));
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.92), M.glassDark);
    glass.position.set(0, -0.2, 0.085);
    g.add(glass);
    const qam = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.52), M.qamariya);
    qam.position.set(0, 0.56, 0.085);
    g.add(qam);
    g.add(addBox(1.2, 0.13, 0.22, M.white, 0, -0.88, 0.04));
  };
  for (let f = 0; f < floors; f += 1) {
    const y = 3.89 + floorH * (f + 0.52);
    const shrink = f * 0.16;
    const fz = (D - shrink) / 2 + 0.03;
    for (const x of [-3.1, -1.4, 1.4, 3.1]) {
      if (f === 0 && Math.abs(x) < 2.2) continue; /* leave room for the door */
      windowUnit(x, y, fz, 0, f === 2 ? 1.05 : 0.92);
    }
  }
  facade.add(addBox(1.06, 1.62, 0.1, M.white, -3.4, 2.1, FZ + 0.03));
  facade.add(addBox(0.84, 1.06, 0.12, M.darkWood, -3.4, 1.9, FZ + 0.045));
  const sideQ = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.52), M.qamariya);
  sideQ.position.set(-3.4, 2.66, FZ + 0.06);
  facade.add(sideQ);

  /* ---------- reference door: exactly DOOR_HEIGHT (2.10 units) ---------- */
  const doorGroup = new THREE.Group();
  doorGroup.position.set(1.55, 0, FZ + 0.06);
  facade.add(doorGroup);

  const doorW = 0.96;
  const archR = doorW / 2;
  const straight = DOOR_HEIGHT - archR; /* 2.10 - 0.48 = 1.62 */

  const doorShape = new THREE.Shape();
  doorShape.moveTo(-archR, 0);
  doorShape.lineTo(-archR, straight);
  doorShape.absarc(0, straight, archR, Math.PI, 0, true);
  doorShape.lineTo(archR, 0);
  doorShape.closePath();

  const frame = new THREE.Mesh(new THREE.ShapeGeometry(doorShape), M.white);
  frame.scale.set(1.16, (DOOR_HEIGHT + 0.14) / DOOR_HEIGHT, 1);
  frame.position.set(0, 0, -0.02);
  doorGroup.add(frame);

  const doorMesh = new THREE.Mesh(new THREE.ShapeGeometry(doorShape), M.wood);
  doorMesh.position.set(0, 0, 0.02);
  doorMesh.castShadow = true;
  doorGroup.add(doorMesh);

  const doorLine = new THREE.Mesh(new THREE.BoxGeometry(0.05, DOOR_HEIGHT, 0.03), M.darkWood);
  doorLine.position.set(0, DOOR_HEIGHT / 2, 0.05);
  doorGroup.add(doorLine);

  for (const sx of [-0.24, 0.24]) {
    for (let i = 0; i < 5; i += 1) {
      const stud = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), M.brass);
      stud.position.set(sx, 0.35 + i * 0.3, 0.06);
      doorGroup.add(stud);
    }
  }
  const knocker = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.024, 10, 22), M.brass);
  knocker.position.set(0.26, 1.15, 0.07);
  doorGroup.add(knocker);

  facade.add(addBox(1.9, 0.2, 0.62, M.stone, 1.55, 0.1, FZ + 0.03));
  facade.add(addBox(1.7, 0.2, 0.42, M.stone, 1.55, 0.3, FZ + 0.18));

  const doorLabel = makeLabelSprite('باب مرجعي 2.10', 0.85);
  doorLabel.position.set(1.55, DOOR_HEIGHT + 0.42, FZ + 0.12);
  facade.add(doorLabel);

  /* ---------- measurement ruler + 1.75 height line ---------- */
  const ruler = new THREE.Group();
  ruler.position.set(RULER_X, 0, 0.12);
  scene.add(ruler);

  ruler.add(addBox(0.04, 2.3, 0.04, M.ruler, 0, 1.15, 0));
  for (let i = 0; i <= 8; i += 1) {
    const y = i * 0.25;
    const long = i % 2 === 0;
    ruler.add(addBox(long ? 0.14 : 0.08, 0.012, 0.02, M.ruler, long ? 0.07 : 0.04, y, 0));
  }
  for (const value of [0.5, 1.0, 1.5, 1.75, 2.0]) {
    const label = makeLabelSprite(value.toFixed(2), 0.34);
    label.position.set(RULER_X + 0.34, value, 0.16);
    scene.add(label);
  }

  const heightLine = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.008, 0.014), M.mark);
  heightLine.position.set(RULER_X + 0.8, 1.75, 0.1);
  scene.add(heightLine);
  const heightLabel = makeLabelSprite('1.75 = طول الشخصية', 0.62);
  heightLabel.position.set(0.98, 1.75, 0.16);
  scene.add(heightLabel);

  return { sun, hemi, doorGroup, ruler, materials: M };
}
