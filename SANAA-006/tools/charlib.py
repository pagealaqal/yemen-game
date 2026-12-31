"""SANAA-006 — procedural Yemeni character library (geometry + rig + weights).

Conventions
-----------
* Units: metres. Y up. Character front = +Z. Character's left = +X.
* Rest pose: standing, arms hanging with a slight abduction (A-pose), legs
  straight. All rest local joint rotations are identity, so every bone's
  local axes equal the world axes of the rest pose.
* Euler convention (used for authoring poses):
    pitch (+X): head/torso leans FORWARD (+Z).
    yaw   (+Y): turns toward +X = the character's LEFT.
    roll  (+Z): tilts the top toward -X (the character's right).
"""
import math

import numpy as np

TAU = 2 * math.pi
X = np.array([1.0, 0.0, 0.0])
Y = np.array([0.0, 1.0, 0.0])
Z = np.array([0.0, 0.0, 1.0])


# ------------------------------------------------------------------ math
def smoothstep(e0, e1, v):
    if e0 == e1:
        return 0.0 if v < e0 else 1.0
    t = (v - e0) / (e1 - e0)
    t = 0.0 if t < 0 else (1.0 if t > 1 else t)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def qmul(a, b):
    x1, y1, z1, w1 = a
    x2, y2, z2, w2 = b
    return np.array([w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
                     w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
                     w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
                     w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2])


def qconj(q):
    return np.array([-q[0], -q[1], -q[2], q[3]])


def qnorm(q):
    q = np.asarray(q, float)
    n = np.linalg.norm(q)
    return q / n if n > 0 else np.array([0.0, 0.0, 0.0, 1.0])


def qaxis(axis, deg):
    a = math.radians(deg) * 0.5
    s = math.sin(a)
    v = np.asarray(axis, float)
    v = v / np.linalg.norm(v)
    return np.array([v[0] * s, v[1] * s, v[2] * s, math.cos(a)])


def qeuler(pitch=0.0, yaw=0.0, roll=0.0):
    """Rx(pitch) * Ry(yaw) * Rz(roll) as a quaternion."""
    return qnorm(qmul(qmul(qaxis(X, pitch), qaxis(Y, yaw)), qaxis(Z, roll)))


def q2m(q):
    x, y, z, w = qnorm(q)
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def m2q(R):
    R = np.asarray(R, float)
    tr = R[0, 0] + R[1, 1] + R[2, 2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2
        w = 0.25 * s
        x = (R[2, 1] - R[1, 2]) / s
        y = (R[0, 2] - R[2, 0]) / s
        z = (R[1, 0] - R[0, 1]) / s
    elif R[0, 0] > R[1, 1] and R[0, 0] > R[2, 2]:
        s = math.sqrt(1.0 + R[0, 0] - R[1, 1] - R[2, 2]) * 2
        w = (R[2, 1] - R[1, 2]) / s
        x = 0.25 * s
        y = (R[0, 1] + R[1, 0]) / s
        z = (R[0, 2] + R[2, 0]) / s
    elif R[1, 1] > R[0, 0] and R[1, 1] > R[2, 2]:
        s = math.sqrt(1.0 + R[1, 1] - R[0, 0] - R[2, 2]) * 2
        w = (R[0, 2] - R[2, 0]) / s
        x = (R[0, 1] + R[1, 0]) / s
        y = 0.25 * s
        z = (R[1, 2] + R[2, 1]) / s
    else:
        s = math.sqrt(1.0 + R[2, 2] - R[0, 0] - R[1, 1]) * 2
        w = (R[1, 0] - R[0, 1]) / s
        x = (R[0, 2] + R[2, 0]) / s
        y = (R[1, 2] + R[2, 1]) / s
        z = 0.25 * s
    q = np.array([x, y, z, w])
    return q / np.linalg.norm(q)


def qrot_between(a, b):
    a = np.asarray(a, float)
    a = a / np.linalg.norm(a)
    b = np.asarray(b, float)
    b = b / np.linalg.norm(b)
    v = np.cross(a, b)
    c = float(np.dot(a, b))
    s = float(np.linalg.norm(v))
    if s < 1e-12:
        if c > 0:
            return np.array([0.0, 0.0, 0.0, 1.0])
        p = np.array([1.0, 0.0, 0.0]) if abs(a[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
        ax = np.cross(a, p)
        ax /= np.linalg.norm(ax)
        return np.array([ax[0], ax[1], ax[2], 0.0])
    q = np.array([v[0], v[1], v[2], 1.0 + c])
    return q / np.linalg.norm(q)


def axis_angle_q(axis, deg):
    return qaxis(axis, deg)


# ------------------------------------------------------------------ colour
def srgb_to_lin(c):
    c = np.asarray(c, float)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def col(hexstr):
    """'#rrggbb' sRGB -> linear RGB vector."""
    h = hexstr.lstrip("#")
    r, g, b = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return srgb_to_lin(np.array([r, g, b]))


def mixc(a, b, t):
    return a * (1 - t) + b * t


# ------------------------------------------------------------------ skeleton
# (name, parent, rest world position at H=1.75)
SKELETON = [
    ("root", None, (0.0, 0.0, 0.0)),
    ("hips", "root", (0.0, 0.965, 0.0)),
    ("spine", "hips", (0.0, 1.080, 0.0)),
    ("chest", "spine", (0.0, 1.240, 0.0)),
    ("neck", "chest", (0.0, 1.465, 0.0)),
    ("head", "neck", (0.0, 1.535, 0.0)),
    ("jaw", "head", (0.0, 1.565, 0.030)),
    ("clavicleL", "chest", (0.030, 1.430, 0.0)),
    ("upperarmL", "clavicleL", (0.185, 1.415, 0.0)),
    ("forearmL", "upperarmL", (0.225, 1.125, 0.0)),
    ("handL", "forearmL", (0.265, 0.865, 0.0)),
    ("clavicleR", "chest", (-0.030, 1.430, 0.0)),
    ("upperarmR", "clavicleR", (-0.185, 1.415, 0.0)),
    ("forearmR", "upperarmR", (-0.225, 1.125, 0.0)),
    ("handR", "forearmR", (-0.265, 0.865, 0.0)),
    ("thighL", "hips", (0.095, 0.945, 0.0)),
    ("shinL", "thighL", (0.095, 0.525, 0.0)),
    ("footL", "shinL", (0.095, 0.095, -0.015)),
    ("toeL", "footL", (0.095, 0.025, 0.115)),
    ("thighR", "hips", (-0.095, 0.945, 0.0)),
    ("shinR", "thighR", (-0.095, 0.525, 0.0)),
    ("footR", "shinR", (-0.095, 0.095, -0.015)),
    ("toeR", "footR", (-0.095, 0.025, 0.115)),
    ("propR", "handR", (-0.300, 0.790, 0.045)),
]

BONE_NAMES = [b[0] for b in SKELETON]
BONE_PARENT = {b[0]: b[1] for b in SKELETON}
SHOULDER_BONES = {"clavicleL", "clavicleR", "upperarmL", "upperarmR",
                  "forearmL", "forearmR", "handL", "handR", "propR"}
HIP_BONES = {"thighL", "thighR", "shinL", "shinR", "footL", "footR", "toeL", "toeR"}


class Rig:
    """Rest skeleton for one character (height / shoulder / hip scalars)."""

    def __init__(self, height=1.75, shoulder=1.0, hipw=1.0, head_s=1.0):
        k = height / 1.75
        self.k = k
        self.height = height
        self.head_s = head_s
        self.pos = {}
        for name, parent, p in SKELETON:
            x, y, z = p
            x *= k
            y *= k
            z *= k
            if name in ("clavicleL", "clavicleR"):
                x *= shoulder
            if name in ("upperarmL", "upperarmR", "forearmL", "forearmR",
                        "handL", "handR", "propR"):
                x *= shoulder
            if name in HIP_BONES:
                x *= hipw
            if name in ("head", "jaw"):
                # head is raised slightly by head_s (taller head pushes crown up)
                y += 0.095 * head_s - 0.095
            self.pos[name] = np.array([x, y, z], float)
        self.reverse = {n: p for n, p, _ in SKELETON}
        self.children = {n: [] for n in BONE_NAMES}
        for n, p, _ in SKELETON:
            if p is not None:
                self.children[p].append(n)
        self.head_center = self.pos["head"] + np.array([0.0, 0.095 * head_s, 0.0])
        self.head_s = head_s

    # ---- convenience
    def P(self, name):
        return self.pos[name]

    def mirror(self, p, side):
        q = np.array(p, float).copy()
        if side == "R":
            q[0] = -q[0]
        return q


# ------------------------------------------------------------------ mesh builder
class PB:
    """One geometry part: vertices + faces (polygons) with colour & weights."""

    def __init__(self, name="part"):
        self.name = name
        self.v = []      # list of np.array(3)
        self.c = []      # list of np.array(3) linear rgb
        self.w = []      # list of dict bone->weight
        self.f = []      # list of tuples of vertex indices (tri/quad)

    def add(self, p, colr, wt):
        self.v.append(np.asarray(p, float))
        self.c.append(np.asarray(colr, float))
        self.w.append(wt)
        return len(self.v) - 1

    def quad(self, a, b, c, d):
        self.f.append((a, b, c, d))

    def tri(self, a, b, c):
        self.f.append((a, b, c))

    def grid(self, P, colr, wf, close_u=False, close_v=False, flip=False):
        """P: (nu, nv, 3).  colr: colour vector or callable(i, j) -> colour.
        wf: callable(point) -> weights dict."""
        nu, nv = P.shape[0], P.shape[1]
        if callable(colr):
            cf = colr
        else:
            cc = np.asarray(colr, float)
            cf = lambda i, j: cc
        idx = np.zeros((nu, nv), int)
        for i in range(nu):
            for j in range(nv):
                p = P[i, j]
                idx[i, j] = self.add(p, cf(i, j), wf(p))
        iu = nu if close_u else nu - 1
        jv = nv if close_v else nv - 1
        for i in range(iu):
            for j in range(jv):
                a = idx[i, j]
                b = idx[(i + 1) % nu, j]
                c = idx[(i + 1) % nu, (j + 1) % nv]
                d = idx[i, (j + 1) % nv]
                if flip:
                    self.quad(a, d, c, b)
                else:
                    self.quad(a, b, c, d)

    def cells(self, P, cell_col, wf, flip=False, close_j=False):
        """Crisp per-cell colours.  P: (nu, nv, 3); cell_col(i, j) -> colour.
        close_j wraps the v (column) direction into a closed ring."""
        nu, nv = P.shape[0], P.shape[1]
        for i in range(nu - 1):
            jr = nv if close_j else nv - 1
            for j in range(jr):
                j2 = (j + 1) % nv
                c = cell_col(i, j)
                a = self.add(P[i, j], c, wf(P[i, j]))
                b = self.add(P[i + 1, j], c, wf(P[i + 1, j]))
                cc = self.add(P[i + 1, j2], c, wf(P[i + 1, j2]))
                d = self.add(P[i, j2], c, wf(P[i, j2]))
                if flip:
                    self.quad(a, d, cc, b)
                else:
                    self.quad(a, b, cc, d)

    def finish(self, weld_eps=2e-4):
        """Return dict positions (N,3), normals (N,3), colors (N,3),
        tris (M,3), weights dict bone->(N,) array."""
        V = np.array(self.v, float)
        n = len(V)
        N = np.zeros((n, 3))
        tris = []
        for f in self.f:
            if len(f) == 3:
                tris.append(f)
            elif len(f) == 4:
                tris.append((f[0], f[1], f[2]))
                tris.append((f[0], f[2], f[3]))
        # weld positions for smooth normals
        key = {}
        wid = np.zeros(n, int)
        for i in range(n):
            k = tuple(np.round(V[i] / weld_eps).astype(int))
            # tolerate tiny float differences: snap to nearest bucket only
            wid[i] = key.setdefault(k, len(key))
        acc = np.zeros((len(key), 3))
        for a, b, c in tris:
            va, vb, vc = V[a], V[b], V[c]
            fn = np.cross(vb - va, vc - va)
            acc[wid[a]] += fn
            acc[wid[b]] += fn
            acc[wid[c]] += fn
        ln = np.linalg.norm(acc, axis=1)
        zero = ln < 1e-9
        ln[zero] = 1.0
        acc = acc / ln[:, None]
        acc[zero] = np.array([0.0, 0.0, 1.0])
        for i in range(n):
            N[i] = acc[wid[i]]
        # weights: sparse dict -> dense (nbones) -> top 4 global joint indices
        nb = len(BONE_NAMES)
        Wd = np.zeros((n, nb))
        for i, d in enumerate(self.w):
            for b, w in d.items():
                if w > 0:
                    Wd[i, BONE_NAMES.index(b)] += w
        order = np.argsort(-Wd, axis=1)[:, :4]
        W4 = np.zeros((n, 4))
        for i in range(n):
            W4[i] = Wd[i, order[i]]
        J4 = order
        W4 = W4 / np.maximum(W4.sum(axis=1, keepdims=True), 1e-8)
        return {
            "V": V, "N": N, "C": np.array(self.c), "tris": np.array(tris, int),
            "J": J4.astype(int), "W": W4,
        }


class MeshBuilder:
    def __init__(self, rig: Rig):
        self.rig = rig
        self.parts = []

    def part(self, name):
        pb = PB(name)
        self.parts.append(pb)
        return pb

    # ---------------------------------------------------------- primitives
    def loft(self, pb, rings, close_ring=True, cap_top=False, cap_bottom=False,
             colr=None, wf=None, flip=False, phase=0.0):
        """rings: list of dicts: y, rx, rz, x(optional), z(optional), power(optional).
        Or list of explicit point arrays (n,3)."""
        pts = []
        for r in rings:
            if isinstance(r, dict):
                n = r.get("n", 28)
                th = np.array([TAU * k / n + phase + r.get("phase", 0.0) for k in range(n)])
                pw = r.get("power", 2.0)
                c = np.cos(th)
                s = np.sin(th)
                ux = np.sign(c) * np.abs(c) ** (2.0 / pw) * r["rx"]
                uz = np.sign(s) * np.abs(s) ** (2.0 / pw) * r["rz"]
                P = np.stack([r.get("x", 0.0) + ux,
                              np.full(n, r["y"]),
                              r.get("z", 0.0) + uz], axis=1)
                pts.append(P)
            else:
                pts.append(np.asarray(r, float))
        P = np.stack(pts, axis=0)
        if wf is None:
            wf = self.rig.w_default
        pb.grid(P, colr, wf, close_u=(len(pts[1]) if False else False), close_v=close_ring, flip=flip)
        # grid closes in v (around ring) — P is (n_rings, n_points, 3)
        if cap_top:
            self._cap(pb, P[0], colr, wf, flip=flip)
        if cap_bottom:
            self._cap(pb, P[-1], colr, wf, flip=not flip)
        return P

    def _cap(self, pb, ring, colr, wf, flip=False):
        c = ring.mean(axis=0)
        cc = colr if not callable(colr) else colr(0, 0)
        ci = pb.add(c, cc, wf(c))
        n = len(ring)
        ids = [pb.add(p, cc, wf(p)) for p in ring]
        for i in range(n):
            a, b = ids[i], ids[(i + 1) % n]
            if flip:
                pb.tri(ci, b, a)
            else:
                pb.tri(ci, a, b)

    def sweep(self, pb, path, radii, n=20, colr=None, wf=None, cap_start=False,
              cap_end=False, flip=False, ref=None, power=None, phase=0.0):
        """Sweep a ring along a 3D path.  radii: list of (ru, rv) per point.
        ref: reference vector for the ring 'u' axis (default world up or X)."""
        path = [np.asarray(p, float) for p in path]
        m = len(path)
        rings = []
        prev_u = None
        for i in range(m):
            if i == 0:
                t = path[1] - path[0]
            elif i == m - 1:
                t = path[-1] - path[-2]
            else:
                t = path[i + 1] - path[i - 1]
            t = t / np.linalg.norm(t)
            r = ref if ref is not None else np.array([0.0, 0.0, 1.0])
            u = np.cross(r, t)
            if np.linalg.norm(u) < 1e-4:
                u = np.cross(np.array([1.0, 0.0, 0.0]), t)
            u = u / np.linalg.norm(u)
            if prev_u is not None and np.dot(u, prev_u) < 0:
                u = -u
            prev_u = u
            v = np.cross(t, u)
            ru, rv = radii[i]
            pw = power[i] if isinstance(power, (list, tuple)) else (power or 2.0)
            ring = []
            for k in range(n):
                a = TAU * k / n + phase
                c, s = math.cos(a), math.sin(a)
                cu = math.copysign(abs(c) ** (2.0 / pw), c) * ru if pw != 2.0 else c * ru
                sv = math.copysign(abs(s) ** (2.0 / pw), s) * rv if pw != 2.0 else s * rv
                ring.append(path[i] + cu * u + sv * v)
            rings.append(np.array(ring))
        P = np.stack(rings, axis=0)  # (m, n, 3)
        if wf is None:
            wf = self.rig.w_default
        pb.grid(P, colr, wf, close_v=True, flip=flip)
        if cap_start:
            self._cap(pb, P[0], colr, wf, flip=flip)
        if cap_end:
            self._cap(pb, P[-1], colr, wf, flip=not flip)
        return P

    def ellipsoid(self, pb, center, radii, nu=16, nv=12, colr=None, wf=None,
                  y_min=-1.0, y_max=1.0, flip=False):
        """UV ellipsoid; y_min/y_max in [-1,1] cut the polar extent (cos theta)."""
        center = np.asarray(center, float)
        rx, ry, rz = radii
        th0 = math.acos(max(-1.0, min(1.0, y_max)))   # polar start (top)
        th1 = math.acos(max(-1.0, min(1.0, y_min)))
        P = np.zeros((nv, nu, 3))
        for j in range(nv):
            th = th0 + (th1 - th0) * j / (nv - 1)
            st, ct = math.sin(th), math.cos(th)
            for i in range(nu):
                ph = TAU * i / nu
                P[j, i] = center + np.array([rx * st * math.cos(ph), ry * ct, rz * st * math.sin(ph)])
        if wf is None:
            wf = self.rig.w_default
        pb.grid(P, colr, wf, close_u=True, flip=flip)
        return P

    def box(self, pb, center, size, colr, wf, subdiv=1, flip=False):
        cx, cy, cz = center
        sx, sy, sz = [s / 2 for s in size]

        def face(a, b, c, nu=1, nv=1):
            for i in range(nu):
                for j in range(nv):
                    u0, u1 = i / nu, (i + 1) / nu
                    v0, v1 = j / nv, (j + 1) / nv
                    pts = [a + b * u0 + c * v0, a + b * u1 + c * v0,
                           a + b * u1 + c * v1, a + b * u0 + c * v1]
                    ids = [pb.add(p, colr if not callable(colr) else colr(p), wf(p)) for p in pts]
                    if flip:
                        pb.quad(ids[0], ids[3], ids[2], ids[1])
                    else:
                        pb.quad(ids[0], ids[1], ids[2], ids[3])
        c = np.array([cx, cy, cz])
        face(c + np.array([-sx, -sy, sz]), np.array([2 * sx, 0, 0]), np.array([0, 2 * sy, 0]), subdiv, subdiv)
        face(c + np.array([sx, -sy, -sz]), np.array([-2 * sx, 0, 0]), np.array([0, 2 * sy, 0]), subdiv, subdiv)
        face(c + np.array([sx, -sy, sz]), np.array([0, 0, -2 * sz]), np.array([0, 2 * sy, 0]), subdiv, subdiv)
        face(c + np.array([-sx, -sy, -sz]), np.array([0, 0, 2 * sz]), np.array([0, 2 * sy, 0]), subdiv, subdiv)
        face(c + np.array([-sx, sy, sz]), np.array([2 * sx, 0, 0]), np.array([0, 0, -2 * sz]), subdiv, subdiv)
        face(c + np.array([-sx, -sy, -sz]), np.array([2 * sx, 0, 0]), np.array([0, 0, 2 * sz]), subdiv, subdiv)

    def sheet(self, pb, fn, nu, nv, colr, wf, flip=False):
        """fn(u, v) -> np.array(3).  colr: colour or callable(u, v)->colour."""
        P = np.zeros((nu, nv, 3))
        for i in range(nu):
            u = i / (nu - 1)
            for j in range(nv):
                v = j / (nv - 1)
                P[i, j] = fn(u, v)
        if callable(colr):
            cf = lambda i, j: colr(i / (nu - 1), j / (nv - 1))
        else:
            cf = colr
        pb.grid(P, cf, wf, flip=flip)
        return P

    def sheet_cells(self, pb, fn, nu, nv, cell_col, wf, flip=False):
        P = np.zeros((nu, nv, 3))
        for i in range(nu):
            for j in range(nv):
                P[i, j] = fn(i / (nu - 1), j / (nv - 1))
        pb.cells(P, cell_col, wf, flip=flip)
        return P


# ------------------------------------------------------------------ weights
def w1(bone):
    return lambda p: {bone: 1.0}


def w_fixed(d):
    return lambda p: dict(d)


def w_torso(rig):
    hips, spine, chest, neck = (rig.P("hips")[1], rig.P("spine")[1],
                                rig.P("chest")[1], rig.P("neck")[1])
    def f(p):
        y = p[1]
        t1 = smoothstep(hips + 0.03, spine + 0.06, y)      # hips -> spine
        t2 = smoothstep(spine + 0.07, chest + 0.06, y)     # spine -> chest
        t3 = smoothstep(chest + 0.17, neck + 0.02, y)      # chest -> neck
        w = {"hips": (1 - t1), "spine": 0.0, "chest": 0.0, "neck": 0.0}
        w["spine"] = t1 * (1 - t2)
        w["chest"] = t2 * (1 - t3)
        w["neck"] = t3
        return {k: v for k, v in w.items() if v > 1e-4}
    return f


def w_neck(rig):
    neck, head = rig.P("neck")[1], rig.P("head")[1]
    head_c = rig.head_center[1]
    def f(p):
        y = p[1]
        t1 = smoothstep(rig.P("chest")[1] + 0.17, neck + 0.01, y)
        t2 = smoothstep(head - 0.02, head + 0.04, y)
        return {k: v for k, v in {"chest": 1 - t1, "neck": t1 * (1 - t2),
                                  "head": t2}.items() if v > 1e-4}
    return f


def w_head(rig):
    return lambda p: {"head": 1.0}


def w_arm(rig, side):
    A, E, W = rig.P("upperarm" + side), rig.P("forearm" + side), rig.P("hand" + side)
    la = float(np.linalg.norm(E - A))
    lb = float(np.linalg.norm(W - E))
    clav = "clavicle" + side
    def f(p):
        # arc-length projection onto the polyline A->E->W
        s = 0.0
        best = 1e9
        for (p0, p1, base) in ((A, E, 0.0), (E, W, la)):
            d = p1 - p0
            L2 = float(np.dot(d, d))
            t = float(np.dot(p - p0, d) / L2)
            tc = min(1.0, max(0.0, t))
            q = p0 + d * tc
            dist = float(np.linalg.norm(p - q))
            if dist < best:
                best = dist
                s = base + tc * math.sqrt(L2)
        w_sh = smoothstep(0.0, 0.09, s)             # clavicle -> upperarm
        w_el = smoothstep(la - 0.045, la + 0.045, s)  # upperarm -> forearm
        w_wr = smoothstep(la + lb - 0.02, la + lb + 0.03, s)  # forearm -> hand
        out = {
            clav: (1 - w_sh),
            "upperarm" + side: w_sh * (1 - w_el),
            "forearm" + side: w_el * (1 - w_wr),
            "hand" + side: w_wr,
        }
        return {k: v for k, v in out.items() if v > 1e-4}
    return f


def w_leg(rig, side):
    H_, K, A = rig.P("thigh" + side), rig.P("shin" + side), rig.P("foot" + side)
    T = rig.P("toe" + side)
    ball_z = T[2]
    def f(p):
        y = p[1]
        w_th = 1 - smoothstep(K[1] - 0.05, K[1] + 0.05, y)   # 1 below knee
        w_ft = smoothstep(A[1] + 0.035, A[1] - 0.035, y)      # 1 below ankle
        w_toe = smoothstep(ball_z - 0.02, ball_z + 0.03, p[2]) if y < A[1] + 0.02 else 0.0
        out = {
            "thigh" + side: 1 - w_th,
            "shin" + side: w_th * (1 - w_ft),
            "foot" + side: w_ft * (1 - w_toe),
            "toe" + side: w_ft * w_toe,
        }
        return {k: v for k, v in out.items() if v > 1e-4}
    return f


def w_skirt(rig, top=None, floor=None, amp=0.55):
    """Robe / abaya skirt: hips-blended, softly following both thighs."""
    if top is None:
        top = rig.P("hips")[1] - 0.04
    if floor is None:
        floor = 0.10
    def f(p):
        y, x = p[1], p[0]
        k = amp * smoothstep(top, floor, y)
        side = smoothstep(-0.09, 0.09, x)
        out = {"hips": 1 - k, "thighL": k * side, "thighR": k * (1 - side)}
        return {k2: v for k2, v in out.items() if v > 1e-4}
    return f


Rig.w_default = w_fixed({"spine": 0.5, "chest": 0.5})
