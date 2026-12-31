#!/usr/bin/env python3
"""SANAA-006 — build the Yemeni-attire character roster (8 rigged GLB characters).

Usage: python3 SANAA-006/tools/build_characters.py [--only 01,04] [--out DIR]
"""
import argparse
import json
import math
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import charlib as C
import chars as CH
import outfits as O
import charanim as A
from charlib import (TAU, X, Y, Z, col, mixc, smoothstep, lerp, w1, w_torso,
                     w_neck, w_arm, w_leg, w_skirt, w_fixed)

ROOT = os.path.dirname(HERE)                      # SANAA-006/
DEFAULT_OUT = os.path.join(ROOT, "characters")


def w_body(rig):
    """Torso above the waist (hips/spine/chest) blending into the skirt
    (hips + soft thigh follow) below the waist."""
    wt = C.w_torso(rig)
    ws = C.w_skirt(rig)

    def f(p):
        y = p[1]
        t = smoothstep(rig.P("hips")[1] + 0.05, rig.P("hips")[1] - 0.10, y)
        if t <= 0:
            return wt(p)
        a, b = wt(p), ws(p)
        out = {}
        for k_, v in a.items():
            out[k_] = out.get(k_, 0) + v * (1 - t)
        for k_, v in b.items():
            out[k_] = out.get(k_, 0) + v * t
        return {k_: v for k_, v in out.items() if v > 1e-4}
    return f


# ------------------------------------------------------------------ shared garment shapes
THOBE_ROWS = [(0.10, 0.205, 0.170, 0.0), (0.30, 0.195, 0.160, 0.0), (0.55, 0.185, 0.148, 0.0),
              (0.80, 0.178, 0.134, 0.0), (0.95, 0.180, 0.124, 0.0), (1.10, 0.172, 0.116, 0.0),
              (1.24, 0.196, 0.130, 0.0), (1.36, 0.208, 0.138, 0.0), (1.42, 0.202, 0.127, 0.0),
              (1.455, 0.170, 0.107, 0.0), (1.475, 0.112, 0.086, 0.0), (1.486, 0.080, 0.072, 0.0)]
SHIRT_ROWS = [(0.99, 0.172, 0.116, 0.0), (1.04, 0.170, 0.114, 0.0), (1.10, 0.166, 0.110, 0.0),
              (1.24, 0.192, 0.128, 0.0), (1.36, 0.205, 0.136, 0.0), (1.42, 0.200, 0.126, 0.0),
              (1.455, 0.168, 0.106, 0.0), (1.475, 0.112, 0.086, 0.0), (1.486, 0.080, 0.072, 0.0)]
ABAYA_ROWS = [(0.06, 0.270, 0.215, 0.0), (0.30, 0.245, 0.190, 0.0), (0.55, 0.225, 0.170, 0.0),
              (0.80, 0.205, 0.145, 0.0), (0.95, 0.190, 0.130, 0.0), (1.10, 0.158, 0.112, 0.0),
              (1.24, 0.182, 0.128, 0.0), (1.35, 0.186, 0.135, 0.0), (1.42, 0.182, 0.124, 0.0),
              (1.455, 0.152, 0.104, 0.0), (1.475, 0.100, 0.082, 0.0), (1.486, 0.078, 0.070, 0.0)]


def add_cap(mb, rig, kind, main_col, band_col, visor_col, badge_col):
    """Peaked cap (driver / officer) or beret (soldier) or turban (vendor)."""
    hc = rig.head_center
    hs = rig.head_s
    k = rig.k
    wf = w1("head")
    pb = mb.part("cap")
    if kind in ("driver", "officer"):
        y_b = hc[1] + 0.072 * hs
        # band
        mb.loft(pb, [
            {"y": y_b - 0.008, "rx": 0.094 * hs, "rz": 0.104 * hs, "z": hc[2] + 0.002, "n": 32, "power": 2.2},
            {"y": y_b + 0.030 * hs, "rx": 0.096 * hs, "rz": 0.106 * hs, "z": hc[2] + 0.002, "n": 32, "power": 2.2},
        ], colr=band_col, wf=wf, cap_bottom=True)
        # crown
        mb.loft(pb, [
            {"y": y_b + 0.030 * hs, "rx": 0.096 * hs, "rz": 0.106 * hs, "z": hc[2] + 0.002, "n": 32, "power": 2.2},
            {"y": y_b + 0.075 * hs, "rx": 0.108 * hs, "rz": 0.118 * hs, "z": hc[2] + 0.002, "n": 32, "power": 2.5},
            {"y": y_b + 0.108 * hs, "rx": 0.106 * hs, "rz": 0.116 * hs, "z": hc[2] + 0.002, "n": 32, "power": 2.6},
            {"y": y_b + 0.120 * hs, "rx": 0.090 * hs, "rz": 0.098 * hs, "z": hc[2] + 0.002, "n": 32, "power": 2.6},
        ], colr=main_col, wf=wf, cap_top=True)
        # visor
        n = 20
        P = np.zeros((2, n, 3))
        for i in range(n):
            u = i / (n - 1)
            a = math.radians(-70 + 140 * u)
            lift = (1 - (2 * u - 1) ** 2) ** 0.55
            rr_x = 0.094 * hs
            rr_z = 0.104 * hs
            P[0, i] = hc + np.array([math.sin(a) * rr_x, 0.065 * hs, math.cos(a) * rr_z + 0.058 * hs * lift])
            P[1, i] = hc + np.array([math.sin(a) * rr_x * 0.97, 0.058 * hs, math.cos(a) * rr_z * 0.97 + 0.062 * hs * lift])
        pb.grid(P, visor_col, wf)
        # badge
        mb.ellipsoid(pb, hc + np.array([0.0, 0.117 * hs, 0.108 * hs]),
                     (0.020 * hs, 0.024 * hs, 0.008 * hs), 12, 6, colr=badge_col, wf=wf)
        mb.ellipsoid(pb, hc + np.array([0.0, 0.117 * hs, 0.114 * hs]),
                     (0.009 * hs, 0.011 * hs, 0.005 * hs), 8, 5, colr=mixc(badge_col, col("#3A2A10"), 0.5), wf=wf)
    elif kind == "beret":
        # tilted, flat maroon beret sitting over the right side of the head
        cen = hc + np.array([-0.012, 0.108 * hs, -0.004])
        rx, ry, rz = 0.112 * hs, 0.042 * hs, 0.118 * hs
        nu, nv = 28, 10
        P = np.zeros((nv, nu, 3))
        ang_ = math.radians(-11)
        ca, sa = math.cos(ang_), math.sin(ang_)
        for j in range(nv):
            th = math.pi * j / (nv - 1)
            for i in range(nu):
                ph = TAU * i / nu
                p = np.array([rx * math.sin(th) * math.cos(ph), ry * math.cos(th), rz * math.sin(th) * math.sin(ph)])
                # squash the underside flatter and rotate about Z (tilt)
                p2 = np.array([p[0] * ca - p[1] * sa, p[0] * sa + p[1] * ca, p[2]])
                P[j, i] = cen + p2
        pb.grid(P, main_col, wf, close_u=True)
        # band edge
        mb.loft(pb, [
            {"y": hc[1] + 0.068 * hs, "rx": 0.094 * hs, "rz": 0.102 * hs, "z": hc[2] - 0.002, "n": 32, "power": 2.2},
            {"y": hc[1] + 0.090 * hs, "rx": 0.100 * hs, "rz": 0.108 * hs, "z": hc[2] - 0.002, "n": 32, "power": 2.2},
        ], colr=mixc(main_col, col("#1A0B0E"), 0.35), wf=wf)
        # badge (front-left)
        mb.ellipsoid(pb, hc + np.array([0.050 * hs, 0.098 * hs, 0.088 * hs]),
                     (0.018 * hs, 0.022 * hs, 0.010 * hs), 12, 6, colr=badge_col, wf=wf)
    elif kind == "turban":
        # wrapped cloth turban: ridged rings, patterned band rows, top cap, back tail
        rows = [(0.056, 0.101, 0.110, 0.002, "main"),
                (0.070, 0.108, 0.116, 0.002, "main"),
                (0.084, 0.102, 0.110, 0.001, "band"),
                (0.099, 0.109, 0.117, 0.000, "main"),
                (0.113, 0.101, 0.109, -0.002, "band"),
                (0.127, 0.096, 0.103, -0.004, "main"),
                (0.140, 0.084, 0.090, -0.006, "main"),
                (0.151, 0.060, 0.066, -0.008, "band"),
                (0.160, 0.032, 0.036, -0.009, "main")]
        n = 36
        rings_pts = []
        for dy, rx, rz, zc, kindc in rows:
            rings_pts.append(np.array([O._ring_pt(0.0, hc[1] + dy * hs, rx * hs, rz * hs, hc[2] + zc * hs, a, 2.1)
                                       for a in O.ang(0, n, 0, 360)]))
        pb.cells(np.stack(rings_pts, axis=0),
                 lambda i, j: band_col if rows[i][4] == "band" else main_col, wf, close_j=True)
        # crisp patterned stripe on the band rows
        for (i0, dy, rx, rz, zc, _k) in [(0, 0.058, 0.106, 0.114, 0.002, 0), (3, 0.084, 0.107, 0.115, 0.0, 0)]:
            pass
        # top cap
        mb.ellipsoid(pb, hc + np.array([0.0, 0.161 * hs, -0.009 * hs]), (0.032 * hs, 0.008 * hs, 0.036 * hs), 14, 5,
                     colr=main_col, wf=wf)
        # hanging tail at the back with an embroidered edge
        wf_n = C.w_neck(rig)
        tail = mb.part("turban_tail")
        n_u, n_v = 5, 14
        P = np.zeros((n_u, n_v, 3))
        for i in range(n_u):
            u = i / (n_u - 1)
            for j in range(n_v):
                v = j / (n_v - 1)
                y = lerp(hc[1] + 0.03 * hs, 1.27 * k, v)
                x = (u - 0.5) * 0.085 * k * (1.0 + 0.5 * v)
                z = -0.108 * k * hs - 0.015 * k - 0.035 * k * v
                P[i, j] = np.array([x, y, z])
        def tail_col(i, j):
            v = j / (n_v - 1)
            if j >= n_v - 3 or i == 0 or i == n_u - 1:
                if pal_emb["cur"] is not None:
                    return O.embroidery_color(pal_emb["cur"], (i / (n_u - 1)), v * 3.0, tiles_v=2.0)
            return main_col
        idx = np.zeros((n_u, n_v), int)
        for i in range(n_u):
            for j in range(n_v):
                p = P[i, j]
                idx[i, j] = tail.add(p, tail_col(i, j), wf_n(p))
        for i in range(n_u - 1):
            for j in range(n_v - 1):
                tail.quad(idx[i, j], idx[i + 1, j], idx[i + 1, j + 1], idx[i, j + 1])


pal_emb = {"cur": None}


def add_hijab(mb, rig, main_col, face_shape: CH.HeadShape):
    """Head hood with a face opening + drape over the neck and shoulders."""
    hc = rig.head_center
    hs = rig.head_s
    wf_h = w1("head")
    wf_n = C.w_neck(rig)
    # ---- hood shell
    pb = mb.part("hijab")
    he = np.array([0.097 * hs, 0.128 * hs, 0.112 * hs])
    nu, nv = 76, 42
    th_max = 2.45
    P = np.zeros((nv, nu, 3))
    for j in range(nv):
        th = th_max * j / (nv - 1)
        for i in range(nu):
            ph = TAU * i / nu
            dx = math.sin(th) * math.cos(ph)
            dy = math.cos(th)
            dz = math.sin(th) * math.sin(ph)
            P[j, i] = hc + np.array([dx * he[0], dy * he[1], dz * he[2] + 0.002 * hs])
    idx = -np.ones((nv, nu), int)
    for j in range(nv):
        for i in range(nu):
            p = P[j, i]
            # face opening test (ellipse on the front)
            lx = (p[0] - hc[0]) / (0.071 * hs)
            ly = (p[1] - (hc[1] + 0.006 * hs)) / (0.098 * hs)
            inside = (p[2] > hc[2]) and (lx * lx + ly * ly < 1.0)
            if inside:
                continue
            wt = wf_n(p) if p[1] < hc[1] - 0.02 * hs else wf_h(p)
            idx[j, i] = pb.add(p, main_col, wt)
    for j in range(nv - 1):
        for i in range(nu):
            i2 = (i + 1) % nu
            a, b, c, d = idx[j, i], idx[j, i2], idx[j + 1, i2], idx[j + 1, i]
            if min(a, b, c, d) < 0:
                continue
            pb.quad(a, b, c, d)
    # ---- drape over neck & shoulders
    pb2 = mb.part("hijab_drape")
    rows = [(-0.085, 0.088, 0.104, -0.010), (-0.13, 0.115, 0.118, -0.012),
            (-0.18, 0.168, 0.135, -0.008), (-0.24, 0.198, 0.142, -0.004),
            (-0.30, 0.200, 0.140, 0.0), (-0.36, 0.196, 0.136, 0.0), (-0.40, 0.188, 0.132, 0.0)]
    rings = []
    for dy, rx, rz, zc in rows:
        rings.append({"y": hc[1] + dy * hs * (0.985 + 0.015), "rx": rx * hs, "rz": rz * hs,
                      "z": hc[2] + zc, "n": 36, "power": 2.1})
    mb.loft(pb2, rings, colr=main_col, wf=wf_n)
    # a front drape panel under the chin
    pb3 = mb.part("hijab_front")
    n_u, n_v = 9, 8
    P = np.zeros((n_u, n_v, 3))
    for i in range(n_u):
        u = i / (n_u - 1)
        for j in range(n_v):
            v = j / (n_v - 1)
            ang = math.radians(90 + (u - 0.5) * 96)
            y = hc[1] - 0.075 * hs - v * 0.16 * hs
            off = 0.010 + 0.012 * v
            rx = 0.105 + 0.06 * v
            rz = 0.112 + 0.06 * v
            P[i, j] = np.array([math.cos(ang) * rx * hs, y, hc[2] + math.sin(ang) * rz * hs + off])
    idx = np.zeros((n_u, n_v), int)
    for i in range(n_u):
        for j in range(n_v):
            p = P[i, j]
            idx[i, j] = pb3.add(p, main_col, wf_n(p))
    for i in range(n_u - 1):
        for j in range(n_v - 1):
            pb3.quad(idx[i, j], idx[i + 1, j], idx[i + 1, j + 1], idx[i, j + 1])


# ------------------------------------------------------------------ outfit: young men (suit)
def outfit_suit(mb, rig, spec):
    k = rig.k
    shoulder_f = spec["shoulder"]
    thobe_c = col(spec["thobe"])
    blazer_c = col(spec["blazer"])
    blazer_d = mixc(blazer_c, col("#000000"), 0.25)
    white = thobe_c
    wf_b = w_body(rig)

    thobe_shape = O.TorsoShape(rig, THOBE_ROWS, shoulder_f)
    O.add_torso_loft(mb, rig, thobe_shape, [0.10 * k, 0.18 * k, 0.30 * k, 0.42 * k, 0.55 * k,
                                            0.68 * k, 0.80 * k, 0.90 * k, 0.99 * k, 1.09 * k,
                                            1.17 * k, 1.24 * k, 1.31 * k, 1.38 * k, 1.43 * k,
                                            1.46 * k, 1.475 * k],
                     colr=thobe_c, wf=wf_b, n=36)
    # thobe hem cap
    pb = mb.part("thobe_hem")
    rx, rz, zc = thobe_shape.at(0.10 * k)
    cen = np.array([0.0, 0.10 * k, zc])
    cc = col("#FFFFFF") if spec["thobe"].upper() > "#B0B0B0" else mixc(thobe_c, col("#000000"), 0.25)
    ci = pb.add(cen, mixc(thobe_c, col("#000000"), 0.18), wf_b(cen))
    ids = [pb.add(thobe_shape.pt(0.10 * k, a), mixc(thobe_c, col("#000000"), 0.18), wf_b(thobe_shape.pt(0.10 * k, a)))
           for a in O.ang(0, 36, 0, 360)]
    for i in range(36):
        pb.tri(ci, ids[i], ids[(i + 1) % 36])
    # thobe collar
    pb = mb.part("collar")
    mb.loft(pb, [{"y": 1.44 * k, "rx": 0.068 * k, "rz": 0.070 * k, "n": 24, "power": 2.0},
                 {"y": 1.478 * k, "rx": 0.061 * k, "rz": 0.064 * k, "z": -0.004 * k, "n": 24, "power": 2.0}],
             colr=thobe_c, wf=C.w_neck(rig))
    # thobe placket + buttons on the chest (inside the open blazer)
    pb = mb.part("placket")
    zc0 = thobe_shape.front_z(0.0, 1.30 * k, 0.004 * k)
    mb.box(pb, (0.0, 1.26 * k, zc0), (0.026 * k, 0.30 * k, 0.008 * k), mixc(thobe_c, col("#000000"), 0.06), wf_b, 1, 4)
    for yy in (1.36, 1.30, 1.24, 1.18):
        zz = thobe_shape.front_z(0.0, yy * k, 0.010 * k)
        mb.ellipsoid(pb, (0.0, yy * k, zz), (0.007 * k, 0.007 * k, 0.004 * k), 8, 5, colr=col("#D8D2C2"), wf=wf_b)

    # blazer (open front)
    bl_shape = O.TorsoShape(rig, THOBE_ROWS, shoulder_f)
    pb = mb.part("blazer")
    ys = [0.93 * k, 1.00 * k, 1.08 * k, 1.16 * k, 1.24 * k, 1.31 * k, 1.38 * k, 1.43 * k, 1.46 * k]
    n = 40
    P = np.zeros((len(ys), n, 3))
    for i, y in enumerate(ys):
        for j in range(n):
            a = math.radians(90 + 16 + (360 - 32) * j / (n - 1))
            P[i, j] = bl_shape.pt(y, a, 0.022 * k)
    idx = np.zeros((len(ys), n), int)
    for i in range(len(ys)):
        for j in range(n):
            p = P[i, j]
            idx[i, j] = pb.add(p, blazer_c, wf_b(p))
    for i in range(len(ys) - 1):
        for j in range(n - 1):
            pb.quad(idx[i, j], idx[i, j + 1], idx[i + 1, j + 1], idx[i + 1, j])
    # lapels (two folded flaps)
    pb = mb.part("lapels")
    for sgn in (1, -1):
        n_u, n_v = 5, 6
        P = np.zeros((n_u, n_v, 3))
        for i in range(n_u):
            u = i / (n_u - 1)
            for j in range(n_v):
                v = j / (n_v - 1)
                y = lerp(1.44 * k, 1.22 * k, v)
                xin = sgn * (0.024 + 0.022 * v) * k
                xout = sgn * (0.098 - 0.055 * v) * k
                x = lerp(xin, xout, u)
                z = bl_shape.front_z(x, y, 0.030 * k) + 0.006 * k
                P[i, j] = np.array([x, y, z])
        idx = np.zeros((n_u, n_v), int)
        for i in range(n_u):
            for j in range(n_v):
                p = P[i, j]
                idx[i, j] = pb.add(p, blazer_d, wf_b(p))
        for i in range(n_u - 1):
            for j in range(n_v - 1):
                pb.quad(idx[i, j], idx[i + 1, j], idx[i + 1, j + 1], idx[i, j + 1])
    # buttons on the right-front panel
    pb = mb.part("buttons")
    for yy in (1.20, 1.10, 1.00):
        x = -0.070 * k
        z = bl_shape.front_z(x, yy * k, 0.022 * k) + 0.006 * k
        mb.ellipsoid(pb, (x, yy * k, z), (0.012 * k, 0.012 * k, 0.006 * k), 10, 5,
                     colr=col(spec.get("buttons", "#2A2018")), wf=wf_b)
    # blazer sleeves
    for s_ in ("L", "R"):
        O.add_sleeve(mb, rig, s_, {"r_shoulder": 0.066, "r_elbow": 0.056, "r_wrist": 0.047,
                                   "cuff": blazer_d, "cuff_ext": 0.008}, blazer_c)
        # white thobe cuff peeking out
        A_ = rig.P("upperarm" + s_)
        E_ = rig.P("forearm" + s_)
        W_ = rig.P("hand" + s_)
        af = (W_ - E_) / np.linalg.norm(W_ - E_)
        pb_c = mb.part("cuff" + s_)
        mb.sweep(pb_c, [W_ - af * 0.015 * k, W_ + af * 0.012 * k],
                 [(0.036 * k, 0.036 * k), (0.036 * k, 0.036 * k)], n=16, colr=thobe_c,
                 wf=w_arm(rig, s_), cap_start=False, cap_end=False)
    # shawl
    pal = O.embroidery_palette(base=spec["shawl_base"], red=spec["shawl_red"],
                               dark=spec["shawl_dark"], blue=spec["shawl_blue"], gold=spec["shawl_gold"])
    O.add_shawl(mb, rig, bl_shape, pal, wf_b, length_y=spec.get("shawl_len", 0.93))
    # janbiya + belt
    O.add_janbiya(mb, rig, bl_shape, {"gold": spec.get("gold", "#C89B45")})


# ------------------------------------------------------------------ outfit: woman (hijab + abaya)
def outfit_woman(mb, rig, spec):
    k = rig.k
    shoulder_f = spec["shoulder"]
    habit_c = col(spec["abaya"])
    wf_b = w_body(rig)
    shape = O.TorsoShape(rig, ABAYA_ROWS, shoulder_f)
    ys = [0.06 * k, 0.14 * k, 0.24 * k, 0.34 * k, 0.45 * k, 0.56 * k, 0.68 * k, 0.80 * k,
          0.90 * k, 0.99 * k, 1.08 * k, 1.16 * k, 1.24 * k, 1.31 * k, 1.38 * k, 1.44 * k,
          1.465 * k, 1.48 * k]
    O.add_torso_loft(mb, rig, shape, ys, colr=habit_c, wf=wf_b, n=40)
    # hem cap
    pb = mb.part("abaya_hem")
    cen = np.array([0.0, 0.06 * k, 0.0])
    ci = pb.add(cen, mixc(habit_c, col("#000000"), 0.3), wf_b(cen))
    ids = [pb.add(shape.pt(0.06 * k, a), mixc(habit_c, col("#000000"), 0.3), wf_b(shape.pt(0.06 * k, a)))
           for a in O.ang(0, 40, 0, 360)]
    for i in range(40):
        pb.tri(ci, ids[i], ids[(i + 1) % 40])
    # abaya sleeves: wide bell sleeves with patterned cuffs
    pal = O.embroidery_palette(base=spec["emb_base"], red=spec["emb_red"], dark=spec["emb_dark"],
                               blue=spec["emb_blue"], gold=spec["emb_gold"])
    for s_ in ("L", "R"):
        O.add_sleeve(mb, rig, s_, {"r_shoulder": 0.068, "r_elbow": 0.070, "r_wrist": 0.088,
                                   "cuff_ext": 0.018}, habit_c)
        # patterned cuff band
        E_ = rig.P("forearm" + s_)
        W_ = rig.P("hand" + s_)
        af = (W_ - E_) / np.linalg.norm(W_ - E_)
        pbc = mb.part("cuff" + s_)
        path_c = [W_ + af * (0.005 * k), W_ + af * (0.030 * k)]
        P = O._sweep_pts(path_c, [(0.091 * k, 0.091 * k), (0.091 * k, 0.091 * k)], 20,
                         ref=np.array([0.0, 0.0, 1.0]))
        idx = np.zeros((2, 20), int)
        for j in range(20):
            idx[0, j] = pbc.add(P[0, j], habit_c, w_arm(rig, s_)(P[0, j]))
        for j in range(20):
            cc = O.embroidery_color(pal, (j % 10) / 10.0, j / 20.0 * 4.0, tiles_v=1.0)
            idx[1, j] = pbc.add(P[1, j], cc, w_arm(rig, s_)(P[1, j]))
        for j in range(20):
            j2 = (j + 1) % 20
            pbc.quad(idx[0, j], idx[0, j2], idx[1, j2], idx[1, j])
    # embroidered front bands (centre + sides), running down the abaya front
    def band(x0, x1, y_top, y_bot, tiles=1.0, nu=5, ny=44):
        pb = mb.part("abaya_band")
        P = np.zeros((nu, ny, 3))
        for i in range(nu):
            u = i / (nu - 1)
            x = lerp(x0, x1, u) * k
            for j in range(ny):
                v = j / (ny - 1)
                y = lerp(y_top, y_bot, v) * k
                z = shape.front_z(x, y, 0.006 * k) + 0.002 * k
                P[i, j] = np.array([x, y, z])
        idx = np.zeros((nu, ny), int)
        for i in range(nu):
            for j in range(ny):
                p = P[i, j]
                cv = (1 - j / (ny - 1)) * (y_top - y_bot) / 0.075
                cc = O.embroidery_color(pal, i / (nu - 1), cv, tiles_v=tiles)
                idx[i, j] = pb.add(p, cc, wf_b(p))
        for i in range(nu - 1):
            for j in range(ny - 1):
                pb.quad(idx[i, j], idx[i, j + 1], idx[i + 1, j + 1], idx[i + 1, j])

    band(-0.034, 0.034, 1.33, 0.135, tiles=1.0, nu=7, ny=70)
    band(0.118, 0.142, 1.16, 0.135, tiles=0.8, nu=4, ny=56)
    band(-0.142, -0.118, 1.16, 0.135, tiles=0.8, nu=4, ny=56)
    # triangular motif near the hem
    pb = mb.part("abaya_tri")
    nu, nj = 9, 26
    P = np.zeros((nu, nj, 3))
    for j in range(nj):
        v = j / (nj - 1)
        y = lerp(0.135, 0.44, v) * k
        halfw = (1 - v) * 0.075 * k + 0.004 * k
        for i in range(nu):
            u = i / (nu - 1)
            x = (u - 0.5) * 2 * halfw
            z = shape.front_z(x, y, 0.006 * k) + 0.002 * k
            P[i, j] = np.array([x, y, z])
    idx = np.zeros((nu, nj), int)
    for i in range(nu):
        for j in range(nj):
            p = P[i, j]
            cv = (j / (nj - 1)) * 5.0
            cc = O.embroidery_color(pal, i / (nu - 1), cv, tiles_v=0.34)
            idx[i, j] = pb.add(p, cc, wf_b(p))
    for i in range(nu - 1):
        for j in range(nj - 1):
            pb.quad(idx[i, j], idx[i, j + 1], idx[i + 1, j + 1], idx[i + 1, j])
    # backpack
    pack_c = col(spec["pack"])
    strap_c = col("#8B6B4A")
    pb = mb.part("backpack")
    wf_p = w_fixed({"chest": 0.7, "spine": 0.3})
    mb.loft(pb, [
        {"y": 0.905 * k, "rx": 0.105 * k, "rz": 0.050 * k, "z": -0.170 * k, "n": 24, "power": 2.6},
        {"y": 0.95 * k, "rx": 0.125 * k, "rz": 0.064 * k, "z": -0.170 * k, "n": 24, "power": 2.6},
        {"y": 1.08 * k, "rx": 0.130 * k, "rz": 0.068 * k, "z": -0.172 * k, "n": 24, "power": 2.6},
        {"y": 1.22 * k, "rx": 0.126 * k, "rz": 0.064 * k, "z": -0.170 * k, "n": 24, "power": 2.6},
        {"y": 1.30 * k, "rx": 0.104 * k, "rz": 0.050 * k, "z": -0.165 * k, "n": 24, "power": 2.6},
        {"y": 1.325 * k, "rx": 0.070 * k, "rz": 0.032 * k, "z": -0.160 * k, "n": 24, "power": 2.6},
    ], colr=pack_c, wf=wf_p, cap_top=True, cap_bottom=True)
    # front pocket
    mb.box(pb, (0.0, 1.02 * k, -0.238 * k), (0.16 * k, 0.14 * k, 0.035 * k), mixc(pack_c, col("#000000"), 0.15), wf_p, 1, 1)
    # straps over the shoulders
    pb = mb.part("pack_straps")
    for sgn in (1, -1):
        nu_, nv_ = 3, 10
        P = np.zeros((nu_, nv_, 3))
        for i in range(nu_):
            u = i / (nu_ - 1)
            for j in range(nv_):
                v = j / (nv_ - 1)
                if v < 0.35:
                    # over the shoulder top
                    y = lerp(1.40, 1.455, v / 0.35) * k
                    z = lerp(-0.09, 0.06, v / 0.35) * k
                    x = (sgn * (0.075 + 0.025 * v / 0.35) + (u - 0.5) * 0.028) * k
                else:
                    t = (v - 0.35) / 0.65
                    x0, x1 = sgn * 0.10 * k, sgn * 0.115 * k
                    y = lerp(1.455, 1.20, t) * k
                    z = lerp(0.06, 0.145, math.sqrt(t)) * k
                    x = lerp(x0, x1, t) + (u - 0.5) * 0.028 * k
                P[i, j] = np.array([x, y, z])
        idx = np.zeros((nu_, nv_), int)
        for i in range(nu_):
            for j in range(nv_):
                p = P[i, j]
                idx[i, j] = pb.add(p, strap_c, wf_b(p))
        for i in range(nu_ - 1):
            for j in range(nv_ - 1):
                pb.quad(idx[i, j], idx[i + 1, j], idx[i + 1, j + 1], idx[i, j + 1])


# ------------------------------------------------------------------ outfit: vendor
def outfit_vendor(mb, rig, spec):
    k = rig.k
    shoulder_f = spec["shoulder"]
    thobe_c = col(spec["thobe"])
    vest_c = col(spec["vest"])
    wf_b = w_body(rig)
    shape = O.TorsoShape(rig, THOBE_ROWS, shoulder_f)
    ys = [0.10 * k, 0.18 * k, 0.30 * k, 0.42 * k, 0.55 * k, 0.68 * k, 0.80 * k, 0.90 * k,
          0.99 * k, 1.09 * k, 1.17 * k, 1.24 * k, 1.31 * k, 1.38 * k, 1.43 * k, 1.46 * k, 1.475 * k]
    O.add_torso_loft(mb, rig, shape, ys, colr=thobe_c, wf=wf_b, n=36)
    # hem cap
    pb = mb.part("thobe_hem")
    cen = np.array([0.0, 0.10 * k, 0.0])
    ci = pb.add(cen, mixc(thobe_c, col("#000000"), 0.18), wf_b(cen))
    ids = [pb.add(shape.pt(0.10 * k, a), mixc(thobe_c, col("#000000"), 0.18), wf_b(shape.pt(0.10 * k, a)))
           for a in O.ang(0, 36, 0, 360)]
    for i in range(36):
        pb.tri(ci, ids[i], ids[(i + 1) % 36])
    # collar (open, V)
    pb = mb.part("collar")
    mb.loft(pb, [{"y": 1.44 * k, "rx": 0.066 * k, "rz": 0.068 * k, "n": 24, "power": 2.0},
                 {"y": 1.476 * k, "rx": 0.059 * k, "rz": 0.062 * k, "z": -0.004 * k, "n": 24, "power": 2.0}],
             colr=thobe_c, wf=C.w_neck(rig))
    # sleeves (rolled at the forearm: cuffs show skin below)
    for s_ in ("L", "R"):
        O.add_sleeve(mb, rig, s_, {"r_shoulder": 0.064, "r_elbow": 0.056, "r_wrist": 0.052,
                                   "cuff": mixc(thobe_c, col("#000000"), 0.12), "cuff_ext": 0.008}, thobe_c)
    # waistcoat / vest (open front)
    pb = mb.part("vest")
    ys_v = [0.97 * k, 1.04 * k, 1.11 * k, 1.18 * k, 1.25 * k, 1.32 * k, 1.39 * k, 1.44 * k]
    n = 34
    P = np.zeros((len(ys_v), n, 3))
    for i, y in enumerate(ys_v):
        for j in range(n):
            a = math.radians(90 + 17 + (360 - 34) * j / (n - 1))
            P[i, j] = shape.pt(y, a, 0.024 * k)
    idx = np.zeros((len(ys_v), n), int)
    for i in range(len(ys_v)):
        for j in range(n):
            p = P[i, j]
            idx[i, j] = pb.add(p, vest_c, wf_b(p))
    for i in range(len(ys_v) - 1):
        for j in range(n - 1):
            pb.quad(idx[i, j], idx[i, j + 1], idx[i + 1, j + 1], idx[i + 1, j])
    # vest buttons
    pb = mb.part("vest_buttons")
    for yy in (1.26, 1.18, 1.10, 1.02):
        x = 0.045 * k
        z = shape.front_z(x, yy * k, 0.028 * k)
        mb.ellipsoid(pb, (x, yy * k, z), (0.009 * k, 0.009 * k, 0.005 * k), 8, 5,
                     colr=col("#2B2118"), wf=wf_b)


def add_crate(mb, rig, spec):
    """Wooden fruit crate held in front of the belly (rigid to spine)."""
    k = rig.k
    wf_p = w_fixed({"spine": 1.0})
    cx, cy, cz = 0.0, 1.00 * k, 0.285 * k
    hx, hy, hz = 0.175 * k, 0.105 * k, 0.130 * k
    light = col("#B48C5E")
    mid = col("#936C45")
    dark = col("#5C4128")
    pb = mb.part("crate")
    # 4 walls built as grids with plank rows
    def wall(p00, uvec, vvec, nu, nv, flip=False):
        P = np.zeros((nu, nv, 3))
        for i in range(nu):
            for j in range(nv):
                P[i, j] = p00 + uvec * (i / (nu - 1)) + vvec * (j / (nv - 1))
        def cell_col(i, j):
            if j == 0 or j == nv - 2 or i == 0 or i == nu - 2:
                return dark
            if (j % 3) == 2:
                return dark
            return light if ((i // 3) + (j // 3)) % 2 == 0 else mid
        pb.cells(P, cell_col, wf_p, flip=flip)

    wall(np.array([cx - hx, cy - hy, cz + hz]), np.array([2 * hx, 0, 0]), np.array([0, 2 * hy, 0]), 9, 9)
    wall(np.array([cx + hx, cy - hy, cz - hz]), np.array([-2 * hx, 0, 0]), np.array([0, 2 * hy, 0]), 9, 9)
    wall(np.array([cx + hx, cy - hy, cz + hz]), np.array([0, 0, -2 * hz]), np.array([0, 2 * hy, 0]), 8, 9)
    wall(np.array([cx - hx, cy - hy, cz - hz]), np.array([0, 0, 2 * hz]), np.array([0, 2 * hy, 0]), 8, 9)
    # top rim + inner dark
    mb.box(pb, (cx, cy + hy - 0.006 * k, cz), (2 * hx, 0.012 * k, 2 * hz), dark, wf_p, 1, 1)
    # fruits
    fruits = [("#B6382B", 0.049), ("#E1C64A", 0.046), ("#8FAE4B", 0.045), ("#DD8A36", 0.047)]
    positions = [(-0.105, 0.02, 1.105), (0.0, 0.03, 1.115), (0.105, 0.02, 1.105),
                 (-0.06, 0.06, 1.155), (0.065, 0.07, 1.16), (0.0, -0.07, 1.10),
                 (-0.10, -0.05, 1.12), (0.10, -0.05, 1.12)]
    for idx_f, (fx, fz, fy) in enumerate(positions):
        c_hex, r = fruits[idx_f % len(fruits)]
        cc = col(c_hex)
        cen = np.array([cx + fx * k, fy * k, cz + fz * k])
        mb.ellipsoid(pb, cen, (r * k, r * k * 0.95, r * k), 12, 8, colr=cc, wf=wf_p)
        # highlight / stem
        mb.ellipsoid(pb, cen + np.array([0, r * 0.95 * k, 0]), (0.006 * k, 0.006 * k, 0.006 * k), 6, 4,
                     colr=mixc(cc, col("#000000"), 0.5), wf=wf_p)


# ------------------------------------------------------------------ outfit: uniform shirt + vest + trousers
def add_uniform_base(mb, rig, spec, shirt_c, trouser_c, wf_b, camo=None):
    k = rig.k
    shoulder_f = spec["shoulder"]
    shape = O.TorsoShape(rig, SHIRT_ROWS, shoulder_f)
    # shirt torso (tucked under the belt)
    ys = [0.99 * k, 1.04 * k, 1.10 * k, 1.17 * k, 1.24 * k, 1.31 * k, 1.38 * k, 1.42 * k,
          1.455 * k, 1.475 * k, 1.486 * k]
    if camo:
        pb = mb.part("shirt")
        n = 36
        P = np.zeros((len(ys), n, 3))
        for i, y in enumerate(ys):
            for j in range(n):
                P[i, j] = shape.pt(y, TAU * j / n, 0.0)
        pb.cells(P, lambda i, j: camo(i, j), wf_b, flip=False, close_j=True)
        # close the ring seam by adding one more column of cells
    else:
        O.add_torso_loft(mb, rig, shape, ys, colr=shirt_c, wf=wf_b, n=36)
    # collar
    pb = mb.part("collar")
    mb.loft(pb, [{"y": 1.44 * k, "rx": 0.066 * k, "rz": 0.068 * k, "n": 24, "power": 2.0},
                 {"y": 1.476 * k, "rx": 0.059 * k, "rz": 0.062 * k, "z": -0.004 * k, "n": 24, "power": 2.0}],
             colr=shirt_c, wf=C.w_neck(rig))
    # sleeves
    for s_ in ("L", "R"):
        if camo:
            O.add_sleeve(mb, rig, s_, {"r_shoulder": 0.062, "r_elbow": 0.054, "r_wrist": 0.043},
                         lambda i, j, p, s_=s_: camo(i, j))
        else:
            O.add_sleeve(mb, rig, s_, {"r_shoulder": 0.061, "r_elbow": 0.053, "r_wrist": 0.042,
                                       "cuff": mixc(shirt_c, col("#000000"), 0.15), "cuff_ext": 0.006}, shirt_c)
    # pelvis / waist (trousers top)
    pb = mb.part("waist")
    ws = O.TorsoShape(rig, [(0.765, 0.168, 0.092, 0.0), (0.81, 0.175, 0.106, 0.0), (0.87, 0.180, 0.116, 0.0),
                            (0.93, 0.180, 0.121, 0.0), (0.99, 0.176, 0.118, 0.0), (1.06, 0.172, 0.114, 0.0),
                            (1.12, 0.166, 0.110, 0.0)], shoulder_f)
    if camo:
        Pw = np.array([[ws.pt(y * k, TAU * j / 36, 0.0) for j in range(36)]
                       for y in (0.765, 0.80, 0.84, 0.88, 0.92, 0.96, 1.00, 1.04, 1.08, 1.12)])
        pb.cells(Pw, lambda i, j: camo(i + 2, j + 5), wf_b, close_j=True)
    else:
        O.add_torso_loft(mb, rig, ws, [0.77 * k, 0.81 * k, 0.87 * k, 0.93 * k, 0.99 * k, 1.05 * k, 1.10 * k],
                         colr=trouser_c, wf=wf_b, n=36)
    # crotch cap (dark) to close the waist from below
    pbw = mb.part("waist_cap")
    cen = np.array([0.0, 0.77 * k, 0.0])
    cc_dark = mixc(trouser_c, col("#000000"), 0.35)
    ci = pbw.add(cen, cc_dark, wf_b(cen))
    ids = [pbw.add(ws.pt(0.77 * k, a), cc_dark, wf_b(ws.pt(0.77 * k, a))) for a in O.ang(0, 36, 0, 360)]
    for i in range(36):
        pbw.tri(ci, ids[i], ids[(i + 1) % 36])
    # belt
    pb = mb.part("belt")
    mb.loft(pb, [
        {"y": 1.005 * k, "rx": 0.180 * k * shoulder_f, "rz": 0.124 * k, "n": 36, "power": 2.2},
        {"y": 1.045 * k, "rx": 0.178 * k * shoulder_f, "rz": 0.122 * k, "n": 36, "power": 2.2},
    ], colr=col("#17171A"), wf=wf_b)
    zf = shape.front_z(0.0, 1.025 * k, 0.012 * k)
    mb.box(pb, (0.0, 1.025 * k, zf + 0.008 * k), (0.045 * k, 0.036 * k, 0.010 * k), col("#B8B4AC"), wf_b, 1, 1)


def outfit_driver(mb, rig, spec):
    k = rig.k
    wf_b = w_body(rig)
    shirt_c = col(spec["shirt"])
    trouser_c = col(spec["trousers"])
    add_uniform_base(mb, rig, spec, shirt_c, trouser_c, wf_b)
    for s_, sg in (("L", 1.0), ("R", -1.0)):
        O.add_trousers(mb, rig, s_, trouser_c, radii=(0.080, 0.070, 0.060))
    # tie
    pb = mb.part("tie")
    shape = O.TorsoShape(rig, SHIRT_ROWS, spec["shoulder"])
    tie_c = col(spec["tie"])
    n_v = 10
    P = np.zeros((3, n_v, 3))
    for j in range(n_v):
        v = j / (n_v - 1)
        y = lerp(1.415, 1.10, v) * k
        halfw = (0.020 + 0.020 * v) * k
        for i in range(3):
            x = (i - 1) * halfw
            z = shape.front_z(x, y, 0.010 * k) + 0.004 * k
            P[i, j] = np.array([x, y, z])
    idx = np.zeros((3, n_v), int)
    for i in range(3):
        for j in range(n_v):
            p = P[i, j]
            idx[i, j] = pb.add(p, tie_c, wf_b(p))
    for i in range(2):
        for j in range(n_v - 1):
            pb.quad(idx[i, j], idx[i + 1, j], idx[i + 1, j + 1], idx[i, j + 1])
    # tie knot
    mb.ellipsoid(pb, (0.0, 1.43 * k, shape.front_z(0.0, 1.43 * k, 0.014 * k)), (0.018 * k, 0.018 * k, 0.012 * k),
                 10, 6, colr=tie_c, wf=wf_b)
    # chest badge (small bus patch)
    mb.box(pb, (0.105 * k, 1.32 * k, shape.front_z(0.105 * k, 1.32 * k, 0.008 * k)),
           (0.050 * k, 0.026 * k, 0.006 * k), col("#1C2337"), wf_b, 1, 1)
    # cap
    add_cap(mb, rig, "driver", col(spec["cap"]), col("#11131C"), col("#0E1016"), col(spec["gold"]))


def outfit_soldier(mb, rig, spec):
    k = rig.k
    wf_b = w_body(rig)
    pal = [col("#6E7448"), col("#3F4526"), col("#8A7A4E"), col("#5A4A2E"), col("#4E5A34")]

    def _h(i, j):
        v = math.sin(i * 12.9898 + j * 78.233 + 1.3) * 43758.5453
        return v - math.floor(v)

    def camo(i, j):
        ic, jc = i // 2, j // 2
        h = _h(ic, jc)
        h2 = _h(ic // 2 + 7, jc // 2 + 3)
        if h2 > 0.62:
            h = (h + 0.45) % 1.0
        return pal[int(h * 4.999) % 5]

    add_uniform_base(mb, rig, spec, pal[0], pal[1], wf_b, camo=camo)
    for s_ in ("L", "R"):
        O.add_trousers(mb, rig, s_, camo, radii=(0.083, 0.074, 0.064), camo=True, y_bottom=0.13)
    # tactical vest
    shirt_shape = O.TorsoShape(rig, SHIRT_ROWS, spec["shoulder"])
    vest_c = col("#434A2A")
    vest_d = col("#343A20")
    pb = mb.part("vest")
    ys_v = [1.00 * k, 1.07 * k, 1.14 * k, 1.21 * k, 1.28 * k, 1.34 * k, 1.40 * k, 1.44 * k]
    n = 36
    P = np.zeros((len(ys_v), n, 3))
    for i, y in enumerate(ys_v):
        for j in range(n):
            P[i, j] = shirt_shape.pt(y, TAU * j / n, 0.028 * k)
    idx = np.zeros((len(ys_v), n), int)
    for i in range(len(ys_v)):
        for j in range(n):
            p = P[i, j]
            idx[i, j] = pb.add(p, vest_c, wf_b(p))
    for i in range(len(ys_v) - 1):
        for j in range(n):
            j2 = (j + 1) % n
            pb.quad(idx[i, j], idx[i, j2], idx[i + 1, j2], idx[i + 1, j])
    # front pouches
    for (px, py, w, hh) in [(-0.085, 1.075, 0.085, 0.11), (0.0, 1.07, 0.095, 0.12),
                            (0.088, 1.075, 0.085, 0.11), (-0.055, 1.22, 0.08, 0.075),
                            (0.06, 1.22, 0.08, 0.075)]:
        z = shirt_shape.front_z(px * k, py * k, 0.030 * k) + 0.022 * k
        mb.box(pb, (px * k, py * k, z), (w * k, hh * k, 0.045 * k), vest_d, wf_b, 1, 1)
        mb.box(pb, (px * k, (py + hh * 0.32) * k, z + 0.004 * k), (w * 0.92 * k, 0.018 * k, 0.050 * k),
               mixc(vest_c, col("#000000"), 0.08), wf_b, 1, 1)
    # shoulder straps (olive)
    for sgn in (1, -1):
        mb.box(pb, (sgn * 0.13 * k, 1.445 * k, 0.0), (0.07 * k, 0.014 * k, 0.09 * k), vest_d, wf_b, 1, 1)
    # flag patch on the left sleeve
    arm = rig.P("upperarmL")
    mb.box(pb, (arm[0] + 0.062 * k, arm[1] - 0.06 * k, 0.005), (0.008 * k, 0.035 * k, 0.050 * k),
           col("#B3282A"), w_arm(rig, "L"), 1, 1)
    mb.box(pb, (arm[0] + 0.064 * k, arm[1] - 0.06 * k, 0.005), (0.008 * k, 0.013 * k, 0.050 * k),
           col("#F0EDE6"), w_arm(rig, "L"), 1, 1)
    mb.box(pb, (arm[0] + 0.064 * k, arm[1] - 0.072 * k, 0.005), (0.008 * k, 0.012 * k, 0.050 * k),
           col("#17171A"), w_arm(rig, "L"), 1, 1)
    # beret
    add_cap(mb, rig, "beret", col(spec["beret"]), col("#2A0D12"), col("#2A0D12"), col(spec["gold"]))


def outfit_officer(mb, rig, spec):
    k = rig.k
    wf_b = w_body(rig)
    shirt_c = col(spec["shirt"])
    trouser_c = col(spec["trousers"])
    add_uniform_base(mb, rig, spec, shirt_c, trouser_c, wf_b)
    for s_ in ("L", "R"):
        O.add_trousers(mb, rig, s_, trouser_c, radii=(0.080, 0.070, 0.060))
    shape = O.TorsoShape(rig, SHIRT_ROWS, spec["shoulder"])
    # hi-vis vest: closed shell + reflective bands
    hi = col(spec["hivis"])
    refl = col("#D5D8D4")
    dark = col("#26292E")
    pb = mb.part("hivis")
    ys_v = [0.98 * k, 1.05 * k, 1.12 * k, 1.19 * k, 1.26 * k, 1.33 * k, 1.40 * k, 1.44 * k]
    n = 36
    P = np.zeros((len(ys_v), n, 3))
    for i, y in enumerate(ys_v):
        for j in range(n):
            P[i, j] = shape.pt(y, TAU * j / n, 0.020 * k)
    idx = np.zeros((len(ys_v), n), int)
    for i in range(len(ys_v)):
        for j in range(n):
            p = P[i, j]
            idx[i, j] = pb.add(p, hi, wf_b(p))
    for i in range(len(ys_v) - 1):
        for j in range(n):
            j2 = (j + 1) % n
            pb.quad(idx[i, j], idx[i, j2], idx[i + 1, j2], idx[i + 1, j])
    # reflective horizontal bands (rings): build two narrow bands
    for yb in (1.10, 1.235):
        pbb = mb.part("hivis_band")
        mb.loft(pbb, [
            {"y": (yb - 0.022) * k, "rx": 0.186 * k * spec["shoulder"] * 0.0 + 0.0, "rz": 0, "n": 4},
        ], colr=refl, wf=wf_b) if False else None
        n = 36
        P = np.zeros((2, n, 3))
        for j in range(n):
            P[0, j] = shape.pt((yb - 0.022) * k, TAU * j / n, 0.024 * k)
            P[1, j] = shape.pt((yb + 0.022) * k, TAU * j / n, 0.024 * k)
        idx2 = np.zeros((2, n), int)
        for i2 in range(2):
            for j in range(n):
                p = P[i2, j]
                idx2[i2, j] = pbb.add(p, refl, wf_b(p))
        for j in range(n):
            j2 = (j + 1) % n
            pbb.quad(idx2[0, j], idx2[0, j2], idx2[1, j2], idx2[1, j])
    # vertical front reflective strips
    for xs in (-0.085, 0.085):
        pbb = mb.part("hivis_vstrip")
        nv_ = 12
        P = np.zeros((2, nv_, 3))
        for j in range(nv_):
            y = lerp(0.99, 1.43, j / (nv_ - 1)) * k
            for i2, dx in enumerate((-0.012, 0.012)):
                x = (xs + dx) * k
                P[i2, j] = np.array([x, y, shape.front_z(x, y, 0.025 * k)])
        idx2 = np.zeros((2, nv_), int)
        for i2 in range(2):
            for j in range(nv_):
                p = P[i2, j]
                idx2[i2, j] = pbb.add(p, refl, wf_b(p))
        for j in range(nv_ - 1):
            pbb.quad(idx2[0, j], idx2[0, j + 1], idx2[1, j + 1], idx2[1, j])
    # front zip / trim line
    pbb = mb.part("hivis_zip")
    nv_ = 12
    P = np.zeros((2, nv_, 3))
    for j in range(nv_):
        y = lerp(0.98, 1.44, j / (nv_ - 1)) * k
        for i2, dx in enumerate((-0.006, 0.006)):
            x = dx * k
            P[i2, j] = np.array([x, y, shape.front_z(x, y, 0.027 * k)])
    idx2 = np.zeros((2, nv_), int)
    for i2 in range(2):
        for j in range(nv_):
            p = P[i2, j]
            idx2[i2, j] = pbb.add(p, dark, wf_b(p))
    for j in range(nv_ - 1):
        pbb.quad(idx2[0, j], idx2[0, j + 1], idx2[1, j + 1], idx2[1, j])
    # radio on the left shoulder
    pbb = mb.part("radio")
    rx_, ry_ = 0.125 * k, 1.385 * k
    rz_ = shape.front_z(rx_, ry_, 0.030 * k) + 0.012 * k
    mb.box(pbb, (rx_, ry_, rz_), (0.045 * k, 0.075 * k, 0.030 * k), col("#17181C"), wf_b, 1, 1)
    mb.box(pbb, (rx_ + 0.014 * k, ry_ + 0.060 * k, rz_ - 0.004 * k), (0.008 * k, 0.055 * k, 0.008 * k),
           col("#0D0E10"), wf_b, 1, 1)
    # belt pouch
    mb.box(pbb, (-0.15 * k, 0.99 * k, 0.03 * k), (0.05 * k, 0.09 * k, 0.06 * k), col("#141519"), wf_b, 1, 1)
    # cap (white)
    add_cap(mb, rig, "officer", col(spec["cap"]), col("#1A1E2A"), col("#13161E"), col(spec["gold"]))


# ------------------------------------------------------------------ character specs
def face_base(**kw):
    d = {
        "skin": col("#C68B63"), "hair": "#1E1611", "hair_style": "wavy", "beard": "stubble",
        "brow_col": "#241A14", "brow_thick": 1.0, "brow_arch": 1.0, "smile": 0.45,
        "lip_col": "#9C6052", "eye_col": "#4A2E18", "hs": 1.0, "jaw_w": 1.0, "cheek_w": 1.0,
        "ears": True,
    }
    d.update(kw)
    return d


CHARACTERS = [
    {
        "id": "01", "name": "Young Man — Brown Blazer", "slug": "01-young-man-brown-blazer",
        "height": 1.76, "shoulder": 1.00, "hipw": 1.0, "head_s": 1.0, "outfit": "suit", "shoe": "sandals",
        "face": face_base(skin=col("#C68B63"), hair_style="curly", hair="#221812", beard="stubble",
                          brow_thick=1.08, smile=0.5, lip_col="#9A5C4E"),
        "thobe": "#F2EFE8", "blazer": "#4A3323", "buttons": "#30241A",
        "shawl_base": "#E8DCC1", "shawl_red": "#8E2C2A", "shawl_dark": "#2B201C",
        "shawl_blue": "#7A2F2C", "shawl_gold": "#B98B3E", "gold": "#C89B45",
    },
    {
        "id": "02", "name": "Young Man — Navy Blazer", "slug": "02-young-man-navy-blazer",
        "height": 1.74, "shoulder": 1.02, "hipw": 0.98, "head_s": 1.0, "outfit": "suit", "shoe": "sandals",
        "face": face_base(skin=col("#C8926A"), hair_style="wavy", hair="#1C1410", beard="stubble",
                          brow_thick=1.0, smile=0.4, lip_col="#9C5E50"),
        "thobe": "#EDE6D6", "blazer": "#1F2C48", "buttons": "#C9A345",
        "shawl_base": "#E9DDC3", "shawl_red": "#962E2B", "shawl_dark": "#232636",
        "shawl_blue": "#2E3F6B", "shawl_gold": "#B98B3E", "gold": "#C89B45",
    },
    {
        "id": "03", "name": "Young Man — Grey Blazer", "slug": "03-young-man-grey-blazer",
        "height": 1.78, "shoulder": 1.03, "hipw": 0.99, "head_s": 1.0, "outfit": "suit", "shoe": "sandals",
        "face": face_base(skin=col("#B87E55"), hair_style="wavy", hair="#191410", beard="goatee",
                          brow_thick=1.05, smile=0.35, lip_col="#96594C"),
        "thobe": "#34343B", "blazer": "#6E6F74", "buttons": "#26252A",
        "shawl_base": "#E4D7BC", "shawl_red": "#8C2B29", "shawl_dark": "#26202A",
        "shawl_blue": "#2C3560", "shawl_gold": "#B98B3E", "gold": "#C89B45",
    },
    {
        "id": "04", "name": "Woman — Hijab & Abaya", "slug": "04-woman-hijab-abaya",
        "height": 1.63, "shoulder": 0.88, "hipw": 1.04, "head_s": 0.95, "outfit": "woman", "shoe": "sneaker",
        "face": face_base(skin=col("#D8A27F"), hair="#1A1210", hair_style="none", beard="none",
                          brow_col="#241A14", brow_thick=0.62, brow_arch=1.35, smile=0.55,
                          lip_col="#B2605A", eye_col="#4B2E1A", jaw_w=0.88, cheek_w=0.95,
                          ears=False, hs=1.0, nose_scale=0.82, lip_full=1.35),
        "abaya": "#17171B", "emb_base": "#D9C9AC", "emb_red": "#8E3430", "emb_dark": "#2A1E1A",
        "emb_blue": "#313850", "emb_gold": "#B08A45", "hijab": "#151518", "pack": "#BFA57D",
    },
    {
        "id": "05", "name": "Vendor — Fruit Seller", "slug": "05-vendor-fruit-seller",
        "height": 1.70, "shoulder": 0.99, "hipw": 1.0, "head_s": 1.0, "outfit": "vendor", "shoe": "sandals",
        "face": face_base(skin=col("#BC8358"), hair_style="none", hair="#1E1611", beard="mustache",
                          brow_thick=1.1, smile=0.4, lip_col="#965A4C"),
        "thobe": "#E7DCC4", "vest": "#5A3B28", "turban": "#E7DCC4", "turban_band": "#B39A6C",
        "arms": "carry",
    },
    {
        "id": "06", "name": "Bus Driver", "slug": "06-bus-driver",
        "height": 1.76, "shoulder": 1.00, "hipw": 1.0, "head_s": 1.0, "outfit": "driver", "shoe": "shoe",
        "face": face_base(skin=col("#C68C63"), hair_style="short", hair="#201812", beard="stubble",
                          brow_thick=1.05, smile=0.45, lip_col="#9A5C4E"),
        "shirt": "#9BB7DC", "trousers": "#1C2337", "tie": "#182240", "cap": "#1B2440", "gold": "#C8A14A",
    },
    {
        "id": "07", "name": "Soldier", "slug": "07-soldier",
        "height": 1.78, "shoulder": 1.05, "hipw": 1.0, "head_s": 1.0, "outfit": "soldier", "shoe": "boot",
        "face": face_base(skin=col("#BC825A"), hair_style="short", hair="#1C1510", beard="stubble",
                          brow_thick=1.1, smile=0.3, lip_col="#95594B"),
        "vest": "#4B5030", "beret": "#6E1F2A", "gold": "#C8A14A",
    },
    {
        "id": "08", "name": "Traffic Officer", "slug": "08-traffic-officer",
        "height": 1.75, "shoulder": 1.01, "hipw": 1.0, "head_s": 1.0, "outfit": "officer", "shoe": "shoe",
        "face": face_base(skin=col("#C48A62"), hair_style="short", hair="#1E1612", beard="mustache",
                          brow_thick=1.08, smile=0.45, lip_col="#9A5C4E"),
        "shirt": "#A9C4E4", "trousers": "#1C2337", "hivis": "#D3E24F", "cap": "#F2F0EA", "gold": "#C8A14A",
    },
]


# ------------------------------------------------------------------ assembly
def build_one(spec, out_dir):
    rig = C.Rig(height=spec["height"], shoulder=spec["shoulder"], hipw=spec["hipw"],
                head_s=spec["head_s"])
    mb = C.MeshBuilder(rig)
    # head + hands + feet
    CH.add_head(mb, rig, spec["face"])
    for s in ("L", "R"):
        CH.add_hand(mb, rig, s, spec["face"])
        O.add_foot(mb, rig, s, spec["shoe"], spec["face"])
    outfit = spec["outfit"]
    if outfit == "suit":
        outfit_suit(mb, rig, spec)
    elif outfit == "woman":
        outfit_woman(mb, rig, spec)
        add_hijab(mb, rig, col(spec["hijab"]), None)
    elif outfit == "vendor":
        pal_emb["cur"] = O.embroidery_palette(base=spec["turban"], red="#9E3A34", dark="#2A1E1A",
                                              blue="#323A55", gold="#C69B45")
        outfit_vendor(mb, rig, spec)
        add_cap(mb, rig, "turban", col(spec["turban"]), col(spec["turban_band"]), None, None)
        add_crate(mb, rig, spec)
    elif outfit == "driver":
        outfit_driver(mb, rig, spec)
    elif outfit == "soldier":
        outfit_soldier(mb, rig, spec)
    elif outfit == "officer":
        outfit_officer(mb, rig, spec)

    parts = [p.finish() for p in mb.parts if len(p.f) > 0]
    # sole points for ground solve
    idx_f = {b: i for i, b in enumerate(C.BONE_NAMES)}
    sole = {}
    for side in ("L", "R"):
        fi, ti = idx_f["foot" + side], idx_f["toe" + side]
        pts = []
        for p in parts:
            J, W = p["J"], p["W"]
            wsum = np.where(J == fi, W, 0).sum(axis=1) + np.where(J == ti, W, 0).sum(axis=1)
            sel = np.where(wsum > 0.5)[0]
            if len(sel):
                pts.append(p["V"][sel] - rig.P("foot" + side))
        sole[side] = np.concatenate(pts)
    poser = A.Poser(rig, sole)
    opts = {"arms": spec.get("arms", "free")}
    clips = A.build_clips(poser, opts)
    if poser.clamped:
        print(f"  [warn] {spec['id']} leg IK clamped {poser.clamped} times")
    fname = spec["slug"] + ".glb"
    path = os.path.join(out_dir, fname)
    stats = A.export_character(path, spec["name"], rig, parts, clips)
    stats["id"] = spec["id"]
    stats["slug"] = spec["slug"]
    stats["outfit"] = outfit
    stats["arm_mode"] = opts["arms"]
    stats["height"] = spec["height"]
    stats["parts"] = len(parts)
    return stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--out", default=DEFAULT_OUT)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    only = [s.strip() for s in args.only.split(",") if s.strip()]
    out = []
    for spec in CHARACTERS:
        if only and spec["id"] not in only:
            continue
        print(f"building {spec['id']} {spec['name']} ...", flush=True)
        st = build_one(spec, args.out)
        print(f"  -> {st['file']}  {st['bytes']} B  {st['triangles']} tris  {st['vertices']} verts  "
              f"bbox y {st['bbox']['min'][1]:.3f}..{st['bbox']['max'][1]:.3f}")
        out.append(st)
    man_path = os.path.join(args.out, "manifest.json")
    prev = []
    if os.path.exists(man_path):
        try:
            prev = json.load(open(man_path)).get("characters", [])
        except Exception:
            prev = []
    by_id = {c["id"]: c for c in prev}
    for c in out:
        by_id[c["id"]] = c
    chars = [by_id[k] for k in sorted(by_id)]
    json.dump({"project": "SANAA-006", "roster": "Yemeni-attire characters",
               "front": "+Z", "up": "+Y", "units": "metres",
               "characters": chars}, open(man_path, "w"), indent=2, ensure_ascii=False)
    print("manifest:", man_path)


if __name__ == "__main__":
    main()
