"""SANAA-006 — head, face, hands, feet and shared body-part builders."""
import math

import numpy as np

import charlib as C
from charlib import (TAU, X, Y, Z, col, mixc, smoothstep, lerp, qaxis, qmul,
                     qnorm, qeuler, qrot_between, q2m, m2q)

# ------------------------------------------------------------------ head profile
# (y relative to head centre, rx, rz, z offset) — scaled by rig.head_s later
HEAD_PROFILE = [
    (-0.120, 0.029, 0.031, 0.030),
    (-0.106, 0.052, 0.060, 0.026),
    (-0.082, 0.068, 0.080, 0.016),
    (-0.048, 0.077, 0.090, 0.008),
    (-0.012, 0.082, 0.095, 0.003),
    (0.020, 0.084, 0.096, 0.000),
    (0.050, 0.082, 0.094, -0.002),
    (0.080, 0.073, 0.086, -0.004),
    (0.105, 0.055, 0.065, -0.006),
    (0.118, 0.030, 0.038, -0.007),
]
HEAD_POWER = 2.15


class HeadShape:
    """Analytic head surface helper (head-centre local coordinates, unscaled)."""

    def __init__(self, hs=1.0, jaw_w=1.0, cheek_w=1.0):
        self.hs = hs
        self.jaw_w = jaw_w
        self.cheek_w = cheek_w
        self.rows = []
        for y, rx, rz, zo in HEAD_PROFILE:
            k = 1.0
            if y < -0.02:
                k = lerp(jaw_w, cheek_w, smoothstep(-0.03, 0.02, y) * 0.0 + (0.0 if y < -0.03 else 0.0))
            # jaw width applies below cheeks
            if y < 0.0:
                f = smoothstep(0.0, -0.09, y)
                k = lerp(cheek_w, jaw_w, f)
            else:
                k = cheek_w
            self.rows.append((y * hs, rx * k * hs, rz * hs, zo * hs))

    def at(self, y):
        """Interpolate profile at unscaled y (already scaled by hs)."""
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

    def z_front(self, x, y):
        rx, rz, zo = self.at(y)
        v = 1.0 - abs(x / max(rx, 1e-5)) ** HEAD_POWER
        if v <= 0:
            return zo
        return zo + rz * (v ** (1.0 / HEAD_POWER))

    def surface_dir(self, dx, dy, dz):
        """Approximate head surface point along direction d from centre."""
        rx, rz, zo = self.at(dy * 0.115 * self.hs)
        n = math.sqrt(dx * dx + dy * dy + dz * dz)
        dx, dy, dz = dx / n, dy / n, dz / n
        # ellipsoid radii approximation
        he = (0.086 * self.hs, 0.118 * self.hs, 0.098 * self.hs)
        t = 1.0 / math.sqrt((dx / he[0]) ** 2 + (dy / he[1]) ** 2 + (dz / he[2]) ** 2)
        return np.array([dx * t, dy * t, dz * t + zo * 0.5])


def _head_ring(y, rx, rz, zc, n=32, power=2.15):
    pts = []
    for k in range(n):
        a = TAU * k / n
        c, s_ = math.cos(a), math.sin(a)
        ux = math.copysign(abs(c) ** (2.0 / power), c) * rx
        uz = math.copysign(abs(s_) ** (2.0 / power), s_) * rz
        pts.append([ux, y, zc + uz])
    return np.array(pts)


def add_head(mb, rig, spec):
    """Add head, face features, ears, hair, facial hair.  spec keys:
    skin, hair, hair_style ('curly','wavy','short','none'), beard
    ('none','stubble','mustache','goatee','full'), brow_col, lip_col,
    eye_col, brow_thick, brow_arch, smile, hs, jaw_w, cheek_w, ears."""
    hs = spec.get("hs", 1.0) * rig.head_s
    shape = HeadShape(hs, spec.get("jaw_w", 1.0), spec.get("cheek_w", 1.0))
    hc = rig.head_center.copy()
    skin = spec["skin"]
    hair_col = col(spec.get("hair", "#1C1612"))
    beard = spec.get("beard", "none")
    w_head = C.w1("head")
    w_neckf = C.w_neck(rig)

    # ---------------- neck
    pb = mb.part("neck")
    y0 = rig.P("chest")[1] + 0.16
    y1 = hc[1] - 0.085 * hs
    rings = []
    for i in range(6):
        t = i / 5.0
        y = lerp(y0, y1 + 0.02, t)
        rings.append({"y": y, "rx": lerp(0.056, 0.047, t) * rig.k, "rz": lerp(0.060, 0.050, t) * rig.k,
                      "z": lerp(-0.012, 0.008, t) * rig.k, "n": 20})
    mb.loft(pb, rings, colr=skin, wf=w_neckf)

    # ---------------- head shell (with eye sockets + facial-hair vertex tint)
    pb = mb.part("head")
    fine = []
    rows = shape.rows
    for i in range(len(rows)):
        y, rx, rz, zo = rows[i]
        fine.append((y, rx, rz, zo))
        if i + 1 < len(rows):
            y2, rx2, rz2, zo2 = rows[i + 1]
            fine.append(((y + y2) / 2, (rx + rx2) / 2 * 1.012, (rz + rz2) / 2 * 1.012, (zo + zo2) / 2))
    P_head = np.stack([_head_ring(hc[1] + y, rx, rz, hc[2] + zo, 32, HEAD_POWER) for (y, rx, rz, zo) in fine], axis=0)
    # eye sockets: push the face surface inward around both eyes
    for i in range(P_head.shape[0]):
        for j in range(P_head.shape[1]):
            p = P_head[i, j]
            if p[2] < hc[2] + 0.02:
                continue
            lx = p[0] - hc[0]
            ly = p[1] - hc[1]
            ind = 0.0
            for ex in (-0.034 * hs, 0.034 * hs):
                dx_ = (lx - ex) / (0.023 * hs)
                dy_ = (ly - 0.022 * hs) / (0.017 * hs)
                ind = max(ind, math.exp(-(dx_ * dx_ + dy_ * dy_) * 1.35))
            if ind > 0.01:
                P_head[i, j] = p - np.array([0.0, 0.0, 0.0130 * hs * ind])

    def head_col(i, j):
        p = P_head[i, j]
        lx_ = p[0] - hc[0]
        ly_ = p[1] - hc[1]
        lz_ = p[2] - hc[2]
        mask = 0.0
        if beard in ("stubble", "full"):
            t = smoothstep(-0.036 * hs, -0.075 * hs, ly_)
            side = 1.0 - 0.0
            mask = t * 0.46
            if beard == "full":
                mask = t * 0.85
        if beard in ("goatee", "full"):
            g = smoothstep(-0.092 * hs, -0.108 * hs, ly_) * (1.0 - smoothstep(0.030 * hs, 0.046 * hs, abs(lx_)))
            mask = max(mask, g * 0.80)
        if beard == "mustache":
            mask = 0.0
        if mask > 0.001:
            return mixc(skin, hair_col, mask)
        return skin

    mb.loft(pb, list(P_head), colr=head_col, wf=w_head, cap_top=True, cap_bottom=True)

    def Zf(x, y):
        return hc[2] + shape.z_front(x, y)

    # ---------------- ears
    if spec.get("ears", True):
        pb = mb.part("ears")
        for s in (1, -1):
            ex = s * (shape.at(0.010)[0] * 0.99 + 0.004)
            mb.ellipsoid(pb, hc + np.array([ex, 0.010, -0.008]), (0.011 * hs, 0.028 * hs, 0.019 * hs), 10, 8,
                         colr=skin, wf=w_head)
            mb.ellipsoid(pb, hc + np.array([ex + s * 0.002, 0.008, -0.004]), (0.006 * hs, 0.018 * hs, 0.011 * hs), 8, 6,
                         colr=mixc(skin, col("#5A3020"), 0.45), wf=w_head)

    # ---------------- eyes
    eye_col = col(spec.get("eye_col", "#4A2E18"))
    white = col("#EDEAE4")
    pb = mb.part("eyes")
    for s in (1, -1):
        ex, ey = s * 0.034 * hs, 0.022 * hs
        ez = Zf(ex, ey) - 0.0128
        ec = hc + np.array([ex, ey, ez])
        mb.ellipsoid(pb, ec, (0.0132 * hs, 0.0104 * hs, 0.0100 * hs), 14, 10, colr=white, wf=w_head)
        mb.ellipsoid(pb, ec + np.array([0, 0, 0.0058 * hs]), (0.0066 * hs, 0.0066 * hs, 0.0050 * hs), 12, 6,
                     colr=eye_col, wf=w_head)
        mb.ellipsoid(pb, ec + np.array([0, 0, 0.0074 * hs]), (0.0029 * hs, 0.0029 * hs, 0.0038 * hs), 10, 5,
                     colr=col("#100B08"), wf=w_head)
        mb.ellipsoid(pb, ec + np.array([0.0022 * hs, 0.0025 * hs, 0.0104 * hs]),
                     (0.0015 * hs, 0.0015 * hs, 0.0012 * hs), 8, 5, colr=col("#FFFFFF"), wf=w_head)
        # upper lid (skin shell over the top of the eyeball)
        lidc = mixc(skin, col("#3A2318"), 0.16)
        theta_max = 1.06
        nv, nu = 6, 14
        P = np.zeros((nv, nu, 3))
        for j in range(nv):
            th = theta_max * j / (nv - 1)
            for i in range(nu):
                ph = math.pi * 0.06 + (math.pi * 0.88) * i / (nu - 1)   # front hemisphere
                P[j, i] = ec + np.array([0.0146 * hs * math.sin(th) * math.cos(ph),
                                         0.0118 * hs * math.cos(th),
                                         0.0114 * hs * math.sin(th) * math.sin(ph)])
        pb.grid(P, lidc, w_head)
        # lash line along the upper lid edge
        lcol = col("#211712")
        n = 14
        P2 = np.zeros((2, n, 3))
        for i in range(n):
            ph = math.pi * 0.06 + (math.pi * 0.88) * i / (n - 1)
            for j in range(2):
                th = theta_max - 0.02 + 0.11 * j
                P2[j, i] = ec + np.array([0.0149 * hs * math.sin(th) * math.cos(ph),
                                          0.0122 * hs * math.cos(th),
                                          0.0117 * hs * math.sin(th) * math.sin(ph)])
        pb.grid(P2, lcol, w_head)
        # lower lid ridge (skin)
        P3 = np.zeros((2, n, 3))
        for i in range(n):
            ph = math.pi * 0.14 + (math.pi * 0.72) * i / (n - 1)
            for j in range(2):
                th = math.pi - 1.24 - 0.10 * j
                P3[j, i] = ec + np.array([0.0145 * hs * math.sin(th) * math.cos(ph),
                                          0.0119 * hs * math.cos(th),
                                          0.0116 * hs * math.sin(th) * math.sin(ph)])
        pb.grid(P3, mixc(skin, col("#6A3F2C"), 0.35), w_head)

    # ---------------- eyebrows
    pb = mb.part("brows")
    bcol = col(spec.get("brow_col", "#231913"))
    bt = spec.get("brow_thick", 1.0)
    arch = spec.get("brow_arch", 1.0)
    n = 14
    for s in (1, -1):
        P = np.zeros((2, n, 3))
        for i in range(n):
            u = i / (n - 1)                      # 0 inner -> 1 outer
            x = s * (0.012 + 0.050 * u)
            y = 0.0445 + 0.0078 * arch * math.sin(math.pi * (0.15 + 0.72 * u)) - 0.0015 * u
            th = (0.0074 - 0.0036 * u) * bt * (0.7 + 0.3 * math.sin(math.pi * u))
            y0, y1 = y - th / 2, y + th / 2
            P[0, i] = hc + np.array([x, y0, Zf(x, y0) + 0.0030])
            P[1, i] = hc + np.array([x, y1, Zf(x, y1) + 0.0032])
        pb.grid(P, bcol, w_head)

    # ---------------- nose
    pb = mb.part("nose")
    ns = spec.get("nose_scale", 1.0)
    nose_rows = [
        (0.036, 0.0075, 0.0070, -0.002),
        (0.020, 0.0085, 0.0095, 0.002),
        (0.002, 0.0100, 0.0125, 0.008),
        (-0.014, 0.0122, 0.0150, 0.015),
        (-0.026, 0.0148, 0.0160, 0.018),
        (-0.036, 0.0168, 0.0140, 0.012),
        (-0.043, 0.0135, 0.0065, 0.006),
    ]
    rings = []
    for y, rx, rz, dz in nose_rows:
        rings.append({"y": hc[1] + y * hs, "rx": rx * ns * hs, "rz": rz * ns * hs,
                      "z": hc[2] + shape.z_front(0.0, y * hs) + dz * ns * hs, "n": 16, "power": 2.4})
    mb.loft(pb, rings, colr=skin, wf=w_head, cap_top=True, cap_bottom=True)
    for s in (1, -1):
        mb.ellipsoid(pb, hc + np.array([s * 0.0085 * ns * hs, -0.040 * hs, shape.z_front(0.0085 * ns * hs, -0.039 * hs) + 0.0100 * ns * hs]),
                     (0.0036 * ns * hs, 0.0020 * hs, 0.0028 * hs), 8, 5, colr=col("#4A2A1E"), wf=w_head)

    # ---------------- mouth
    pb = mb.part("mouth")
    lip_col = mixc(skin, col(spec.get("lip_col", "#9C5F52")), 0.62)
    lip_dark = mixc(lip_col, col("#3A1A16"), 0.30)
    smile = spec.get("smile", 0.4)
    ym = -0.064 * hs
    n = 15
    lf = spec.get("lip_full", 1.0)
    half = 0.0235 * hs * (0.94 if lf > 1.0 else 1.0)

    def lip_pt(u, row_y, bump):
        x = u * half
        y = row_y + smile * 0.0040 * hs * (u * u)
        zz = Zf(x, y) + bump * (1 - u * u) * hs
        return hc + np.array([x, ym + y, zz])

    P = np.zeros((2, n, 3))
    for i in range(n):
        u = -1 + 2 * i / (n - 1)
        bow = 0.0038 * hs * math.exp(-(u / 0.28) ** 2)
        P[0, i] = lip_pt(u, 0.0006 * hs, 0.0022)
        P[1, i] = lip_pt(u, 0.0048 * hs + bow, 0.0040)
    pb.grid(P, lip_dark, w_head)
    P = np.zeros((2, n, 3))
    for i in range(n):
        u = -1 + 2 * i / (n - 1)
        P[0, i] = lip_pt(u, -0.0008 * hs, 0.0026)
        P[1, i] = lip_pt(u, 0.0012 * hs, 0.0026)
    pb.grid(P, col("#3B1C18"), w_head)
    P = np.zeros((2, n, 3))
    for i in range(n):
        u = -1 + 2 * i / (n - 1)
        P[0, i] = lip_pt(u, -0.0082 * hs * lf * (0.55 + 0.45 * (1 - u * u)), 0.0030)
        P[1, i] = lip_pt(u, -0.0008 * hs, 0.0034)
    pb.grid(P, lip_col, w_head)

    # ---------------- mustache ribbon (drawn over the tinted skin)
    if beard in ("mustache", "stubble", "full"):
        pb = mb.part("mustache")
        n = 15
        P = np.zeros((2, n, 3))
        for i in range(n):
            u = -1 + 2 * i / (n - 1)
            x = u * 0.029 * hs
            ytop = ym + (0.0125 - 0.0032 * math.exp(-(u / 0.22) ** 2) - 0.0045 * u * u) * hs
            ybot = ym + 0.0045 * hs
            shade = 0.55 if beard == "stubble" else 0.95
            c = mixc(skin, hair_col, shade)
            P[0, i] = hc + np.array([x, ybot, Zf(x, ybot) + 0.0022])
            P[1, i] = hc + np.array([x, ytop, Zf(x, ytop) + 0.0022])
        pb.grid(P, mixc(skin, hair_col, 0.55 if beard == "stubble" else 0.95), w_head)

    # ---------------- hair
    style = spec.get("hair_style", "short")
    if style != "none":
        pb = mb.part("hair")
        nphi, nt = 44, 10
        he = np.array([0.087 * hs, 0.118 * hs, 0.099 * hs])
        th_front = 0.80    # polar limit at the forehead
        th_side = 1.32
        th_back = 2.12
        vol = {"curly": (0.036, 0.012), "wavy": (0.026, 0.007), "short": (0.016, 0.004),
               "bun": (0.020, 0.004)}.get(style, (0.018, 0.004))
        P = np.zeros((nt, nphi + 1, 3))
        for i in range(nphi + 1):
            phi = TAU * i / nphi
            wf = ((math.cos(phi - math.pi / 2) + 1) / 2) ** 2.2
            wb = ((math.cos(phi - 3 * math.pi / 2) + 1) / 2) ** 2.2
            th_max = wf * th_front + wb * th_back + max(0.0, 1 - wf - wb) * th_side
            if style == "curly":
                th_max += wf * 0.10 * math.sin(phi * 6 + 0.5)
            for j in range(nt):
                t = j / (nt - 1)
                th = t * th_max
                dx = math.sin(th) * math.cos(phi)
                dy = math.cos(th)
                dz = math.sin(th) * math.sin(phi)
                r = 1.0 / math.sqrt((dx / he[0]) ** 2 + (dy / he[1]) ** 2 + (dz / he[2]) ** 2)
                base = np.array([dx, dy, dz]) * r
                fade = lerp(1.0, 0.16, t ** 2.4)
                if style == "curly":
                    wob = 0.62 + 0.38 * math.sin(phi * 5 + th * 6) * math.sin(phi * 9 - th * 4 + 0.7)
                    add = vol[0] * (0.75 + 0.55 * wob) * fade
                elif style == "wavy":
                    wob = 0.5 + 0.5 * math.sin(phi * 4 + th * 3 + 0.4)
                    add = vol[0] * (0.8 + 0.35 * wob) * fade
                else:
                    add = vol[0] * fade
                d = base + np.array([dx, dy, dz]) * add
                P[j, i] = hc + np.array([d[0], d[1], d[2]])
        pb.grid(P, hair_col, w_head)
    return shape


def add_hand(mb, rig, side, spec):
    """Simple articulated mitten with 4 fingers + thumb, skinned to hand bone."""
    skin = spec["skin"]
    sgn = 1 if side == "L" else -1
    A = rig.P("upperarm" + side)
    E = rig.P("forearm" + side)
    W = rig.P("hand" + side)
    ax = W - E
    ax = ax / np.linalg.norm(ax)        # along forearm, wrist direction
    hand_bone = "hand" + side
    wf = C.w1(hand_bone)
    pb = mb.part("hand" + side)
    # palm: box-ish sweep from wrist down
    palm_len = 0.085 * rig.k
    p0 = W - ax * 0.012
    p1 = W + ax * palm_len
    # sweep with elliptical rings, flat in the arm direction
    path = [p0, (p0 + p1) / 2, p1]
    radii = [(0.030 * rig.k, 0.019 * rig.k), (0.036 * rig.k, 0.020 * rig.k), (0.036 * rig.k, 0.017 * rig.k)]
    mb.sweep(pb, path, radii, n=14, colr=skin, wf=wf, ref=np.array([0.0, 0.0, 1.0]),
             cap_start=True, cap_end=True, power=2.4)
    # fingers: 4 capsules
    fdir = ax
    fbase = p1 + fdir * 0.002
    side_dir = np.cross(fdir, np.array([0.0, 0.0, 1.0]))
    side_dir = side_dir / np.linalg.norm(side_dir)
    for fi in range(4):
        off = (fi - 1.5) * 0.015 * rig.k
        base = fbase + side_dir * off
        L = (0.064 - abs(fi - 1.5) * 0.008) * rig.k
        tip = base + fdir * L - side_dir * 0.0
        mid = (base + tip) / 2 + np.array([0.0, 0.0, 0.004])
        mb.sweep(pb, [base, mid, tip], [(0.0085 * rig.k, 0.0085 * rig.k), (0.0080 * rig.k, 0.0080 * rig.k),
                                       (0.0050 * rig.k, 0.0050 * rig.k)], n=8, colr=skin, wf=wf,
                 cap_start=True, cap_end=True, ref=np.array([0.0, 0.0, 1.0]))
    # thumb: from the palm side toward the front (+Z)
    tb = p0 + ax * 0.030 + np.array([0.0, 0.0, 0.020 * rig.k]) - side_dir * sgn * 0.032 * rig.k
    tt = tb + np.array([-sgn * 0.008 * rig.k, -0.028 * rig.k, 0.030 * rig.k])
    mb.sweep(pb, [tb, (tb + tt) / 2, tt], [(0.012 * rig.k, 0.010 * rig.k), (0.010 * rig.k, 0.009 * rig.k),
                                           (0.007 * rig.k, 0.007 * rig.k)], n=8, colr=skin, wf=wf,
             cap_start=True, cap_end=True, ref=np.array([1.0, 0.0, 0.0]))
