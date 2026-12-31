"""SANAA-006 — pose solver (FK + analytic leg/arm IK), clip authoring and GLB export."""
import hashlib
import json
import math

import numpy as np

import charlib as C
from charlib import (TAU, X, Y, Z, qaxis, qmul, qnorm, qconj, q2m, m2q,
                     qrot_between, qeuler, smoothstep, lerp, BONE_NAMES,
                     BONE_PARENT, SKELETON)
import glbio


def slerp_q(q0, q1, u):
    q0 = qnorm(q0)
    q1 = qnorm(q1)
    d = float(np.dot(q0, q1))
    if d < 0:
        q1 = -q1
        d = -d
    if d > 0.9995:
        return qnorm(q0 * (1 - u) + q1 * u)
    th = math.acos(min(1.0, max(-1.0, d)))
    st = math.sin(th)
    return qnorm(math.sin((1 - u) * th) / st * q0 + math.sin(u * th) / st * q1)


class Poser:
    def __init__(self, rig, sole_pts):
        """sole_pts: dict side -> (N,3) sole vertex offsets relative to ankle rest."""
        self.rig = rig
        self.sole = {s: np.asarray(p, float) for s, p in sole_pts.items()}
        self.L1 = {}
        self.L2 = {}
        self.a_hat = {}
        self.b_hat = {}
        for s in ("L", "R"):
            Hh, K, A = rig.P("thigh" + s), rig.P("shin" + s), rig.P("foot" + s)
            self.L1[s] = float(np.linalg.norm(K - Hh))
            self.L2[s] = float(np.linalg.norm(A - K))
            self.a_hat[s] = (K - Hh) / self.L1[s]
            self.b_hat[s] = (A - K) / self.L2[s]
        self.Lmax = {s: self.L1[s] + self.L2[s] - 0.0012 for s in ("L", "R")}
        self.clamped = 0

    # ------------------------------------------------------------ helpers
    def min_sole(self, R, side):
        p = self.sole[side]
        return float(np.min(p @ R[1, :]))

    def fk_chain(self, q, hips_pos, name):
        """World rotation & position of a bone given local quats (dict)."""
        chain = []
        n = name
        while n is not None:
            chain.append(n)
            n = BONE_PARENT[n]
        chain.reverse()
        R = np.eye(3)
        P = np.zeros(3)
        prev = None
        for b in chain:
            rest = self.rig.P(b)
            if prev is None:
                P = P + rest
            else:
                P = P + R @ (rest - self.rig.P(prev))
            qb = q.get(b, np.array([0.0, 0.0, 0.0, 1.0]))
            if b == "hips":
                P = np.asarray(hips_pos, float).copy()
            R = R @ q2m(qb)
            prev = b
        return R, P

    # ------------------------------------------------------------ solve
    def solve(self, spec):
        rig = self.rig
        q = {}
        hips_pos = np.array([spec.get("hx", rig.P("hips")[0]),
                             spec.get("hy", rig.P("hips")[1]),
                             spec.get("hz", rig.P("hips")[2])], float)
        q["root"] = np.array([0.0, 0.0, 0.0, 1.0])
        q["hips"] = qeuler(spec.get("hpitch", 0.0), spec.get("hyaw", 0.0), spec.get("hroll", 0.0))
        R_hips = q2m(q["hips"])
        q["spine"] = qeuler(spec.get("sp", 0.0), spec.get("sy", 0.0), spec.get("sr", 0.0))
        q["chest"] = qeuler(spec.get("cp", 0.0), spec.get("cy", 0.0), spec.get("cr", 0.0))
        q["neck"] = qeuler(spec.get("np_", 0.0), spec.get("ny", 0.0), spec.get("nr_", 0.0))
        q["head"] = qeuler(spec.get("hdp", 0.0), spec.get("hdy", 0.0), spec.get("hdr", 0.0))
        q["jaw"] = qaxis(X, spec.get("jaw", 0.0))

        # ---- arms
        for s, sg in (("L", 1.0), ("R", -1.0)):
            q["clavicle" + s] = qeuler(0.0, 0.0, spec.get("clav" + s, 0.0))
            # FK defaults
            abd = spec.get("abd" + s, 6.0)
            fwd = spec.get("fwd" + s, 0.0)
            tw = spec.get("tw" + s, 0.0)
            elbow = spec.get("elbow" + s, 10.0)
            wp = spec.get("wpitch" + s, 0.0)
            wr = spec.get("wroll" + s, 0.0)
            wy = spec.get("wyaw" + s, 0.0)
            q_clav = q["clavicle" + s]
            if ("arm" + s + "_target") in spec:
                # analytic 2-bone arm IK
                Rc, Pc = self.fk_chain(q, hips_pos, "clavicle" + s)
                Su = Pc + Rc @ (rig.P("upperarm" + s) - rig.P("clavicle" + s))
                E = rig.P("forearm" + s)
                W = rig.P("hand" + s)
                la = float(np.linalg.norm(E - rig.P("upperarm" + s)))
                lb = float(np.linalg.norm(W - E))
                a_hat = (E - rig.P("upperarm" + s)) / la
                b_hat = (W - E) / lb
                tgt = np.asarray(spec["arm" + s + "_target"], float)
                d = tgt - Su
                L = float(np.linalg.norm(d))
                Lm = la + lb - 0.001
                if L > Lm:
                    d = d * (Lm / L)
                    L = Lm
                if L < 1e-4:
                    L = 1e-4
                u = d / L
                a = (la * la - lb * lb + L * L) / (2 * L)
                h = math.sqrt(max(la * la - a * a, 0.0))
                pole = spec.get("arm" + s + "_pole", np.array([sg * 0.65, -0.55, -0.55]))
                pole = np.asarray(pole, float)
                w = pole - np.dot(pole, u) * u
                nw = np.linalg.norm(w)
                if nw < 1e-6:
                    w = np.array([sg, 0.0, 0.0]) - u[0] * u
                    nw = np.linalg.norm(w)
                w = w / nw
                elb = Su + a * u + h * w
                udir = (elb - Su) / np.linalg.norm(elb - Su)
                fdir = (tgt - elb) / np.linalg.norm(tgt - elb)
                q_up = qrot_between(a_hat, Rc.T @ udir)
                q_fore = qrot_between(b_hat, (Rc @ q2m(q_up)).T @ fdir)
                q["upperarm" + s] = qnorm(q_up)
                q["forearm" + s] = qnorm(q_fore)
                q["hand" + s] = qeuler(-wp, wy, wr)
            else:
                q_aim = qeuler(-fwd, 0.0, sg * abd)
                d = q2m(q_aim) @ (rig.P("forearm" + s) - rig.P("upperarm" + s))
                d = d / np.linalg.norm(d)
                q_tw = qaxis(d, sg * tw)
                q_up_world = qmul(q_tw, q_aim)
                q["upperarm" + s] = qnorm(qmul(qconj(q_clav), q_up_world))
                q["forearm" + s] = qnorm(qeuler(-elbow, 0.0, 0.0))
                q["hand" + s] = qnorm(qeuler(-wp, wy, wr))
            q["prop" + s] = np.array([0.0, 0.0, 0.0, 1.0])
        if "propR" not in q:
            q["propR"] = np.array([0.0, 0.0, 0.0, 1.0])

        # ---- legs via world IK
        for s, sg in (("L", 1.0), ("R", -1.0)):
            fp = spec.get("foot%s_pitch" % s, 0.0)
            fy = spec.get("foot%s_yaw" % s, 0.0)
            fr = spec.get("foot%s_roll" % s, 0.0)
            R_foot = q2m(qeuler(fp, fy, fr))
            lift = spec.get("foot%s_lift" % s, 0.0)
            fx = spec.get("foot%s_x" % s, rig.P("foot" + s)[0])
            fz = spec.get("foot%s_z" % s, rig.P("foot" + s)[2])
            ankle_y = -self.min_sole(R_foot, s) + lift
            ankle = np.array([fx, ankle_y, fz])
            # hip joint world
            hj = hips_pos + R_hips @ (rig.P("thigh" + s) - rig.P("hips"))
            d = ankle - hj
            L = float(np.linalg.norm(d))
            if L > self.Lmax[s]:
                d = d * (self.Lmax[s] / L)
                L = self.Lmax[s]
                self.clamped += 1
            if L < 1e-5:
                L = 1e-5
            u = d / L
            a = (self.L1[s] ** 2 - self.L2[s] ** 2 + L * L) / (2 * L)
            h = math.sqrt(max(self.L1[s] ** 2 - a * a, 0.0))
            out = spec.get("knee%s_out" % s, 14.0)
            pv = q2m(qaxis(Y, fy)) @ np.array([sg * math.sin(math.radians(out)), 0.0, math.cos(math.radians(out))])
            w = pv - np.dot(pv, u) * u
            nw = np.linalg.norm(w)
            if nw < 1e-6:
                w = np.array([sg, 0.0, 0.0]) - u[0] * u
                nw = np.linalg.norm(w)
            w = w / nw
            knee = hj + a * u + h * w
            thigh_dir = knee - hj
            thigh_dir = thigh_dir / np.linalg.norm(thigh_dir)
            shin_dir = ankle - knee
            shin_dir = shin_dir / np.linalg.norm(shin_dir)
            q_th = qrot_between(self.a_hat[s], R_hips.T @ thigh_dir)
            R_th = R_hips @ q2m(q_th)
            q_sh = qrot_between(self.b_hat[s], R_th.T @ shin_dir)
            R_sh = R_th @ q2m(q_sh)
            q_ft = m2q(R_sh.T @ R_foot)
            q["thigh" + s] = qnorm(q_th)
            q["shin" + s] = qnorm(q_sh)
            q["foot" + s] = qnorm(q_ft)
            q["toe" + s] = qaxis(X, spec.get("toe%s" % s, 0.0))
        return q, hips_pos


# ------------------------------------------------------------------ default spec
def base_spec(rig):
    d = {
        "hx": float(rig.P("hips")[0]), "hy": float(rig.P("hips")[1]),
        "hz": float(rig.P("hips")[2]),
        "hpitch": 0.0, "hyaw": 0.0, "hroll": 0.0,
        "sp": 0.0, "sy": 0.0, "sr": 0.0,
        "cp": 0.0, "cy": 0.0, "cr": 0.0,
        "np_": 0.0, "ny": 0.0, "nr_": 0.0,
        "hdp": 0.0, "hdy": 0.0, "hdr": 0.0,
        "jaw": 0.0,
        "abdL": 7.0, "fwdL": 0.0, "twL": 0.0, "elbowL": 10.0, "wpitchL": 0.0, "wrollL": 0.0, "wyawL": 0.0,
        "abdR": 7.0, "fwdR": 0.0, "twR": 0.0, "elbowR": 10.0, "wpitchR": 0.0, "wrollR": 0.0, "wyawR": 0.0,
        "clavL": 0.0, "clavR": 0.0,
        "footL_x": float(rig.P("footL")[0]), "footL_z": float(rig.P("footL")[2]),
        "footL_pitch": 0.0, "footL_yaw": 0.0, "footL_roll": 0.0, "footL_lift": 0.0,
        "footR_x": float(rig.P("footR")[0]), "footR_z": float(rig.P("footR")[2]),
        "footR_pitch": 0.0, "footR_yaw": 0.0, "footR_roll": 0.0, "footR_lift": 0.0,
        "kneeL_out": 14.0, "kneeR_out": 14.0,
        "toeL": 0.0, "toeR": 0.0,
    }
    return d


# ------------------------------------------------------------------ clips
def clip_idle(poser, opts):
    rig = poser.rig
    k = rig.k
    T = 2.0
    def f(t):
        sp = base_spec(rig)
        ph = TAU * t / T
        br = math.sin(ph)
        sp["hy"] -= 0.006 * k + 0.0015 * k * math.cos(ph)
        sp["hx"] += 0.004 * k * math.sin(ph + 0.6)
        sp["hroll"] = 0.5 * math.sin(ph + 0.6)
        sp["sp"] = 0.5 + 0.6 * br
        sp["cp"] = 0.6 * br
        sp["np_"] = -0.4 * br
        sp["hdp"] = -1.0 + 0.7 * br
        sp["hdy"] = 2.2 * math.sin(ph + 1.2)
        sp["hdr"] = 0.7 * math.sin(ph + 0.4)
        for s, sg in (("L", 1.0), ("R", -1.0)):
            sp["abd" + s] = 7.0 + 1.2 * br + 0.4 * sg * math.sin(ph + 0.3)
            sp["fwd" + s] = 1.0 + 1.2 * br + 0.6 * sg * math.sin(ph + 0.9)
            sp["elbow" + s] = 10.0 + 2.0 * br
            sp["tw" + s] = 2.0 * br
            sp["clav" + s] = sg * (-0.8 * br)
        sp["kneeL_out"] = 14.0
        sp["kneeR_out"] = 14.0
        apply_arm_mode(sp, opts, t, T, rig)
        return sp
    return "Idle", T, True, 30, f


def apply_arm_mode(sp, opts, t, T, rig):
    """Apply per-character arm behaviour (carry poses) overriding FK arms."""
    mode = opts.get("arms", "free")
    k = rig.k
    if mode == "carry":
        # both arms hold a crate at the chest / waist
        sp["armL_target"] = np.array([0.185 * k, 1.03 * k, 0.235 * k])
        sp["armL_pole"] = np.array([0.75, -0.45, -0.55])
        sp["armR_target"] = np.array([-0.185 * k, 1.03 * k, 0.235 * k])
        sp["armR_pole"] = np.array([-0.75, -0.45, -0.55])
        sp["wpitchL"] = 0.0
        sp["wpitchR"] = 0.0
        sp.pop("abdL", None)
        sp.pop("abdR", None)


def _gait_leg(sp, side, sg, phase_u, S, duty, lift_h, pitch_front, pitch_back,
              swing_mode="walk", k=1.0):
    """Phase u in [0,1): 0 = heel strike (front contact)."""
    u = phase_u % 1.0
    if u < duty:
        ts = u / duty
        z = lerp(S, -S, ts)
        lift = 0.0
        if ts < 0.16:
            pitch = lerp(pitch_front, 0.0, smoothstep(0.0, 0.16, ts))
        elif ts > 0.62:
            pitch = lerp(0.0, pitch_back, smoothstep(0.62, 1.0, ts))
        else:
            pitch = 0.0
    else:
        tw = (u - duty) / (1.0 - duty)
        z = lerp(-S, S, smoothstep(0.0, 1.0, tw))
        if swing_mode == "run":
            lift = lift_h * math.sin(math.pi * min(1.0, tw * 1.05)) ** 0.85 + 0.03 * k * math.sin(math.pi * tw)
            pitch = lerp(pitch_back, pitch_front, smoothstep(0.0, 0.8, tw)) - 14.0 * math.sin(math.pi * tw)
        else:
            lift = lift_h * math.sin(math.pi * tw) ** 1.1
            pitch = lerp(pitch_back, pitch_front, smoothstep(0.0, 0.92, tw))
    sp["foot%s_z" % side] = sp["foot%s_z" % side] + z
    sp["foot%s_lift" % side] = lift
    sp["foot%s_pitch" % side] = pitch


def clip_walk(poser, opts):
    rig = poser.rig
    k = rig.k
    T = 1.0
    S = 0.315 * k
    duty = 0.60
    def f(t):
        sp = base_spec(rig)
        u = (t / T) % 1.0
        ph = TAU * u
        c = math.cos(ph)
        s = math.sin(ph)
        _gait_leg(sp, "L", 1.0, u, S, duty, 0.085 * k, -11.0, 26.0, "walk", k)
        _gait_leg(sp, "R", -1.0, u + 0.5, S, duty, 0.085 * k, -11.0, 26.0, "walk", k)
        sp["hy"] -= 0.078 * k - 0.010 * k * math.cos(2 * ph - 0.60 * TAU * 0.5)
        sp["hx"] += 0.018 * k * math.sin(ph - 0.30)
        sp["hyaw"] = -4.2 * c
        sp["hroll"] = 2.0 * math.sin(ph - 0.6)
        sp["sp"] = 2.6
        sp["sy"] = 2.0 * c
        sp["cp"] = 1.0
        sp["cy"] = 2.6 * c
        sp["hdp"] = 0.5
        sp["hdy"] = -1.8 * c
        sp["hdr"] = -0.8 * math.sin(ph - 0.6)
        for s_, sg in (("L", 1.0), ("R", -1.0)):
            sp["abd" + s_] = 7.0
            sp["fwd" + s_] = -21.0 * c * sg + 2.0 if s_ == "L" else 21.0 * c + 2.0
            if s_ == "R":
                sp["fwdR"] = 21.0 * c + 2.0
            else:
                sp["fwdL"] = -21.0 * c + 2.0
            fwd_ = sp["fwd" + s_]
            sp["elbow" + s_] = 16.0 + 11.0 * max(0.0, (fwd_ + 4.0) / 23.0)
            sp["tw" + s_] = 2.0
        sp["kneeL_out"] = 12.0
        sp["kneeR_out"] = 12.0
        apply_arm_mode(sp, opts, t, T, rig)
        return sp
    return "Walk", T, True, 30, f


def clip_run(poser, opts):
    rig = poser.rig
    k = rig.k
    T = 0.70
    S = 0.335 * k
    duty = 0.36
    def f(t):
        sp = base_spec(rig)
        u = (t / T) % 1.0
        ph = TAU * u
        c = math.cos(ph)
        _gait_leg(sp, "L", 1.0, u, S, duty, 0.150 * k, 6.0, 30.0, "run", k)
        _gait_leg(sp, "R", -1.0, u + 0.5, S, duty, 0.150 * k, 6.0, 30.0, "run", k)
        sp["hy"] -= 0.083 * k - 0.022 * k * math.cos(2 * ph - 0.6)
        sp["hx"] += 0.012 * k * math.sin(ph)
        sp["hyaw"] = -7.0 * c
        sp["hroll"] = 2.5 * math.sin(ph - 0.4)
        sp["hpitch"] = 3.0
        sp["sp"] = 5.0
        sp["sy"] = 4.0 * c
        sp["cp"] = 3.0
        sp["cy"] = 6.0 * c
        sp["hdp"] = -7.0
        sp["hdy"] = -3.0 * c
        sp["hdr"] = -1.2 * math.sin(ph - 0.4)
        for s_ in ("L", "R"):
            sg = 1.0 if s_ == "L" else -1.0
            sp["abd" + s_] = 8.0
            sp["fwd" + s_] = (-34.0 * c + 4.0) if s_ == "L" else (34.0 * c + 4.0)
            sp["elbow" + s_] = 82.0 + 12.0 * (max(0.0, sp["fwd" + s_] / 38.0) if s_ == "L" else max(0.0, sp["fwd" + s_] / 38.0))
            sp["tw" + s_] = 6.0 * sg
        sp["kneeL_out"] = 8.0
        sp["kneeR_out"] = 8.0
        apply_arm_mode(sp, opts, t, T, rig)
        return sp
    return "Run", T, True, 30, f


def sit_hips(rig):
    """Seated hips position (metres) computed from the leg lengths."""
    k = rig.k
    L1 = float(np.linalg.norm(rig.P("shinL") - rig.P("thighL")))
    L2 = float(np.linalg.norm(rig.P("footL") - rig.P("shinL")))
    hip_joint_y = 0.095 * k + L2          # ankle rest height + shin (shin vertical)
    hips_y = hip_joint_y + (rig.P("hips")[1] - rig.P("thighL")[1])
    z_back = -0.12 * k
    ankle_z = z_back + L1                 # thigh horizontal
    return hips_y, z_back, ankle_z


def clip_sit(poser, opts):
    rig = poser.rig
    k = rig.k
    T = 2.0
    hy_s, hz_s, az = sit_hips(rig)
    def f(t):
        sp = base_spec(rig)
        ph = TAU * t / T
        br = math.sin(ph)
        sp["hx"] = 0.0
        sp["hy"] = hy_s + 0.002 * k * br
        sp["hz"] = hz_s
        sp["hpitch"] = 5.0
        sp["sp"] = 1.5 + 0.5 * br
        sp["cp"] = 1.5 + 0.6 * br
        sp["np_"] = -1.0
        sp["hdp"] = -4.5 + 0.5 * br
        sp["hdy"] = 2.0 * math.sin(ph + 0.5)
        for s_, sg in (("L", 1.0), ("R", -1.0)):
            sp["foot%s_x" % s_] = sg * 0.105 * k
            sp["foot%s_z" % s_] = az
            sp["foot%s_pitch" % s_] = 0.0
            sp["knee%s_out" % s_] = 11.0
            sp["abd" + s_] = 10.0
            sp["fwd" + s_] = 14.0
            sp["elbow" + s_] = 58.0
        mode = opts.get("arms", "free")
        if mode == "carry":
            apply_arm_mode(sp, opts, t, T, rig)
            # crate rests lower, on the lap: shift targets down with the torso
            dz = hz_s - rig.P("hips")[2]
            dy = hy_s - rig.P("hips")[1]
            sp["armL_target"] = np.array([0.185 * k, 1.03 * k + dy + 0.04 * k, 0.235 * k + dz + 0.05 * k])
            sp["armR_target"] = np.array([-0.185 * k, 1.03 * k + dy + 0.04 * k, 0.235 * k + dz + 0.05 * k])
        else:
            # hands resting on the thighs
            sp["armL_target"] = np.array([0.115 * k, 0.635 * k + 0.004 * k * br, 0.175 * k])
            sp["armL_pole"] = np.array([0.8, -0.35, -0.5])
            sp["armR_target"] = np.array([-0.115 * k, 0.635 * k + 0.004 * k * br, 0.175 * k])
            sp["armR_pole"] = np.array([-0.8, -0.35, -0.5])
            sp["wpitchL"] = 20.0
            sp["wpitchR"] = 20.0
        return sp
    return "Sit", T, True, 30, f


def clip_wave(poser, opts):
    rig = poser.rig
    k = rig.k
    T = 2.0
    def f(t):
        sp = base_spec(rig)
        ph = TAU * t / T
        br = math.sin(ph)
        env = smoothstep(0.0, 0.38, t) * (1.0 - smoothstep(1.55, 2.0, t))
        wph = TAU * 2.5 * (t - 0.30)
        wv = math.sin(wph)
        sp["hy"] -= 0.006 * k + 0.0015 * k * br + 0.007 * k * env
        sp["hx"] += 0.004 * k * math.sin(ph + 0.6) + 0.008 * k * env
        sp["hroll"] = 0.5 * math.sin(ph + 0.6) - 1.5 * env
        sp["sp"] = 0.5 + 0.6 * br - 1.5 * env
        sp["cp"] = 0.6 * br
        sp["sr"] = -1.5 * env
        sp["cy"] = -4.0 * env
        sp["np_"] = -0.4 * br
        sp["hdp"] = -1.0 + 0.7 * br - 1.5 * env
        sp["hdy"] = 2.2 * math.sin(ph + 1.2) - 7.0 * env
        sp["hdr"] = 0.7 * math.sin(ph + 0.4) + 3.0 * env
        # left arm stays relaxed in idle pose
        sp["abdL"] = 7.0 + 1.2 * br
        sp["fwdL"] = 1.0 + 1.2 * br
        sp["elbowL"] = 10.0 + 2.0 * br
        sp["twL"] = 2.0 * br
        # right arm raises and waves
        sp["abdR"] = 8.0 + 102.0 * env
        sp["fwdR"] = 2.0 + 12.0 * env
        sp["twR"] = 8.0 * env + 20.0 * env * wv
        sp["elbowR"] = 12.0 + 58.0 * env + 8.0 * env * wv
        sp["wpitchR"] = -6.0 * env
        sp["wrollR"] = 14.0 * env * math.sin(wph + 0.7)
        sp["kneeL_out"] = 14.0
        sp["kneeR_out"] = 14.0
        mode = opts.get("arms", "free")
        if mode == "carry":
            # left arm keeps holding the crate; right arm waves
            sp["armL_target"] = np.array([0.185 * k, 1.03 * k, 0.235 * k])
            sp["armL_pole"] = np.array([0.75, -0.45, -0.55])
            sp.pop("abdL", None)
        return sp
    return "Wave", T, False, 30, f


CLIP_BUILDERS = [clip_idle, clip_walk, clip_run, clip_sit, clip_wave]


# ------------------------------------------------------------------ sampling + export
def sample_clip(poser, name, T, loop, fps, fn):
    n = int(round(T * fps))
    keys = []
    for i in range(n + 1):
        t = i / fps
        if i == n and loop:
            t = 0.0
        spec = fn(t if not (i == n and loop) else i / fps)
        q, hips_pos = poser.solve(spec)
        keys.append((i / fps, q, hips_pos))
    return {"name": name, "duration": T, "loop": loop, "fps": fps, "keys": keys}


def build_clips(poser, opts):
    clips = []
    for builder in CLIP_BUILDERS:
        name, T, loop, fps, fn = builder(poser, opts)
        clips.append(sample_clip(poser, name, T, loop, fps, fn))
    return clips


def export_character(path, char_name, rig, mesh_parts, clips, material_name=None):
    """mesh_parts: list of finish() dicts.  clips: list from build_clips."""
    # merge parts
    V, N, Cc, T_, J, W = [], [], [], [], [], []
    off = 0
    for p in mesh_parts:
        V.append(p["V"])
        N.append(p["N"])
        Cc.append(p["C"])
        T_.append(p["tris"] + off)
        J.append(p["J"])
        W.append(p["W"])
        off += len(p["V"])
    V = np.concatenate(V).astype(np.float32)
    N = np.concatenate(N).astype(np.float32)
    Cc = np.clip(np.concatenate(Cc), 0, 1).astype(np.float32)
    Tris = np.concatenate(T_).astype(np.uint32)
    J = np.concatenate(J).astype(np.uint16)
    W = np.concatenate(W).astype(np.float32)
    # normalise normals
    ln = np.linalg.norm(N, axis=1, keepdims=True)
    ln[ln == 0] = 1.0
    N = N / ln

    gb = glbio.GlbBuilder()
    a_pos = gb.accessor(V, glbio.FLOAT, "VEC3", target=34962, minmax=True)
    a_nrm = gb.accessor(N, glbio.FLOAT, "VEC3", target=34962)
    a_col = gb.accessor(Cc, glbio.FLOAT, "VEC3", target=34962)
    a_jnt = gb.accessor(J, glbio.USHORT, "VEC4", target=34962)
    a_wgt = gb.accessor(W, glbio.FLOAT, "VEC4", target=34962)
    a_idx = gb.accessor(Tris.reshape(-1), glbio.UINT, "SCALAR", target=34963)
    # inverse bind matrices (column-major MAT4)
    ibm = np.zeros((len(BONE_NAMES), 16), np.float32)
    for i, b in enumerate(BONE_NAMES):
        m = np.eye(4)
        m[:3, 3] = -rig.P(b)
        ibm[i] = m.T.reshape(-1)
    a_ibm = gb.accessor(ibm, glbio.FLOAT, "MAT4")

    # nodes
    nodes = [{"name": "Armature", "children": [1, 1 + len(BONE_NAMES)]}]
    bone_index = {b: 1 + i for i, b in enumerate(BONE_NAMES)}
    for i, b in enumerate(BONE_NAMES):
        parent = BONE_PARENT[b]
        rest = rig.P(b)
        trans = rest - (rig.P(parent) if parent is not None else np.zeros(3))
        n = {"name": b, "translation": [float(round(x, 6)) for x in trans]}
        kids = [bone_index[c] for c, p, _ in SKELETON if p == b]
        if kids:
            n["children"] = kids
        nodes.append(n)
    mesh_node_idx = 1 + len(BONE_NAMES)
    nodes.append({"name": char_name + "_Mesh", "mesh": 0, "skin": 0})

    # animations
    anims = []
    for clip in clips:
        times = np.array([k[0] for k in clip["keys"]], np.float32)
        a_t = gb.accessor(times, glbio.FLOAT, "SCALAR", minmax=True)
        channels = []
        samplers = []
        # rotations for every bone
        for b in BONE_NAMES:
            out = np.array([k[1][b] for k in clip["keys"]], np.float32)
            # fix hemisphere continuity
            for i in range(1, len(out)):
                if np.dot(out[i], out[i - 1]) < 0:
                    out[i] = -out[i]
            a_o = gb.accessor(out, glbio.FLOAT, "VEC4")
            samplers.append({"input": a_t, "output": a_o})
            channels.append({"sampler": len(samplers) - 1, "target": {"node": bone_index[b], "path": "rotation"}})
        out = np.array([k[2] for k in clip["keys"]], np.float32)
        a_o = gb.accessor(out, glbio.FLOAT, "VEC3")
        samplers.append({"input": a_t, "output": a_o})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": bone_index["hips"], "path": "translation"}})
        anims.append({"name": clip["name"], "channels": channels, "samplers": samplers})

    gltf = {
        "asset": {"version": "2.0", "generator": "SANAA-006 procedural Yemeni characters builder"},
        "scene": 0,
        "scenes": [{"name": "Scene", "nodes": [0, mesh_node_idx]}],
        "nodes": nodes,
        "meshes": [{"name": char_name, "primitives": [{
            "attributes": {"POSITION": a_pos, "NORMAL": a_nrm, "COLOR_0": a_col,
                           "JOINTS_0": a_jnt, "WEIGHTS_0": a_wgt},
            "indices": a_idx, "material": 0, "mode": 4}]}],
        "materials": [{
            "name": material_name or "CharacterVertexColor",
            "pbrMetallicRoughness": {"baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                                     "metallicFactor": 0.0, "roughnessFactor": 0.85},
            "doubleSided": True}],
        "skins": [{"name": char_name + "_Armature", "joints": [bone_index[b] for b in BONE_NAMES],
                   "inverseBindMatrices": a_ibm, "skeleton": bone_index["root"]}],
        "animations": anims,
    }
    total = gb.write(path, gltf)
    sha = hashlib.sha256(open(path, "rb").read()).hexdigest()
    stats = {
        "name": char_name,
        "file": path.split("/")[-1],
        "bytes": total,
        "sha256": sha,
        "vertices": int(len(V)),
        "triangles": int(len(Tris)),
        "joints": len(BONE_NAMES),
        "bones": BONE_NAMES,
        "clips": [{"name": c["name"], "duration": c["duration"], "loop": c["loop"],
                   "keys": len(c["keys"])} for c in clips],
        "bbox": {"min": [float(x) for x in V.min(axis=0)], "max": [float(x) for x in V.max(axis=0)]},
    }
    return stats
