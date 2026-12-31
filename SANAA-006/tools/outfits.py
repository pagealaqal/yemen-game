"""SANAA-006 — costume / outfit builders and shared garment helpers."""
import math

import numpy as np

import charlib as C
from charlib import (TAU, X, Y, Z, col, mixc, smoothstep, lerp, w1, w_torso,
                     w_neck, w_arm, w_leg, w_skirt, w_fixed)
import chars as CH

D2R = math.pi / 180.0


def ang(a_deg, n, a0=0.0, a1=360.0, closed=True):
    """Angles (radians) for n points from a0..a1 degrees; closed: a1 excluded."""
    if closed:
        return np.radians([a0 + (a1 - a0) * i / n for i in range(n)])
    return np.radians([a0 + (a1 - a0) * i / (n - 1) for i in range(n)])


def hash01(*args):
    x = 0.0
    for i, a in enumerate(args):
        x += (a + 1.0) * (12.9898 + 7.233 * i)
    s = math.sin(x * 12.9898) * 43758.5453
    return s - math.floor(s)


class TorsoShape:
    """Interpolated garment torso surface (unscaled inputs, H=1.75 rows)."""

    def __init__(self, rig, rows, shoulder_f=1.0, p=2.2):
        self.rig = rig
        k = rig.k
        self.rows = []
        for y, rx, rz, zc in sorted(rows, key=lambda r: r[0]):
            s = lerp(1.0, shoulder_f, smoothstep(1.02, 1.38, y))
            self.rows.append((y * k, rx * k * s, rz * k, zc * k))
        self.p = p

    def at(self, y):
        rows = self.rows
        if y <= rows[0][0]:
            return rows[0][1], rows[0][2], rows[0][3]
        if y >= rows[-1][0]:
            return rows[-1][1], rows[-1][2], rows[-1][3]
        for i in range(len(rows) - 1):
            y0, rx0, rz0, z0 = rows[i]
            y1, rx1, rz1, z1 = rows[i + 1]
            if y0 <= y <= y1:
                t = (y - y0) / (y1 - y0)
                return lerp(rx0, rx1, t), lerp(rz0, rz1, t), lerp(z0, z1, t)
        return rows[-1][1], rows[-1][2], rows[-1][3]

    def pt(self, y, a, off=0.0):
        rx, rz, zc = self.at(y)
        rx += off
        rz += off
        pw = self.p
        c, s = math.cos(a), math.sin(a)
        ux = math.copysign(abs(c) ** (2.0 / pw), c) * rx
        uz = math.copysign(abs(s) ** (2.0 / pw), s) * rz
        return np.array([ux, y, zc + uz])

    def front_z(self, x, y, off=0.0):
        rx, rz, zc = self.at(y)
        rx += off
        rz += off
        v = 1.0 - abs(x / max(rx, 1e-5)) ** self.p
        if v <= 0:
            return zc
        return zc + rz * (v ** (1.0 / self.p))

    def radii(self, y, off=0.0):
        rx, rz, zc = self.at(y)
        return rx + off, rz + off, zc


# ------------------------------------------------------------------ torso lofts
def add_torso_loft(mb, rig, shape: TorsoShape, ys, colr, wf, n=36, off=0.0,
                   gap_deg=0.0, cap_top=False, cap_bottom=False, flip=False):
    """Loft the torso shape over the given y list.  gap_deg opens the FRONT
    centre (angle 90 deg)."""
    rings = []
    for y in ys:
        if gap_deg > 0:
            aa = ang(90 + gap_deg / 2, n, 90 + gap_deg / 2, 90 + 360 - gap_deg / 2, closed=False)
        else:
            aa = ang(0, n, 0, 360, closed=True)
        rings.append(np.array([shape.pt(y, a, off) for a in aa]))
    P = np.stack(rings, axis=0)
    if gap_deg > 0:
        pb = mb.part("tmp")
        idx = np.zeros(P.shape[:2], int)
        for i in range(P.shape[0]):
            for j in range(P.shape[1]):
                p = P[i, j]
                idx[i, j] = pb.add(p, colr(p) if callable(colr) else colr, wf(p))
        for i in range(P.shape[0] - 1):
            for j in range(P.shape[1] - 1):
                a, b, c, d = idx[i, j], idx[i, j + 1], idx[i + 1, j + 1], idx[i + 1, j]
                if flip:
                    pb.quad(a, d, c, b)
                else:
                    pb.quad(a, b, c, d)
        return P
    pb = mb.part("tmp")
    pb.grid(P, colr, wf, flip=flip)
    return P


# ------------------------------------------------------------------ arms / sleeves
def arm_path(rig, side):
    A = rig.P("upperarm" + side)
    E = rig.P("forearm" + side)
    W = rig.P("hand" + side)
    return A, E, W


def add_sleeve(mb, rig, side, style, colr, extra=None):
    """Long / short / bell sleeve.  style: dict(shoulder, elbow, wrist radii,
    short=bool, cap_shoulder=True)."""
    A, E, W = arm_path(rig, side)
    wf = w_arm(rig, side)
    k = rig.k
    au = (E - A) / np.linalg.norm(E - A)
    af = (W - E) / np.linalg.norm(W - E)
    pts = []
    rad = []
    if style.get("short"):
        r0 = style["r_shoulder"] * k
        r1 = style["r_wrist"] * k
        p0 = A - au * 0.035 * k
        p1 = A + au * 0.10 * k
        p2 = A + au * (style.get("short_len", 0.19)) * k
        pts = [p0, p1, p2]
        rad = [(r0, r0), (lerp(r0, r1, 0.4), lerp(r0, r1, 0.4)), (r1, r1)]
    else:
        r_sh = style["r_shoulder"] * k
        r_el = style["r_elbow"] * k
        r_wr = style["r_wrist"] * k
        p0 = A - au * 0.020 * k
        p1 = A + au * 0.070 * k
        p2 = (A + E) / 2
        p3 = E - af * 0.03 * k
        p4 = E + af * 0.025 * k
        p5 = (E + W) / 2
        p6 = W + af * (style.get("cuff_ext", 0.012)) * k
        pts = [p0, p1, p2, p3, p4, p5, p6]
        rad = [(r_sh * 0.55, r_sh * 0.55), (r_sh * 0.97, r_sh * 0.97), ((r_sh + r_el) / 2, (r_sh + r_el) / 2),
               (r_el, r_el), (r_el, r_el), ((r_el + r_wr) / 2, (r_el + r_wr) / 2), (r_wr, r_wr)]
    pb = mb.part("sleeve" + side)
    if callable(colr):
        # crisp per-cell camo pattern
        P = _sweep_pts(pts, rad, 18, ref=np.array([0.0, 0.0, 1.0]))
        pb.cells(P, lambda i, j: colr(i, j, None), wf, close_j=True)
    else:
        mb.sweep(pb, pts, rad, n=18, colr=colr, wf=wf, ref=np.array([0.0, 0.0, 1.0]),
                 cap_start=True, cap_end=True)
    if style.get("cuff") is not None:
        # turn-up cuff ring near the wrist
        cc = style["cuff"]
        p5 = (E + W) / 2
        p6 = W + af * (style.get("cuff_ext", 0.012)) * k
        rw = style["r_wrist"] * k
        mb.sweep(pb, [p6 - af * 0.035 * k, p6], [(rw * 1.08, rw * 1.08), (rw * 1.10, rw * 1.10)], n=18,
                 colr=cc, wf=wf, ref=np.array([0.0, 0.0, 1.0]), cap_start=True, cap_end=True)


def _sweep_pts(path, radii, n=18, ref=None):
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
        ring = []
        for k in range(n):
            a = TAU * k / n
            ring.append(path[i] + math.cos(a) * ru * u + math.sin(a) * rv * v)
        rings.append(np.array(ring))
    return np.stack(rings, axis=0)


# ------------------------------------------------------------------ legs / trousers
def add_trousers(mb, rig, side, colr, wf=None, radii=(0.088, 0.070, 0.062),
                 y_bottom=0.09, camo=False, pockets=True):
    """Trouser leg from hip to ankle.  radii = (hip, knee, ankle) in m @1.75."""
    if wf is None:
        wf = w_leg(rig, side)
    k = rig.k
    H_ = rig.P("thigh" + side)
    K_ = rig.P("shin" + side)
    A_ = rig.P("foot" + side)
    x = H_[0]
    p0 = np.array([x, H_[1] + 0.06 * k, 0.0])
    p1 = np.array([x, H_[1] - 0.12 * k, 0.0])
    p2 = K_
    p3 = (K_ + A_) / 2
    p4 = np.array([x, y_bottom * k, A_[2] + 0.005 * k])
    pts = [p0, p1, p2, p3, p4]
    rad = [(radii[0], radii[0]), (radii[0] * 1.02, radii[0] * 1.02),
           (radii[1] * 1.02, radii[1] * 1.02), (radii[1] * 1.02, radii[1] * 1.02),
           (radii[2], radii[2])]
    rad = [(a * k, b * k) for a, b in rad]
    pb = mb.part("trouser" + side)
    if camo:
        P = _sweep_pts(pts, rad, 18, ref=np.array([0.0, 0.0, 1.0]))
        pb.cells(P, lambda i, j: colr(i, j), wf, close_j=True)
    else:
        mb.sweep(pb, pts, rad, n=18, colr=colr, wf=wf, ref=np.array([0.0, 0.0, 1.0]),
                 cap_start=True, cap_end=True)
    if pockets:
        # cargo pocket on the outer thigh (soldier / driver / officer)
        xo = x + (1 if side == "L" else -1) * (radii[1] * k + 0.004)
        yc = K_[1] + 0.18 * k
        mb.box(pb, (xo, yc, 0.02), (0.022, 0.13 * k, 0.11 * k), colr(0, 0) if camo else colr, wf, 1, 1)


# ------------------------------------------------------------------ feet
def add_foot(mb, rig, side, kind, spec):
    """kind: 'sandals' | 'sneaker' | 'shoe' | 'boot'."""
    skin = spec["skin"]
    k = rig.k
    wf = w_leg(rig, side)
    pb = mb.part("foot" + side)
    A = rig.P("foot" + side)
    x = A[0]
    y0 = 0.0

    def ring(y, rx, rz, zc, n=20, power=2.2):
        return np.array([_ring_pt(x, y, rx, rz, zc, a, power) for a in ang(0, n, 0, 360)])

    def foot_sweep(path_z, path_y, radii, colr, cap=True, power=2.4):
        pts = [np.array([x, yy, zz]) for zz, yy in zip(path_z, path_y)]
        rad = [(r[0] * k, r[1] * k) for r in radii]
        mb.sweep(pb, pts, rad, n=16, colr=colr, wf=wf, ref=np.array([0.0, 1.0, 0.0]),
                 cap_start=cap, cap_end=cap, power=power)

    if kind == "sandals":
        sole = col("#4A3122")
        strap = col("#5A3A26")
        # sole slab
        mb.box(pb, (x, 0.011 * k, 0.030 * k), (0.100 * k, 0.022 * k, 0.280 * k), sole, wf, 1, 1)
        # foot skin: ankle -> forefoot
        pts = [np.array([x, 0.085 * k, -0.020 * k]), np.array([x, 0.060 * k, 0.015 * k]),
               np.array([x, 0.042 * k, 0.065 * k]), np.array([x, 0.030 * k, 0.120 * k])]
        rad = [(0.036 * k, 0.040 * k), (0.038 * k, 0.036 * k), (0.047 * k, 0.026 * k), (0.048 * k, 0.017 * k)]
        mb.sweep(pb, pts, rad, n=16, colr=skin, wf=wf, ref=np.array([0.0, 1.0, 0.0]), power=2.6)
        # toes
        for ti in range(5):
            tx = x + (ti - 2) * 0.0125 * k
            ts = 1.0 - abs(ti - 1.5) * 0.09
            mb.ellipsoid(pb, (tx, 0.020 * k, (0.148 - abs(ti - 1.5) * 0.006) * k),
                         (0.0085 * k * ts, 0.011 * k * ts, 0.022 * k * ts), 8, 6, colr=skin, wf=wf)
        # straps: two across the foot + heel
        for zz, yc in ((0.030, 0.052), (0.090, 0.038)):
            rxx = 0.052 * k
            P = np.zeros((8, 2, 3))
            for i in range(8):
                u = i / 7.0
                a = math.pi * u
                px = x + math.cos(a) * rxx
                py = yc * k - math.sin(a) * 0.012 * k + 0.018 * k
                pz = zz * k
                P[i, 0] = [px, py - 0.008 * k, pz]
                P[i, 1] = [px, py + 0.008 * k, pz]
            pb.grid(P, strap, wf)
        # heel strap (vertical back)
        mb.box(pb, (x, 0.060 * k, -0.060 * k), (0.094 * k, 0.070 * k, 0.012 * k), strap, wf, 1, 1)
        # side strap top
        mb.box(pb, (x, 0.030 * k, 0.03), (0.104 * k, 0.012 * k, 0.11 * k), strap, wf, 1, 1)
    elif kind == "sneaker":
        body = col("#D9CCB7")
        sole = col("#EFEBE2")
        # sole
        mb.box(pb, (x, 0.016 * k, 0.030 * k), (0.102 * k, 0.032 * k, 0.285 * k), sole, wf, 1, 1)
        foot_sweep([-0.075, 0.0, 0.06, 0.13, 0.165], [0.065, 0.060, 0.050, 0.040, 0.034],
                   [(0.044, 0.046), (0.048, 0.050), (0.048, 0.042), (0.046, 0.030), (0.030, 0.016)],
                   body, power=2.6)
        # ankle cuff
        mb.sweep(pb, [np.array([x, 0.09 * k, -0.015 * k]), np.array([x, 0.135 * k, -0.02 * k])],
                 [(0.044 * k, 0.048 * k), (0.046 * k, 0.050 * k)], n=16, colr=body, wf=wf,
                 ref=np.array([0.0, 0.0, 1.0]), cap_start=False, cap_end=True)
        # laces
        for i in range(4):
            zz = (0.02 + i * 0.028) * k
            yy = (0.098 - i * 0.008) * k
            mb.box(pb, (x, yy, zz), (0.040 * k, 0.008 * k, 0.010 * k), col("#F2EFE7"), wf, 1, 1)
    elif kind == "shoe":
        body = col("#1D1C1F")
        sole = col("#101012")
        mb.box(pb, (x, 0.014 * k, 0.032 * k), (0.100 * k, 0.028 * k, 0.290 * k), sole, wf, 1, 1)
        foot_sweep([-0.075, 0.0, 0.06, 0.13, 0.170], [0.060, 0.056, 0.046, 0.036, 0.030],
                   [(0.045, 0.042), (0.049, 0.045), (0.049, 0.038), (0.046, 0.027), (0.032, 0.015)],
                   body, power=2.6)
        mb.sweep(pb, [np.array([x, 0.085 * k, -0.015 * k]), np.array([x, 0.125 * k, -0.018 * k])],
                 [(0.044 * k, 0.047 * k), (0.046 * k, 0.049 * k)], n=16, colr=body, wf=wf,
                 ref=np.array([0.0, 0.0, 1.0]), cap_start=False, cap_end=True)
        # toe cap highlight
        mb.ellipsoid(pb, (x, 0.030 * k, 0.158 * k), (0.034 * k, 0.020 * k, 0.022 * k), 10, 6,
                     colr=col("#2A292E"), wf=wf)
    elif kind == "boot":
        body = col("#9A784E")
        sole = col("#6E573B")
        laces = col("#4E3E2B")
        mb.box(pb, (x, 0.020 * k, 0.030 * k), (0.106 * k, 0.040 * k, 0.295 * k), sole, wf, 1, 1)
        foot_sweep([-0.078, 0.0, 0.06, 0.13, 0.172], [0.070, 0.064, 0.052, 0.042, 0.036],
                   [(0.050, 0.050), (0.053, 0.052), (0.052, 0.044), (0.048, 0.032), (0.034, 0.018)],
                   body, power=2.6)
        # shaft
        mb.sweep(pb, [np.array([x, 0.075 * k, -0.020 * k]), np.array([x, 0.16 * k, -0.018 * k]),
                      np.array([x, 0.25 * k, -0.014 * k])],
                 [(0.050 * k, 0.055 * k), (0.053 * k, 0.058 * k), (0.058 * k, 0.062 * k)], n=16,
                 colr=body, wf=wf, ref=np.array([0.0, 0.0, 1.0]), cap_start=False, cap_end=True)
        for i in range(5):
            yy = (0.105 + i * 0.028) * k
            mb.box(pb, (x, yy, 0.040 * k - i * 0.004), (0.050 * k, 0.007 * k, 0.008 * k), laces, wf, 1, 1)
    return pb


def _ring_pt(cx, y, rx, rz, zc, a, power=2.0):
    c, s = math.cos(a), math.sin(a)
    ux = math.copysign(abs(c) ** (2.0 / power), c) * rx
    uz = math.copysign(abs(s) ** (2.0 / power), s) * rz
    return [cx + ux, y, zc + uz]


# ------------------------------------------------------------------ patterns
def embroidery_palette(base="#E7DBC2", red="#8E2C2A", dark="#2A1E1A",
                       blue="#2E3A5C", gold="#B88A3C", light="#D9C9A8"):
    return {"base": col(base), "red": col(red), "dark": col(dark), "blue": col(blue),
            "gold": col(gold), "light": col(light)}


def embroidery_color(pal, cu, cv, tiles_v=4.0):
    """Yemeni-style geometric border motif.  cu in 0..1 across the band,
    cv (metres-based parameter) along the band: tile every 1/tiles_v."""
    u = (cu - 0.5) * 2.0                       # -1..1 across
    if abs(u) > 0.90:
        return pal["gold"]
    v = (cv * tiles_v) % 1.0
    d = abs(u) * 0.95 + abs(v - 0.5) * 1.35    # diamond distance
    if d < 0.42:
        return pal["red"]
    if d < 0.72:
        return pal["dark"]
    if d < 0.9:
        return pal["blue"]
    return pal["base"]


# ------------------------------------------------------------------ shawl
def add_shawl(mb, rig, shape: TorsoShape, pal, wf, style="front", length_y=0.93,
              panel=0.105, off=0.018):
    """Embroidered Yemeni shawl: shoulder band + back panel + two front panels
    with patterned borders and fringe."""
    k = rig.k
    wf_t = w_torso(rig)
    cream = pal["base"]
    # --- shoulder band: around the back, leaving the front centre open
    ys = [1.445 * k, 1.385 * k, 1.33 * k]
    a0, a1 = 76.0, 76.0 - 360.0 + 28.0       # 76 -> -256 (gap ~28 deg at front centre)
    nA = 56
    nY = len(ys)
    P = np.zeros((nY, nA, 3))
    for i in range(nA):
        a = math.radians(a0 + (a1 - a0) * i / (nA - 1))
        for j in range(nY):
            y = ys[j] + (0.02 * k if j == 0 else (-0.015 * k if j == nY - 1 else 0))
            P[j, i] = shape.pt(y, a, off + (0.006 * k if j == 0 else 0.0))
    pb = mb.part("shawl_band")
    def band_col(ci, cj):
        # patterned border along the lower edge (last two rows)
        if cj >= nY - 2:
            return embroidery_color(pal, ci / (nA - 1) * 3.0 % 1.0, ci / 9.0, tiles_v=1.0)
        return cream
    pb.cells(P, band_col, wf_t, flip=False)
    # --- back panel hanging down
    nx_, ny_ = 14, 18
    P = np.zeros((nx_, ny_, 3))
    top_y, bot_y = 1.34 * k, 1.02 * k
    for i in range(nx_):
        u = i / (nx_ - 1)
        a = math.radians(222 + 96 * u)       # around the back
        for j in range(ny_):
            v = j / (ny_ - 1)
            y = lerp(top_y, bot_y, v)
            P[i, j] = shape.pt(y, a, off + 0.004 * k + 0.006 * k * v)
    pb = mb.part("shawl_back")
    def back_col(i, j):
        cu = i / (nx_ - 1)
        cv = j / (ny_ - 1)
        if j >= ny_ - 4 or i <= 1 or i >= nx_ - 3:
            return embroidery_color(pal, cu, cv * 2.0, tiles_v=2.0)
        return cream
    idx = np.zeros((nx_, ny_), int)
    for i in range(nx_):
        for j in range(ny_):
            p = P[i, j]
            idx[i, j] = pb.add(p, back_col(i, j), wf_t(p))
    for i in range(nx_ - 1):
        for j in range(ny_ - 1):
            pb.quad(idx[i, j], idx[i + 1, j], idx[i + 1, j + 1], idx[i, j + 1])
    # fringe under the back panel
    for i in range(12):
        u = (i + 0.5) / 12
        a = math.radians(222 + 96 * u)
        p0 = shape.pt(bot_y, a, off + 0.010 * k)
        for j in range(4):
            pass
        _fringe(pb, p0, 0.055 * k, 0.006 * k, cream, wf_t, tilt=0.0)

    # --- two front panels hanging from the band ends
    for sgn in (1, -1):
        pbn = mb.part("shawl_front" + ("L" if sgn > 0 else "R"))
        nx_, ny_ = 16, 46
        top_y, bot_y = 1.36 * k, length_y * k
        P = np.zeros((nx_, ny_, 3))
        for i in range(nx_):
            u = i / (nx_ - 1)                 # inner -> outer
            for j in range(ny_):
                v = j / (ny_ - 1)
                y = lerp(top_y, bot_y, v)
                xin = (0.030 + 0.020 * v) * k * sgn
                xout = (0.030 + panel * 1.0 + 0.045 * v) * k * sgn
                x = lerp(xin, xout, u)
                z = shape.front_z(x, y, off + 0.008 * k * v + 0.010 * k) + 0.004 * k * math.sin(v * math.pi)
                P[i, j] = np.array([x, y, z])
        def front_col(i, j):
            cu = i / (nx_ - 1)
            cv = j / (ny_ - 1)
            if i >= nx_ - 6:
                return embroidery_color(pal, (i - (nx_ - 6)) / 5.0, cv * 7.0, tiles_v=1.0)
            if j >= ny_ - 6:
                return embroidery_color(pal, cu, cv * 12.0, tiles_v=1.0)
            if i <= 1:
                return embroidery_color(pal, 0.16 + 0.08 * i, cv * 7.0, tiles_v=1.0)
            return cream
        idx = np.zeros((nx_, ny_), int)
        for i in range(nx_):
            for j in range(ny_):
                p = P[i, j]
                idx[i, j] = pbn.add(p, front_col(i, j), wf_t(p))
        for i in range(nx_ - 1):
            for j in range(ny_ - 1):
                if sgn > 0:
                    pbn.quad(idx[i, j], idx[i + 1, j], idx[i + 1, j + 1], idx[i, j + 1])
                else:
                    pbn.quad(idx[i, j], idx[i, j + 1], idx[i + 1, j + 1], idx[i + 1, j])
        # fringe at the bottom
        for i in range(10):
            u = (i + 0.5) / 10
            x = lerp(0.05 * k * sgn, (0.035 + panel + 0.045) * k * sgn, u)
            y = bot_y
            z = shape.front_z(x, y, off + 0.012 * k) + 0.004 * k
            _fringe(pbn, np.array([x, y, z]), 0.055 * k, 0.006 * k, cream, wf_t)


def _fringe(pb, top, length, width, colr, wf, tilt=0.0):
    p0 = np.asarray(top, float)
    a = pb.add(p0 + np.array([-width, 0, 0]), colr, wf(p0))
    b = pb.add(p0 + np.array([width, 0, 0]), colr, wf(p0))
    c = pb.add(p0 + np.array([width * 0.7, -length, 0.001]), colr, wf(p0))
    d = pb.add(p0 + np.array([-width * 0.7, -length, 0.001]), colr, wf(p0))
    pb.quad(a, b, c, d)


# ------------------------------------------------------------------ janbiya + belt
def add_janbiya(mb, rig, shape: TorsoShape, spec):
    """Leather belt + gold-trimmed janbiya at the front centre of the waist."""
    k = rig.k
    y0, y1 = 1.005 * k, 1.075 * k
    leather = col(spec.get("belt", "#33241A"))
    gold = col(spec.get("gold", "#C89B45"))
    dark = col("#3A2A16")
    wf_t = w_torso(rig)
    # belt band: 6 rows, alternating leather / gold trim
    row_y = [y0, y0 + 0.012 * k, y1 - 0.012 * k, y1]
    row_col = [leather, gold, leather]
    n = 44
    P = np.zeros((len(row_y), n + 1, 3))
    for j, y in enumerate(row_y):
        for i in range(n + 1):
            a = TAU * i / n
            P[j, i] = shape.pt(y, a, 0.014 * k)
    pb = mb.part("belt")
    def belt_col(i, j):
        return row_col[min(j, 2)]
    idx = np.zeros((len(row_y), n + 1), int)
    for j in range(len(row_y)):
        for i in range(n + 1):
            p = P[j, i]
            idx[j, i] = pb.add(p, belt_col(i, j), wf_t(p))
    for j in range(len(row_y) - 1):
        for i in range(n):
            pb.quad(idx[j, i], idx[j, i + 1], idx[j + 1, i + 1], idx[j + 1, i])
    # ornate front plate
    zf = shape.front_z(0.0, (y0 + y1) / 2, 0.020 * k)
    mb.ellipsoid(pb, (0.0, (y0 + y1) / 2, zf + 0.006 * k), (0.048 * k, 0.030 * k, 0.014 * k), 14, 8,
                 colr=gold, wf=wf_t)
    mb.ellipsoid(pb, (0.0, (y0 + y1) / 2, zf + 0.016 * k), (0.022 * k, 0.015 * k, 0.008 * k), 10, 6,
                 colr=dark, wf=wf_t)
    # sheath: curved, hanging down-forward from the belt
    z0 = shape.front_z(0.0, y0, 0.026 * k)
    path = [np.array([0.0, y0 + 0.004 * k, z0]),
            np.array([0.0, y0 - 0.055 * k, z0 + 0.010 * k]),
            np.array([0.0, y0 - 0.115 * k, z0 + 0.024 * k]),
            np.array([0.0, y0 - 0.165 * k, z0 + 0.048 * k]),
            np.array([0.0, y0 - 0.195 * k, z0 + 0.078 * k])]
    rad = [(0.023 * k, 0.030 * k), (0.022 * k, 0.028 * k), (0.019 * k, 0.024 * k),
           (0.015 * k, 0.019 * k), (0.006 * k, 0.008 * k)]
    pb2 = mb.part("janbiya")
    P = _sweep_pts(path, rad, 14, ref=np.array([1.0, 0.0, 0.0]))
    idx = np.zeros((P.shape[0], P.shape[1]), int)
    for i in range(P.shape[0]):
        for j in range(P.shape[1]):
            p = P[i, j]
            band = [gold, gold, dark, gold, gold, gold, dark, gold][i % 8] if i < P.shape[0] else gold
            idx[i, j] = pb2.add(p, band, wf_t(p))
    # flip ring order consistency: use sweep directly instead
    mb.sweep(pb2, path, rad, n=14, colr=gold, wf=wf_t, ref=np.array([1.0, 0.0, 0.0]),
             cap_start=True, cap_end=True)
    # decorative bands on the sheath
    for t, c in ((0.25, dark), (0.55, dark), (0.8, dark)):
        seg = int(t * (len(path) - 1))
        cen = path[seg]
        mb.sweep(pb2, [cen - np.array([0, 0.006 * k, 0]), cen + np.array([0, 0.006 * k, 0])],
                 [(0.0245 * k, 0.0315 * k), (0.0245 * k, 0.0315 * k)], n=14, colr=c, wf=wf_t,
                 ref=np.array([1.0, 0.0, 0.0]), cap_start=True, cap_end=True)
    # hilt: grip + wide pommel above the belt
    hp0 = np.array([0.0, y1 + 0.004 * k, shape.front_z(0.0, y1, 0.030 * k)])
    hp1 = hp0 + np.array([0.0, 0.050 * k, -0.020 * k])
    hp2 = hp0 + np.array([0.0, 0.086 * k, -0.038 * k])
    mb.sweep(pb2, [hp0, (hp0 + hp1) / 2, hp1], [(0.015 * k, 0.011 * k), (0.013 * k, 0.010 * k), (0.014 * k, 0.011 * k)],
             n=12, colr=gold, wf=wf_t, ref=np.array([1.0, 0.0, 0.0]), cap_start=True, cap_end=True)
    mb.ellipsoid(pb2, hp2, (0.028 * k, 0.014 * k, 0.018 * k), 12, 8, colr=gold, wf=wf_t)
    mb.ellipsoid(pb2, hp2 + np.array([0.0, 0.006 * k, 0.002 * k]), (0.010 * k, 0.006 * k, 0.007 * k), 8, 6,
                 colr=dark, wf=wf_t)
