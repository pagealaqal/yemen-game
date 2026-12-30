"""Authored procedural clips for SANAA-003 v8.

Every clip in v8 is built here for SANAA-003 itself on its own 20-joint rig.
Idle / Walk / Run / Jump follow the motion design the owner already approved
on this character (rig-work/rig_final.py: idle 2.0 s breathing, walk 1.0 s,
run 0.7 s heel-recovery cycle with 10 deg lean + level head, jump 0.8 s
crouch -> launch -> air -> land -> recover), re-solved with this rig's exact
sole-to-ground IK. Jump Start / Jump Land are slices of that authored Jump
(apex -> n), Jump Loop hovers on the Jump apex pose, Roll Landing and Get Up
are authored from scratch.

No pose, keyframe or byte comes from the retargeted base-character clips.
"""
import math
import numpy as np
from scipy.interpolate import PchipInterpolator, CubicHermiteSpline
import rig8 as R8
import rig26 as R
import clips as C7

TAU = 2 * math.pi
REST_HIPS_Y = 0.030
ABD0 = 2.0       # arm abduction baked into the STAND (neutral) pose
ELB0 = 6.0       # elbow bend baked into the STAND (neutral) pose
NEUTRAL = {'armL_abd': ABD0, 'armR_abd': ABD0, 'armL_elbow': ELB0, 'armR_elbow': ELB0}


def smooth(u):
    u = min(1.0, max(0.0, u))
    return u * u * (3 - 2 * u)


def sstep(e0, e1, x):
    return smooth((x - e0) / (e1 - e0))


def neutral_spec(D):
    # the neutral pose (2 deg arm abduction, 6 deg elbow, hips 6 mm below rest) is
    # baked into the STAND quats, so zero deltas == STAND == authored Idle t=0
    return dict(D)


def prep_tracks(tracks):
    xx = {}
    for ch, kf in tracks.items():
        xs = [float(k[0]) for k in kf]; ys = [float(k[1]) for k in kf]
        assert all(xs[i] < xs[i + 1] for i in range(len(xs) - 1)), ch
        xx[ch] = (xs, ys, PchipInterpolator(xs, ys) if len(xs) > 2 else None)

    def f(t, D):
        s = dict(D)
        for ch, (xs, ys, ip) in xx.items():
            if t <= xs[0]: v = ys[0]
            elif t >= xs[-1]: v = ys[-1]
            elif len(xs) == 2:
                u = (t - xs[0]) / (xs[1] - xs[0]); u = u * u * (3 - 2 * u)
                v = ys[0] + (ys[1] - ys[0]) * u
            else:
                v = float(ip(t))
            s[ch] = v
        return s
    return f


def clamp_hips(s, rig):
    """lower hips_y (only) when a foot target would be out of leg reach."""
    for side, sg in (('L', 1.0), ('R', -1.0)):
        fq = R.qnorm(R.qmul(R.qaxis(R.Y, s['foot%s_yaw' % side]),
                            R.qof((R.Z, s['foot%s_pitch' % side]), (R.X, s['foot%s_roll' % side]))))
        ay = rig.ground + s['foot%s_h' % side] - rig.min_sole(R.q2m(fq), side)
        dx = s['foot%s_x' % side] - s['hips_x']
        dz = s['foot%s_z' % side] - (s['hips_z'] + sg * 0.055)
        reach = math.sqrt(max(rig.LMAX ** 2 - dx * dx - dz * dz, 1e-6))
        max_hy = ay + reach
        if s['hips_y'] > max_hy:
            s['hips_y'] = max_hy
    return s


# =================================================================== Idle (2.0 s loop)
T_IDLE = 2.0


def idle_fn(D, rig):
    def f(t, D):
        s = neutral_spec(D)
        ph = TAU * t / T_IDLE
        br = math.sin(ph)
        s['hips_y'] = D['hips_y'] + 0.0022 * br
        s['hips_z'] = 0.0020 * (math.sin(ph + 0.8) - math.sin(0.8))
        s['spine_p'] = -1.6 * br
        s['spine_r'] = 0.6 * (math.sin(ph + 0.5) - math.sin(0.5))
        s['chest_p'] = -0.9 * br
        s['head_p'] = 1.3 * br
        s['head_y'] = 1.0 * (math.sin(ph + 0.4) - math.sin(0.4))
        s['armL_pitch'] = 1.8 * (math.sin(ph + 0.6) - math.sin(0.6))
        s['armR_pitch'] = s['armL_pitch']
        s['armL_abd'] = 1.2 * (0.5 + 0.5 * math.sin(ph)) - 0.6
        s['armR_abd'] = s['armL_abd']
        s['armL_elbow'] = 2.0 * (math.sin(ph + 0.9) - math.sin(0.9))
        s['armR_elbow'] = s['armL_elbow']
        return s
    return f, T_IDLE


# =================================================================== Walk (1.0 s loop)
T_WALK = 1.0


def _gait_feet(rig, t, T, duty, A, lift, p_hs, p_to):
    """world-space in-place gait: returns {side: (x, ankle_y_world, pitch)}"""
    out = {}
    for side, off in (('L', 0.0), ('R', 0.5)):
        ph = ((t / T) - off) % 1.0
        if ph < duty:                                   # stance: foot rolls back, planted
            u = ph / duty
            x = A * (1.0 - 2.0 * u)
            if u < 0.16:
                pitch = p_hs * (1.0 - u / 0.16)
            elif u < 0.72:
                pitch = 0.0
            else:
                pitch = p_to * ((u - 0.72) / 0.28)
            y = rig.ankle_y_for(pitch, side=side)
        else:                                           # swing: lifts, reaches forward
            sp = (ph - duty) / (1.0 - duty)
            e = sp * sp * (3.0 - 2.0 * sp)
            x = -A + 2.0 * A * e
            y0 = rig.ankle_y_for(p_to, side=side); y1 = rig.ankle_y_for(p_hs, side=side)
            y = y0 + (y1 - y0) * e + lift * (math.sin(math.pi * sp) ** 1.15)
            pitch = p_to + (p_hs - p_to) * e
        out[side] = (x, y, pitch)
    return out


def walk_fn(D, rig):
    def f(t, D):
        s = neutral_spec(D)
        T = T_WALK
        duty, A, lift, p_hs, p_to = 0.62, 0.112, 0.052, 8.0, -16.0
        feet = _gait_feet(rig, t, T, duty, A, lift, p_hs, p_to)
        for side in ('L', 'R'):
            x, y, pitch = feet[side]
            s['foot%s_x' % side] = x
            s['foot%s_z' % side] = D['foot%s_z' % side]
            s['foot%s_h' % side] = y - rig.ankle_y_for(pitch, side=side)
            s['foot%s_pitch' % side] = pitch
        ph = TAU * t / T; c = math.cos(ph)
        s['hips_y'] = REST_HIPS_Y - 0.0105 - 0.0050 * math.cos(4 * math.pi * t / T)
        s['hips_x'] = 0.0
        s['hips_z'] = 0.006 * math.sin(ph)
        lean, twist = -3.5, 3.0
        s['spine_p'] = -(lean * 0.6)
        s['spine_y'] = -twist * 0.45 * c
        s['chest_p'] = -(lean * 0.4)
        s['chest_y'] = -twist * 0.55 * c
        s['head_p'] = -2.5
        s['head_y'] = twist * 0.7 * c
        s['armL_pitch'] = -15.0 * c
        s['armR_pitch'] = 15.0 * c
        s['armL_abd'] = 0.0
        s['armR_abd'] = 0.0
        s['armL_elbow'] = (10.0 - ELB0) - 5.0 * c
        s['armR_elbow'] = (10.0 - ELB0) + 5.0 * c
        s['kneeL_out'] = 4.0
        s['kneeR_out'] = 4.0
        clamp_hips(s, rig)
        return s
    return f, T_WALK


# =================================================================== Run (0.7 s loop)
T_RUN = 0.7
_R_DUTY = 0.30
_R_AF, _R_AB = 0.105, 0.165
_R_PHS, _R_PTO = 4.0, -28.0
_RHQ = PchipInterpolator([0.0, 0.30, 0.60, 0.80, 1.0], [-0.014, -0.040, 0.004, 0.020, -0.014])


def run_fn(D, rig):
    ay = lambda p: rig.ankle_y_for(p, side='L')
    rsw = [(0.00, -_R_AB, ay(_R_PTO), _R_PTO),
           (0.22, -0.172, -0.360, -24.0),
           (0.48, -0.010, -0.290, -8.0),
           (0.72, 0.080, -0.330, 2.0),
           (0.88, 0.100, -0.395, 4.0),
           (1.00, _R_AF, ay(_R_PHS), _R_PHS)]
    rsw_x = PchipInterpolator([k[0] for k in rsw], [k[1] for k in rsw])
    rsw_y = PchipInterpolator([k[0] for k in rsw], [k[2] for k in rsw])
    rsw_p = PchipInterpolator([k[0] for k in rsw], [k[3] for k in rsw])

    def leg(p):
        if p < _R_DUTY:
            u = p / _R_DUTY
            x = _R_AF + (-_R_AB - _R_AF) * u
            if u < 0.18:
                pitch = _R_PHS * (1.0 - u / 0.18)
            elif u < 0.70:
                pitch = 0.0
            else:
                pitch = _R_PTO * ((u - 0.70) / 0.30)
            y = ay(pitch)
        else:
            sp = (p - _R_DUTY) / (1.0 - _R_DUTY)
            x = float(rsw_x(sp)); y = float(rsw_y(sp)); pitch = float(rsw_p(sp))
        return x, y, pitch

    def f(t, D):
        s = neutral_spec(D)
        T = T_RUN
        p = (t / T) % 1.0
        ph = TAU * p; c = math.cos(ph)
        feet = {'L': leg(p), 'R': leg((p + 0.5) % 1.0)}
        q = (p * 2.0) % 1.0
        s['hips_y'] = REST_HIPS_Y + float(_RHQ(q))
        s['hips_x'] = 0.0
        s['hips_z'] = 0.0
        for side in ('L', 'R'):
            x, y, pitch = feet[side]
            s['foot%s_x' % side] = x
            s['foot%s_z' % side] = D['foot%s_z' % side]
            s['foot%s_h' % side] = y - ay(pitch)
            s['foot%s_pitch' % side] = pitch
        lean, twist = -10.0, 5.0
        s['spine_p'] = -(lean * 0.42)
        s['spine_y'] = -twist * 0.45 * c
        s['chest_p'] = -(lean * 0.38)
        s['chest_y'] = -twist * 0.55 * c
        s['neck_p'] = -3.0
        s['head_p'] = -4.0
        s['head_y'] = twist * 0.7 * c
        arm_amp, elbow0, elbow_amp, abd = 30.0, 78.0, 8.0, 5.0
        s['armL_pitch'] = -arm_amp * c
        s['armR_pitch'] = arm_amp * c
        s['armL_abd'] = abd - ABD0
        s['armR_abd'] = abd - ABD0
        s['armL_elbow'] = (elbow0 - ELB0) - elbow_amp * c
        s['armR_elbow'] = (elbow0 - ELB0) + elbow_amp * c
        s['kneeL_out'] = 4.0
        s['kneeR_out'] = 4.0
        clamp_hips(s, rig)
        return s
    return f, T_RUN


# =================================================================== Jump (0.8 s one-shot)
T_JUMP = 0.8
_J_AIR_LO, _J_AIR_HI = 0.25, 0.55
_J_APEX_T = 0.40
_J_OFF = -0.006   # rest hips is 0.030, our STAND hips is 0.024


def _sk(keys):
    ks = sorted(keys)
    def f(t):
        if t <= ks[0][0]: return ks[0][1]
        for (t0, v0), (t1, v1) in zip(ks, ks[1:]):
            if t <= t1:
                u = (t - t0) / max(1e-9, t1 - t0)
                u = u * u * (3 - 2 * u)
                return v0 + (v1 - v0) * u
        return ks[-1][1]
    return f


_J = {}


def _jump_init(rig):
    if _J:
        return _J
    ay = lambda p: rig.ankle_y_for(p, side='L')
    off = _J_OFF
    k = [0.00, 0.15, 0.25, 0.55, 0.66, 0.80]
    yv = [0.030 + off, -0.064 + off, 0.058 + off, 0.058 + off, -0.045 + off, 0.030 + off]
    apex = 0.160 + off
    v_air = 2 * (apex - (0.058 + off)) / 0.15
    m = [0.0, 0.0, v_air, -v_air, 0.0, 0.0]
    hy_s = CubicHermiteSpline(k, yv, m)

    def hy(t):
        t = min(max(t, 0.0), 0.80)
        if _J_AIR_LO <= t <= _J_AIR_HI:
            return apex - (v_air / (2 * 0.15)) * (t - _J_APEX_T) ** 2
        return float(hy_s(t))

    _J.update(
        hy=hy,
        pit=_sk([(0.00, 0.0), (0.18, 0.0), (0.25, -35.0), (0.34, -25.0), (0.42, -10.0),
                 (0.50, 2.0), (0.53, 6.0), (0.56, 0.0), (0.80, 0.0)]),
        ayj=_sk([(0.25, ay(-35.0) + off), (0.32, -0.265 + off), (0.40, -0.190 + off),
                 (0.46, -0.270 + off), (0.50, -0.380 + off), (0.53, ay(6.0) + off)]),
        axj=_sk([(0.00, 0.0), (0.25, 0.0), (0.40, -0.025), (0.53, 0.0), (0.80, 0.0)]),
        spine=_sk([(0.00, 0.0), (0.15, -22.0), (0.24, -8.0), (0.30, -2.0), (0.40, 0.0),
                   (0.50, -4.0), (0.55, -12.0), (0.68, -20.0), (0.80, 0.0)]),
        chest=_sk([(0.00, 0.0), (0.15, -9.0), (0.25, -3.0), (0.40, 0.0),
                   (0.55, -5.0), (0.68, -8.0), (0.80, 0.0)]),
        arm=_sk([(0.00, 0.0), (0.15, -42.0), (0.21, -10.0), (0.26, 30.0), (0.34, 46.0),
                 (0.42, 40.0), (0.50, 28.0), (0.55, 22.0), (0.68, 10.0), (0.80, 0.0)]),
        abd=_sk([(0.00, 0.0), (0.26, 0.0), (0.34, 9.0), (0.48, 6.0), (0.56, 2.0), (0.80, 0.0)]),
        elb=_sk([(0.00, 0.0), (0.15, 16.0), (0.26, 20.0), (0.40, 40.0), (0.55, 38.0),
                 (0.68, 28.0), (0.80, 0.0)]),
    )
    return _J


def jump_spec(t, D, ax, rig):
    """spec dict of the authored jump at time t in [0, 0.8]."""
    s = neutral_spec(D)
    pitch = ax['pit'](t)
    if t <= _J_AIR_LO or t >= 0.53:
        h = 0.0
    else:
        h = ax['ayj'](t) - rig.ankle_y_for(pitch, side='L')
    x = ax['axj'](t)
    s['hips_y'] = ax['hy'](t)
    s['hips_x'] = 0.0
    s['hips_z'] = 0.0
    s['hips_pitch'] = 0.0
    sp = -ax['spine'](t)
    ch = -ax['chest'](t)
    s['spine_p'] = sp
    s['chest_p'] = ch
    s['head_p'] = -0.45 * (sp + ch)
    s['armL_pitch'] = ax['arm'](t)
    s['armR_pitch'] = ax['arm'](t)
    s['armL_abd'] = ax['abd'](t)
    s['armR_abd'] = ax['abd'](t)
    s['armL_elbow'] = ax['elb'](t)
    s['armR_elbow'] = ax['elb'](t)
    s['footL_x'] = x; s['footR_x'] = x
    s['footL_z'] = D['footL_z']; s['footR_z'] = D['footR_z']
    s['footL_h'] = h; s['footR_h'] = h
    s['footL_pitch'] = pitch; s['footR_pitch'] = pitch
    ko = 6.0 - 2.0 * math.sin(math.pi * min(max(t, 0.0), 0.8) / 0.8)
    s['kneeL_out'] = ko; s['kneeR_out'] = ko
    clamp_hips(s, rig)
    return s


def jump_fn(D, rig):
    ax = _jump_init(rig)
    def f(t, D):
        return jump_spec(t, D, ax, rig)
    return f, T_JUMP


def jump_apex_spec(D, rig):
    ax = _jump_init(rig)
    return jump_spec(_J_APEX_T, D, ax, rig)


def jump_start_fn(D, rig):
    ax = _jump_init(rig)
    def f(t, D):
        return jump_spec(t, D, ax, rig)
    return f, _J_APEX_T


def jump_land_fn(D, rig):
    ax = _jump_init(rig)
    def f(t, D):
        return jump_spec(_J_APEX_T + t, D, ax, rig)
    return f, T_JUMP - _J_APEX_T


# =================================================================== Jump Loop (0.55 s, hovers on the Jump apex pose)
T_JLOOP = 0.55


def jumploop_fn(D, rig):
    ax = _jump_init(rig)
    apex = jump_spec(_J_APEX_T, D, ax, rig)
    T = T_JLOOP

    def f(t, D):
        s = dict(apex)
        ph = TAU * t / T
        sn = math.sin(ph)
        s['hips_y'] += 0.008 * sn
        s['hips_pitch'] += 1.2 * sn
        s['spine_p'] += 1.5 * sn
        s['chest_p'] += 0.8 * sn
        s['head_p'] += -1.0 * sn
        s['armL_pitch'] += 4.0 * sn; s['armR_pitch'] += 4.0 * sn
        s['armL_abd'] += 2.0 * sn; s['armR_abd'] += 2.0 * sn
        s['armL_elbow'] += 3.0 * sn; s['armR_elbow'] += 3.0 * sn
        s['footL_h'] += 0.008 * sn; s['footR_h'] += 0.008 * sn
        s['footL_x'] += 0.006 * sn; s['footR_x'] += 0.006 * sn
        s['footL_pitch'] += 2.0 * sn; s['footR_pitch'] += 2.0 * sn
        return s
    return f, T


# =================================================================== Fall -> Land / Hard Landing chain
def fall0_spec(D, rig):
    return C7.fall_fn(D, rig)[0](0.0, D)


def land_fn(D, rig):
    f0 = fall0_spec(D, rig)
    tr = {
        'hips_y': [(0, f0['hips_y']), (0.07, 0.075), (0.11, 0.005), (0.24, -0.115), (0.40, -0.055), (0.60, D['hips_y'])],
        'hips_x': [(0, f0['hips_x']), (0.11, 0.012), (0.24, 0.040), (0.40, 0.030), (0.60, D['hips_x'])],
        'hips_pitch': [(0, f0['hips_pitch']), (0.11, 4.0), (0.24, 6.0), (0.40, 3.0), (0.60, 0.0)],
        'spine_p': [(0, f0['spine_p']), (0.11, 7.0), (0.24, 16.0), (0.40, 8.0), (0.60, 0.0)],
        'chest_p': [(0, f0['chest_p']), (0.24, 8.0), (0.40, 4.0), (0.60, 0.0)],
        'neck_p': [(0, f0['neck_p']), (0.24, -4.0), (0.60, 0.0)],
        'head_p': [(0, f0['head_p']), (0.24, -6.0), (0.40, -3.0), (0.60, 0.0)],
        'armL_abd': [(0, f0['armL_abd']), (0.11, 40.0), (0.24, 14.0), (0.40, 8.0), (0.60, 0.0)],
        'armR_abd': [(0, f0['armR_abd']), (0.11, 40.0), (0.24, 14.0), (0.40, 8.0), (0.60, 0.0)],
        'armL_pitch': [(0, f0['armL_pitch']), (0.11, 22.0), (0.24, 24.0), (0.45, 10.0), (0.60, 0.0)],
        'armR_pitch': [(0, f0['armR_pitch']), (0.11, 22.0), (0.24, 24.0), (0.45, 10.0), (0.60, 0.0)],
        'armL_elbow': [(0, f0['armL_elbow']), (0.24, 22.0), (0.45, 12.0), (0.60, 0.0)],
        'armR_elbow': [(0, f0['armR_elbow']), (0.24, 22.0), (0.45, 12.0), (0.60, 0.0)],
        'footL_h': [(0, f0['footL_h']), (0.10, 0.0), (0.60, 0.0)],
        'footR_h': [(0, f0['footR_h']), (0.11, 0.0), (0.60, 0.0)],
        'footL_pitch': [(0, f0['footL_pitch']), (0.10, 0.0), (0.60, 0.0)],
        'footR_pitch': [(0, f0['footR_pitch']), (0.11, 0.0), (0.60, 0.0)],
        'footL_x': [(0, f0['footL_x']), (0.10, 0.012), (0.60, D['footL_x'])],
        'footR_x': [(0, f0['footR_x']), (0.11, -0.015), (0.60, D['footR_x'])],
        'footL_z': [(0, f0['footL_z']), (0.36, f0['footL_z']), (0.60, D['footL_z'])],
        'footR_z': [(0, f0['footR_z']), (0.36, f0['footR_z']), (0.60, D['footR_z'])],
        'kneeL_out': [(0, f0['kneeL_out']), (0.24, 8.0), (0.60, 6.0)],
        'kneeR_out': [(0, f0['kneeR_out']), (0.24, 8.0), (0.60, 6.0)],
    }
    base = prep_tracks(tr)

    def f(t, D):
        s = neutral_spec(D)
        s.update({k: v for k, v in base(t, D).items() if k in tr})
        return s
    return f, 0.60


def hard_landing_fn(D, rig):
    f0 = fall0_spec(D, rig)
    tr = {
        'hips_y': [(0, f0['hips_y']), (0.08, 0.060), (0.10, 0.0), (0.24, -0.175), (0.50, -0.155), (0.72, -0.050), (0.90, D['hips_y'])],
        'hips_x': [(0, f0['hips_x']), (0.10, 0.025), (0.24, 0.052), (0.50, 0.046), (0.90, D['hips_x'])],
        'hips_pitch': [(0, f0['hips_pitch']), (0.24, 10.0), (0.50, 8.0), (0.90, 0.0)],
        'spine_p': [(0, f0['spine_p']), (0.10, 10.0), (0.24, 28.0), (0.50, 23.0), (0.75, 8.0), (0.90, 0.0)],
        'chest_p': [(0, f0['chest_p']), (0.24, 12.0), (0.50, 10.0), (0.75, 4.0), (0.90, 0.0)],
        'neck_p': [(0, f0['neck_p']), (0.24, -6.0), (0.50, -5.0), (0.90, 0.0)],
        'head_p': [(0, f0['head_p']), (0.24, -14.0), (0.50, -12.0), (0.75, -4.0), (0.90, 0.0)],
        'armL_abd': [(0, f0['armL_abd']), (0.10, 40.0), (0.24, 20.0), (0.50, 16.0), (0.75, 6.0), (0.90, 0.0)],
        'armR_abd': [(0, f0['armR_abd']), (0.10, 40.0), (0.24, 20.0), (0.50, 16.0), (0.75, 6.0), (0.90, 0.0)],
        'armL_pitch': [(0, f0['armL_pitch']), (0.24, 48.0), (0.50, 40.0), (0.78, 10.0), (0.90, 0.0)],
        'armR_pitch': [(0, f0['armR_pitch']), (0.24, 48.0), (0.50, 40.0), (0.78, 10.0), (0.90, 0.0)],
        'armL_elbow': [(0, f0['armL_elbow']), (0.24, 22.0), (0.50, 20.0), (0.78, 10.0), (0.90, 0.0)],
        'armR_elbow': [(0, f0['armR_elbow']), (0.24, 22.0), (0.50, 20.0), (0.78, 10.0), (0.90, 0.0)],
        'footL_h': [(0, f0['footL_h']), (0.09, 0.0), (0.90, 0.0)],
        'footR_h': [(0, f0['footR_h']), (0.10, 0.0), (0.90, 0.0)],
        'footL_pitch': [(0, f0['footL_pitch']), (0.09, 0.0), (0.90, 0.0)],
        'footR_pitch': [(0, f0['footR_pitch']), (0.10, 0.0), (0.90, 0.0)],
        'footL_x': [(0, f0['footL_x']), (0.09, 0.030), (0.40, 0.030), (0.90, D['footL_x'])],
        'footR_x': [(0, f0['footR_x']), (0.10, -0.030), (0.40, -0.030), (0.90, D['footR_x'])],
        'footL_z': [(0, f0['footL_z']), (0.45, f0['footL_z']), (0.90, D['footL_z'])],
        'footR_z': [(0, f0['footR_z']), (0.45, f0['footR_z']), (0.90, D['footR_z'])],
        'kneeL_out': [(0, f0['kneeL_out']), (0.24, 9.0), (0.90, 6.0)],
        'kneeR_out': [(0, f0['kneeR_out']), (0.24, 9.0), (0.90, 6.0)],
    }
    base = prep_tracks(tr)

    def f(t, D):
        s = neutral_spec(D)
        s.update({k: v for k, v in base(t, D).items() if k in tr})
        return s
    return f, 0.90


# =================================================================== Drop Down -> ends on the Land start pose (= Fall t=0)
def drop_down_fn(D, rig):
    f0 = fall0_spec(D, rig)
    tr = {
        'hips_y': [(0, D['hips_y']), (0.14, -0.055), (0.24, 0.010), (0.42, 0.060), (0.60, f0['hips_y'])],
        'hips_x': [(0, D['hips_x']), (0.14, 0.030), (0.24, 0.020), (0.42, 0.010), (0.60, f0['hips_x'])],
        'hips_pitch': [(0, 0.0), (0.14, 6.0), (0.30, 2.0), (0.60, f0['hips_pitch'])],
        'spine_p': [(0, 0.0), (0.14, 10.0), (0.35, 7.0), (0.60, f0['spine_p'])],
        'chest_p': [(0, 0.0), (0.14, 4.0), (0.35, 2.5), (0.60, f0['chest_p'])],
        'neck_p': [(0, 0.0), (0.14, -3.0), (0.60, f0['neck_p'])],
        'head_p': [(0, 0.0), (0.14, -3.0), (0.60, f0['head_p'])],
        'armL_pitch': [(0, 0.0), (0.14, -18.0), (0.32, 8.0), (0.60, f0['armL_pitch'])],
        'armR_pitch': [(0, 0.0), (0.14, -18.0), (0.32, 8.0), (0.60, f0['armR_pitch'])],
        'armL_abd': [(0, 0.0), (0.14, 12.0), (0.35, 26.0), (0.60, f0['armL_abd'])],
        'armR_abd': [(0, 0.0), (0.14, 12.0), (0.35, 26.0), (0.60, f0['armR_abd'])],
        'armL_elbow': [(0, 0.0), (0.14, 20.0), (0.42, 26.0), (0.60, f0['armL_elbow'])],
        'armR_elbow': [(0, 0.0), (0.14, 20.0), (0.42, 26.0), (0.60, f0['armR_elbow'])],
        'footL_x': [(0, D['footL_x']), (0.12, D['footL_x']), (0.35, 0.030), (0.60, f0['footL_x'])],
        'footR_x': [(0, D['footR_x']), (0.12, D['footR_x']), (0.35, -0.030), (0.60, f0['footR_x'])],
        'footL_z': [(0, D['footL_z']), (0.35, 0.100), (0.60, f0['footL_z'])],
        'footR_z': [(0, D['footR_z']), (0.35, -0.100), (0.60, f0['footR_z'])],
        'footL_h': [(0, 0.0), (0.16, 0.0), (0.26, 0.060), (0.42, 0.200), (0.60, f0['footL_h'])],
        'footR_h': [(0, 0.0), (0.16, 0.0), (0.26, 0.060), (0.42, 0.180), (0.60, f0['footR_h'])],
        'footL_pitch': [(0, 0.0), (0.16, -18.0), (0.30, -18.0), (0.60, f0['footL_pitch'])],
        'footR_pitch': [(0, 0.0), (0.16, -18.0), (0.30, -18.0), (0.60, f0['footR_pitch'])],
        'kneeL_out': [(0, 6.0), (0.30, 8.0), (0.60, f0['kneeL_out'])],
        'kneeR_out': [(0, 6.0), (0.30, 8.0), (0.60, f0['kneeR_out'])],
    }
    base = prep_tracks(tr)

    def f(t, D):
        s = neutral_spec(D)
        s.update({k: v for k, v in base(t, D).items() if k in tr})
        return s
    return f, 0.60


# =================================================================== Running Jump -> ends on the Jump Loop t=0 pose
def running_jump_fn(D, rig):
    ap = jump_apex_spec(D, rig)
    tr = {
        'hips_y': [(0, 0.020), (0.08, 0.010), (0.16, -0.050), (0.24, -0.095), (0.32, -0.030), (0.44, 0.095), (0.55, ap['hips_y'])],
        'hips_x': [(0, 0.000), (0.20, 0.018), (0.32, 0.028), (0.55, ap['hips_x'])],
        'hips_pitch': [(0, 4.0), (0.15, 6.0), (0.28, 4.0), (0.42, 2.0), (0.55, ap['hips_pitch'])],
        'spine_p': [(0, 8.0), (0.15, 10.0), (0.30, 6.0), (0.45, 4.0), (0.55, ap['spine_p'])],
        'chest_p': [(0, 4.0), (0.15, 4.0), (0.40, 2.0), (0.55, ap['chest_p'])],
        'spine_y': [(0, -3.0), (0.15, 0.0), (0.55, 0.0)],
        'chest_y': [(0, -3.0), (0.15, 0.0), (0.55, 0.0)],
        'neck_p': [(0, 0.0), (0.55, ap['neck_p'])],
        'head_p': [(0, -6.0), (0.30, -4.0), (0.55, ap['head_p'])],
        'armL_pitch': [(0, 35.0), (0.16, 10.0), (0.30, 30.0), (0.44, 42.0), (0.55, ap['armL_pitch'])],
        'armR_pitch': [(0, -35.0), (0.16, -5.0), (0.30, 22.0), (0.44, 40.0), (0.55, ap['armR_pitch'])],
        'armL_abd': [(0, 4.0), (0.30, 8.0), (0.55, ap['armL_abd'])],
        'armR_abd': [(0, 4.0), (0.30, 8.0), (0.55, ap['armR_abd'])],
        'armL_elbow': [(0, 58.0), (0.30, 48.0), (0.55, ap['armL_elbow'])],
        'armR_elbow': [(0, 58.0), (0.30, 48.0), (0.55, ap['armR_elbow'])],
        'footL_x': [(0, -0.120), (0.06, -0.150), (0.16, -0.175), (0.34, -0.060), (0.48, ap['footL_x']), (0.55, ap['footL_x'])],
        'footL_h': [(0, 0.0), (0.08, 0.0), (0.16, 0.070), (0.26, 0.190), (0.42, ap['footL_h']), (0.55, ap['footL_h'])],
        'footL_pitch': [(0, 0.0), (0.06, -8.0), (0.16, -32.0), (0.34, -20.0), (0.55, ap['footL_pitch'])],
        'footL_z': [(0, D['footL_z']), (0.55, ap['footL_z'])],
        'footR_x': [(0, 0.070), (0.15, 0.100), (0.24, 0.090), (0.34, 0.040), (0.45, -0.060), (0.55, ap['footR_x'])],
        'footR_h': [(0, 0.100), (0.09, 0.060), (0.15, 0.0), (0.26, 0.0), (0.34, 0.080), (0.45, 0.180), (0.55, ap['footR_h'])],
        'footR_pitch': [(0, 4.0), (0.15, 0.0), (0.26, -6.0), (0.34, -34.0), (0.45, -26.0), (0.55, ap['footR_pitch'])],
        'footR_z': [(0, D['footR_z']), (0.55, ap['footR_z'])],
        'kneeL_out': [(0, 6.0), (0.55, ap['kneeL_out'])],
        'kneeR_out': [(0, 6.0), (0.55, ap['kneeR_out'])],
    }
    base = prep_tracks(tr)

    def f(t, D):
        s = neutral_spec(D)
        s.update({k: v for k, v in base(t, D).items() if k in tr})
        return s
    return f, 0.55


# =================================================================== Roll Landing (authored) + Get Up
T_ROLL = 0.95
TUCK_X, TUCK_Y = 0.14, 0.04    # tucked ankle position in the hips frame (m)
ROLL_POLE = (-0.35, 0.90, 0.16)


def roll_end_spec(D):
    s = neutral_spec(D)
    s.update(dict(
        hips_x=0.035, hips_y=-0.095, hips_z=0.0, hips_pitch=12.0, hips_roll=0.0, hips_yaw=0.0,
        spine_p=26.0, chest_p=10.0, neck_p=-2.0, head_p=-12.0,
        armL_pitch=34.0, armR_pitch=34.0, armL_abd=8.0, armR_abd=8.0,
        armL_elbow=20.0 - ELB0, armR_elbow=20.0 - ELB0,
        footL_x=0.105, footL_z=0.115, footL_h=0.0, footL_pitch=0.0,
        footR_x=-0.165, footR_z=-0.115, footR_h=0.0, footR_pitch=0.0,
        kneeL_out=8.0, kneeR_out=8.0))
    return s


def roll_fn(D, rig, lift=None):
    """lift: optional callable(t) -> extra hips_y (ground-clearance auto-lift)."""
    f0 = fall0_spec(D, rig)
    re = roll_end_spec(D)
    tr = {
        'hips_x': [(0.00, f0['hips_x']), (0.07, 0.030), (0.16, 0.070), (0.30, 0.045), (0.46, 0.030),
                   (0.60, 0.030), (0.72, 0.035), (0.84, re['hips_x']), (0.95, re['hips_x'])],
        'hips_y': [(0.00, f0['hips_y']), (0.07, 0.020), (0.16, -0.155), (0.30, -0.360), (0.46, -0.360),
                   (0.60, -0.330), (0.72, -0.150), (0.84, re['hips_y']), (0.95, re['hips_y'])],
        'hips_pitch': [(0.00, f0['hips_pitch']), (0.07, 14.0), (0.16, 34.0), (0.30, 140.0), (0.46, 250.0),
                       (0.60, 340.0), (0.72, 368.0), (0.84, 372.0), (0.95, 372.0)],
        'spine_p': [(0.00, f0['spine_p']), (0.07, 16.0), (0.16, 46.0), (0.30, 52.0), (0.46, 52.0),
                    (0.60, 42.0), (0.72, 32.0), (0.84, re['spine_p']), (0.95, re['spine_p'])],
        'chest_p': [(0.00, f0['chest_p']), (0.07, 6.0), (0.16, 22.0), (0.30, 26.0), (0.46, 26.0),
                    (0.60, 18.0), (0.72, 14.0), (0.84, re['chest_p']), (0.95, re['chest_p'])],
        'neck_p': [(0.00, f0['neck_p']), (0.07, 0.0), (0.16, 15.0), (0.30, 20.0), (0.46, 20.0),
                   (0.60, 10.0), (0.72, 2.0), (0.84, re['neck_p']), (0.95, re['neck_p'])],
        'head_p': [(0.00, f0['head_p']), (0.07, -4.0), (0.16, 26.0), (0.30, 34.0), (0.46, 34.0),
                   (0.60, 14.0), (0.72, -4.0), (0.84, re['head_p']), (0.95, re['head_p'])],
        'armL_pitch': [(0.00, f0['armL_pitch']), (0.07, 30.0), (0.16, 68.0), (0.30, 72.0), (0.46, 72.0),
                       (0.60, 60.0), (0.72, 44.0), (0.84, re['armL_pitch']), (0.95, re['armL_pitch'])],
        'armR_pitch': [(0.00, f0['armR_pitch']), (0.07, 30.0), (0.16, 68.0), (0.30, 72.0), (0.46, 72.0),
                       (0.60, 60.0), (0.72, 44.0), (0.84, re['armR_pitch']), (0.95, re['armR_pitch'])],
        'armL_abd': [(0.00, f0['armL_abd']), (0.07, 25.0), (0.16, 8.0), (0.30, 4.0), (0.46, 4.0),
                     (0.60, 6.0), (0.84, re['armL_abd']), (0.95, re['armL_abd'])],
        'armR_abd': [(0.00, f0['armR_abd']), (0.07, 25.0), (0.16, 8.0), (0.30, 4.0), (0.46, 4.0),
                     (0.60, 6.0), (0.84, re['armR_abd']), (0.95, re['armR_abd'])],
        'armL_elbow': [(0.00, f0['armL_elbow']), (0.07, 22.0), (0.16, 12.0), (0.30, 66.0), (0.46, 66.0),
                       (0.60, 46.0), (0.84, re['armL_elbow']), (0.95, re['armL_elbow'])],
        'armR_elbow': [(0.00, f0['armR_elbow']), (0.07, 22.0), (0.16, 12.0), (0.30, 66.0), (0.46, 66.0),
                       (0.60, 46.0), (0.84, re['armR_elbow']), (0.95, re['armR_elbow'])],
        'hips_roll': [(0.0, 0.0), (0.95, 0.0)],
        'kneeL_out': [(0.0, 8.0), (0.95, 8.0)],
        'kneeR_out': [(0.0, 8.0), (0.95, 8.0)],
    }
    base = prep_tracks(tr)

    # grounded/falling foot targets for each side (world x, z) at the start and end of the roll
    foot_info = {
        'L': dict(fx=f0['footL_x'], fz=f0['footL_z'], fh=f0['footL_h'], fp=f0['footL_pitch'],
                  cx=0.085, cz=0.105, ex=re['footL_x'], ez=re['footL_z'], t_contact=0.07, sg=1.0),
        'R': dict(fx=f0['footR_x'], fz=f0['footR_z'], fh=f0['footR_h'], fp=f0['footR_pitch'],
                  cx=-0.045, cz=-0.105, ex=re['footR_x'], ez=re['footR_z'], t_contact=0.08, sg=-1.0),
    }
    TUCK_P = -15.0

    def f(t, D):
        s = neutral_spec(D)
        s.update({k: v for k, v in base(t, D).items() if k in tr})
        hy = s['hips_y']
        if lift is not None:
            hy += lift(t)
            s['hips_y'] = hy
        phi = s['hips_pitch']
        Rz = R.q2m(R.qof((R.Z, -phi)))
        for side, sg in (('L', 1.0), ('R', -1.0)):
            fi = foot_info[side]
            # --- world target A: start-of-clip falling foot -> planted contact foot
            y_start = rig.ankle_y_for(fi['fp'], side=side) + fi['fh']
            y_contact = rig.ankle_y_for(0.0, side=side)
            u = sstep(0.0, fi['t_contact'], t)
            ax_w = fi['fx'] + (fi['cx'] - fi['fx']) * u
            az_w = fi['fz'] + (fi['cz'] - fi['fz']) * u
            ay_w = y_start + (y_contact - y_start) * u
            ap_w = fi['fp'] * (1.0 - u)
            # --- tuck target in the hips frame
            vb = np.array([TUCK_X, TUCK_Y, sg * 0.095])
            vw = Rz @ vb
            tx = s['hips_x'] + vw[0]
            ty = hy + vw[1]
            tz = s['hips_z'] + vw[2]
            tp = TUCK_P
            # --- end target: ROLL_END planted foot
            ex, ez, ey, ep = fi['ex'], fi['ez'], y_contact, 0.0
            pole = None
            pole_def = np.array([math.cos(math.radians(8.0)), 0.0, sg * math.sin(math.radians(8.0))])
            pole_tuck = Rz @ np.array([ROLL_POLE[0], ROLL_POLE[1], sg * ROLL_POLE[2]])
            if t <= 0.14:
                x, z_, y_, p_ = ax_w, az_w, ay_w, ap_w
            elif t < 0.20:
                w = sstep(0.14, 0.20, t)
                x = ax_w + (tx - ax_w) * w; z_ = az_w + (tz - az_w) * w
                y_ = ay_w + (ty - ay_w) * w; p_ = ap_w + (tp - ap_w) * w
                pole = pole_def * (1.0 - w) + pole_tuck * w
                pole = pole / np.linalg.norm(pole)
            elif t <= 0.70:
                x, z_, y_, p_ = tx, tz, ty, tp
                pole = pole_tuck
            elif t < 0.80:
                w = sstep(0.70, 0.80, t)
                x = tx + (ex - tx) * w; z_ = tz + (ez - tz) * w
                y_ = ty + (ey - ty) * w; p_ = tp + (ep - tp) * w
                pole = pole_tuck * (1.0 - w) + pole_def * w
                pole = pole / np.linalg.norm(pole)
            else:
                x, z_, y_, p_ = ex, ez, ey, ep
            s['foot%s_x' % side] = x
            s['foot%s_z' % side] = z_
            s['foot%s_h' % side] = y_ - rig.ankle_y_for(p_, side=side)
            s['foot%s_pitch' % side] = p_
            if pole is not None:
                s['knee%s_pole' % side] = pole
        clamp_hips(s, rig)
        return s
    return f, T_ROLL


def getup_fn(D, rig):
    re = roll_end_spec(D)
    tr = {
        'hips_x': [(0.00, re['hips_x']), (0.30, 0.055), (0.62, 0.015), (0.95, D['hips_x']), (1.05, D['hips_x'])],
        'hips_y': [(0.00, re['hips_y']), (0.30, -0.085), (0.62, -0.015), (0.95, D['hips_y']), (1.05, D['hips_y'])],
        'hips_pitch': [(0.00, 12.0), (0.30, 10.0), (0.62, 4.0), (0.95, 0.0), (1.05, 0.0)],
        'spine_p': [(0.00, re['spine_p']), (0.30, 22.0), (0.62, 6.0), (0.95, 0.0), (1.05, 0.0)],
        'chest_p': [(0.00, re['chest_p']), (0.30, 9.0), (0.62, 2.0), (0.95, 0.0), (1.05, 0.0)],
        'neck_p': [(0.00, re['neck_p']), (0.30, -4.0), (0.62, -1.0), (0.95, 0.0), (1.05, 0.0)],
        'head_p': [(0.00, re['head_p']), (0.30, -16.0), (0.62, -4.0), (0.95, 0.0), (1.05, 0.0)],
        'armL_pitch': [(0.00, re['armL_pitch']), (0.30, 40.0), (0.62, 8.0), (0.95, 0.0), (1.05, 0.0)],
        'armR_pitch': [(0.00, re['armR_pitch']), (0.30, 40.0), (0.62, 8.0), (0.95, 0.0), (1.05, 0.0)],
        'armL_abd': [(0.00, re['armL_abd']), (0.30, 8.0), (0.62, 4.0), (0.95, 0.0), (1.05, 0.0)],
        'armR_abd': [(0.00, re['armR_abd']), (0.30, 8.0), (0.62, 4.0), (0.95, 0.0), (1.05, 0.0)],
        'armL_elbow': [(0.00, re['armL_elbow']), (0.30, 20.0), (0.62, 4.0), (0.95, 0.0), (1.05, 0.0)],
        'armR_elbow': [(0.00, re['armR_elbow']), (0.30, 20.0), (0.62, 4.0), (0.95, 0.0), (1.05, 0.0)],
        'footL_x': [(0.00, re['footL_x']), (0.40, re['footL_x']), (0.50, 0.060), (0.66, D['footL_x']), (1.05, D['footL_x'])],
        'footL_z': [(0.00, re['footL_z']), (0.40, re['footL_z']), (0.50, 0.108), (0.66, D['footL_z']), (1.05, D['footL_z'])],
        'footL_h': [(0.00, 0.0), (0.42, 0.0), (0.50, 0.040), (0.58, 0.040), (0.66, 0.0), (1.05, 0.0)],
        'footL_pitch': [(0.00, 0.0), (0.44, 0.0), (0.50, -12.0), (0.58, -9.0), (0.64, 0.0), (1.05, 0.0)],
        'footR_x': [(0.00, re['footR_x']), (0.62, re['footR_x']), (0.72, -0.060), (0.90, D['footR_x']), (1.05, D['footR_x'])],
        'footR_z': [(0.00, re['footR_z']), (0.62, re['footR_z']), (0.72, -0.108), (0.90, D['footR_z']), (1.05, D['footR_z'])],
        'footR_h': [(0.00, 0.0), (0.64, 0.0), (0.72, 0.040), (0.82, 0.040), (0.90, 0.0), (1.05, 0.0)],
        'footR_pitch': [(0.00, 0.0), (0.66, 0.0), (0.72, -12.0), (0.82, -9.0), (0.88, 0.0), (1.05, 0.0)],
        'kneeL_out': [(0.00, 8.0), (0.66, 6.0), (1.05, 6.0)],
        'kneeR_out': [(0.00, 8.0), (0.90, 6.0), (1.05, 6.0)],
    }
    base = prep_tracks(tr)
    dur = 1.05

    def f(t, D):
        s = neutral_spec(D)
        s.update({k: v for k, v in base(t, D).items() if k in tr})
        clamp_hips(s, rig)
        return s
    return f, dur


# =================================================================== Climb Down (v8: shallower deep-crouch end so the robe stays off the floor)
def climb_down_fn(D, rig):
    tr = {
        'hips_y': [(0, D['hips_y']), (0.35, -0.095), (0.70, -0.134), (1.00, -0.132)],
        'hips_x': [(0, D['hips_x']), (0.35, 0.035), (0.70, 0.048), (1.00, 0.048)],
        'hips_pitch': [(0, 0.0), (0.35, 8.0), (0.70, 10.0), (1.00, 10.0)],
        'spine_p': [(0, 0.0), (0.35, 14.0), (0.70, 17.0), (1.00, 17.0)],
        'chest_p': [(0, 0.0), (0.35, 7.0), (0.70, 8.0), (1.00, 8.0)],
        'head_p': [(0, 0.0), (0.35, -10.0), (0.70, -12.0), (1.00, -12.0)],
        'armL_pitch': [(0, 0.0), (0.25, 72.0), (0.55, 78.0), (0.80, 62.0), (1.00, 58.0)],
        'armR_pitch': [(0, 0.0), (0.25, 72.0), (0.55, 78.0), (0.80, 62.0), (1.00, 58.0)],
        'armL_abd': [(0, 0.0), (0.25, 12.0), (0.70, 14.0), (1.00, 14.0)],
        'armR_abd': [(0, 0.0), (0.25, 12.0), (0.70, 14.0), (1.00, 14.0)],
        'armL_elbow': [(0, 0.0), (0.25, 16.0), (0.55, 26.0), (0.80, 36.0), (1.00, 40.0)],
        'armR_elbow': [(0, 0.0), (0.25, 16.0), (0.55, 26.0), (0.80, 36.0), (1.00, 40.0)],
        'footR_x': [(0, D['footR_x']), (0.15, D['footR_x']), (0.32, -0.140), (0.70, -0.140), (1.00, -0.140)],
        'footR_h': [(0, 0.0), (0.15, 0.0), (0.22, 0.045), (0.30, 0.045), (0.36, 0.0), (1.00, 0.0)],
        'footR_pitch': [(0, 0.0), (0.15, 0.0), (0.24, -14.0), (0.32, -6.0), (0.36, 0.0), (1.00, 0.0)],
        'footL_x': [(0, D['footL_x']), (0.30, D['footL_x']), (0.55, -0.030), (1.00, -0.030)],
        'footL_h': [(0, 0.0), (0.30, 0.0), (0.38, 0.040), (0.48, 0.040), (0.55, 0.0), (1.00, 0.0)],
        'footL_pitch': [(0, 0.0), (0.32, 0.0), (0.40, -10.0), (0.50, -8.0), (0.55, 0.0), (1.00, 0.0)],
    }
    base = prep_tracks(tr)

    def f(t, D):
        s = dict(D)
        s.update({k: v for k, v in base(t, D).items() if k in tr})
        return clamp_hips(s, rig)
    return f, 1.00
