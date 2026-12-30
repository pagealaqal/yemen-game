"""Core rig/IK utilities for authoring SANAA-003 procedural clips (v8).

v8 rule: EVERY clip is authored here for SANAA-003 itself. No pose, keyframe or
byte of the retargeted base-character clips (v5/v6) is used. The neutral STAND
pose is the t=0 pose of our own authored Idle clip (rest-based stance, planted
feet solved by IK), not the old retargeted idle pose.
"""
import json, struct, math, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import rig26 as R

ROOT = R.ROOT
V6 = R.V6  # geometry/skin/materials/images carrier only (no animation data is kept)

Z, X, Y = R.Z, R.X, R.Y
qof, qmul, qnorm, qslerp, qaxis = R.qof, R.qmul, R.qnorm, R.qslerp, R.qaxis


class Rig8(R.Rig):
    """Same skeleton as v6, but the neutral STAND is supplied by the caller."""

    def __init__(self, j, b):
        super().__init__(j, b)   # bootstrap: parent extracts the v6 idle pose
        self.set_stand({nm: np.array([0.0, 0.0, 0.0, 1.0]) for nm in self.JOINTS},
                       np.array([0.0, 0.03, 0.0]))   # reset to the rest pose

    def set_stand(self, q, hips):
        self.stand_q = {nm: qnorm(q[nm]) for nm in self.JOINTS}
        self.stand_hips = np.asarray(hips, float)
        W = self.fk(self.stand_q, self.stand_hips)
        self.stand_foot = {s: W[self.idx['foot.' + s]][:3, 3].copy() for s in ('L', 'R')}
        self.stand_knee = {s: W[self.idx['shin.' + s]][:3, 3].copy() for s in ('L', 'R')}

    def solve(self, spec):
        """spec: dict of scalar channels -> (quats dict, hips translation).
        Optional world-space knee poles: spec['kneeL_pole'], spec['kneeR_pole']."""
        q = {}
        qh = self.stand_q['hips']
        q['hips'] = qnorm(qmul(qmul(qaxis(Y, spec['hips_yaw']), qh),
                               qof((Z, -spec['hips_pitch']), (X, spec['hips_roll']))))
        R_hips = R.q2m(q['hips'])
        hp = np.array([spec['hips_x'], spec['hips_y'], spec['hips_z']], float)
        q['spine'] = qnorm(qmul(self.stand_q['spine'], qof((Z, -spec['spine_p']), (Y, spec['spine_y']), (X, spec['spine_r']))))
        q['chest'] = qnorm(qmul(self.stand_q['chest'], qof((Z, -spec['chest_p']), (Y, spec['chest_y']), (X, spec['chest_r']))))
        q['neck'] = qnorm(qmul(self.stand_q['neck'], qof((Z, -spec['neck_p']), (Y, spec['neck_y']))))
        q['head'] = qnorm(qmul(self.stand_q['head'], qof((Z, -spec['head_p']), (Y, spec['head_y']), (X, spec['head_r']))))
        for s, sg in (('L', 1.0), ('R', -1.0)):
            q['shoulder.' + s] = self.stand_q['shoulder.' + s]
            q['upperarm.' + s] = qnorm(qmul(self.stand_q['upperarm.' + s],
                                            qof((Z, spec['arm%s_pitch' % s]), (X, -sg * spec['arm%s_abd' % s]),
                                                (Y, sg * spec['arm%s_tw' % s]))))
            q['forearm.' + s] = qnorm(qmul(self.stand_q['forearm.' + s], qof((Z, spec['arm%s_elbow' % s]))))
            q['hand.' + s] = qnorm(qmul(self.stand_q['hand.' + s], qof((Z, spec['arm%s_wrist' % s]))))
        for s, sg in (('L', 1.0), ('R', -1.0)):
            fq = qnorm(qmul(qaxis(Y, spec['foot%s_yaw' % s]),
                            qof((Z, spec['foot%s_pitch' % s]), (X, spec['foot%s_roll' % s]))))
            Rf = R.q2m(fq)
            ankle_y = self.ground + spec['foot%s_h' % s] - self.min_sole(Rf, s)
            ankle = np.array([spec['foot%s_x' % s], ankle_y, spec['foot%s_z' % s]], float)
            hj = hp + R_hips @ (self.JPOS['thigh.' + s] - self.JPOS['hips'])
            d = ankle - hj
            L = float(np.linalg.norm(d))
            if L > self.LMAX: d = d * (self.LMAX / L); L = self.LMAX
            if L < 1e-5: L = 1e-5
            u = d / L
            a = (self.L1 ** 2 - self.L2 ** 2 + L * L) / (2 * L)
            h = math.sqrt(max(self.L1 ** 2 - a * a, 0.0))
            out = spec['knee%s_out' % s]
            if ('knee%s_pole' % s) in spec:
                pv = np.asarray(spec['knee%s_pole' % s], float)
            else:
                pv = R.q2m(qaxis(Y, spec['foot%s_yaw' % s])) @ np.array(
                    [math.cos(math.radians(out)), 0.0, sg * math.sin(math.radians(out))])
            w = pv - np.dot(pv, u) * u
            nw = np.linalg.norm(w)
            if nw < 1e-6:
                w = np.array([1.0, 0.0, 0.0]) - u[0] * u; nw = np.linalg.norm(w)
            w = w / nw
            knee = hj + a * u + h * w
            thigh_dir = (knee - hj); thigh_dir /= np.linalg.norm(thigh_dir)
            shin_dir = (ankle - knee); shin_dir /= np.linalg.norm(shin_dir)
            tl = R_hips.T @ thigh_dir
            qth = R.qrot_between(self.a_hat[s], tl)
            Rth = R.q2m(qth)
            d2 = (R_hips @ Rth).T @ shin_dir
            qsh = R.qrot_between(self.b_hat[s], d2)
            Rpar = R_hips @ Rth @ R.q2m(qsh)
            qft = R.m2q(Rpar.T @ Rf)
            q['thigh.' + s] = qnorm(qth); q['shin.' + s] = qnorm(qsh); q['foot.' + s] = qnorm(qft)
        return q, hp

    def ankle_y_for(self, pitch_deg, roll_deg=0.0, yaw_deg=0.0, side='L'):
        fq = qnorm(qmul(qaxis(Y, yaw_deg), qof((Z, pitch_deg), (X, roll_deg))))
        return self.ground - self.min_sole(R.q2m(fq), side)


def make_defaults(rig, knee_out=6.0):
    fl = rig.stand_foot['L']; fr = rig.stand_foot['R']
    return {
        'hips_x': float(rig.stand_hips[0]), 'hips_y': float(rig.stand_hips[1]), 'hips_z': float(rig.stand_hips[2]),
        'hips_yaw': 0.0, 'hips_pitch': 0.0, 'hips_roll': 0.0,
        'spine_p': 0.0, 'spine_y': 0.0, 'spine_r': 0.0,
        'chest_p': 0.0, 'chest_y': 0.0, 'chest_r': 0.0,
        'neck_p': 0.0, 'neck_y': 0.0,
        'head_p': 0.0, 'head_y': 0.0, 'head_r': 0.0,
        'armL_pitch': 0.0, 'armL_abd': 0.0, 'armL_tw': 0.0, 'armL_elbow': 0.0, 'armL_wrist': 0.0,
        'armR_pitch': 0.0, 'armR_abd': 0.0, 'armR_tw': 0.0, 'armR_elbow': 0.0, 'armR_wrist': 0.0,
        'footL_x': float(fl[0]), 'footL_z': float(fl[2]), 'footL_h': 0.0,
        'footL_pitch': 0.0, 'footL_yaw': 0.0, 'footL_roll': 0.0,
        'footR_x': float(fr[0]), 'footR_z': float(fr[2]), 'footR_h': 0.0,
        'footR_pitch': 0.0, 'footR_yaw': 0.0, 'footR_roll': 0.0,
        'kneeL_out': float(knee_out), 'kneeR_out': float(knee_out),
    }


if __name__ == '__main__':
    j, b = R.read_glb(V6)
    rig = Rig8(j, b)
    D = make_defaults(rig)
    print('ground', rig.ground, 'L1', rig.L1, 'L2', rig.L2)
    print('rest stand hips', rig.stand_hips, 'foot L', rig.stand_foot['L'], 'R', rig.stand_foot['R'])
    print('defaults hips_y', D['hips_y'], 'footL', D['footL_x'], D['footL_z'])
