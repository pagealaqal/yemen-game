"""Core rig/IK utilities for authoring SANAA-003 procedural clips (v7).

Loads v6 GLB (approved geometry/skin/materials/images + retargeted idle/walk/run/jump),
extracts the retargeted Idle t=0 pose as the STAND reference, and solves poses
(hips + spine/arms deltas + world foot targets) into local joint quaternions by
analytic 2-bone leg IK with a sole-exact ground solve.
"""
import json, struct, math, os
import numpy as np

ROOT = '/home/user/agent-state/workspace/sanaa-side-edit/'
V6 = ROOT + 'anim-copy/sanaa-003-player-rigged-v6.glb'
V5 = ROOT + 'anim-copy/sanaa-003-player-rigged-v5.glb'
BASE_SRC = ROOT + 'anim-copy/base-character.glb'

# ------------------------------------------------------------------ io

def read_glb(path):
    d = open(path, 'rb').read()
    assert d[:4] == b'glTF'
    off = 12; chunks = []
    while off < len(d):
        clen, ctype = struct.unpack('<I4s', d[off:off + 8]); off += 8
        chunks.append((ctype, d[off:off + clen])); off += clen
    return json.loads(chunks[0][1].decode()), bytearray(chunks[1][1])

def write_glb(path, j, b):
    while len(b) % 4: b.append(0)
    j['buffers'][0]['byteLength'] = len(b)
    js = json.dumps(j, separators=(',', ':')).encode()
    while len(js) % 4: js += b' '
    total = 12 + 8 + len(js) + 8 + len(b)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(js), b'JSON')); f.write(js)
        f.write(struct.pack('<I4s', len(b), b'BIN\x00')); f.write(bytes(b))

def acc_arr(j, b, idx):
    a = j['accessors'][idx]; bv = j['bufferViews'][a['bufferView']]
    dt = {5125: '<u4', 5126: '<f4', 5121: '<u1', 5120: '<i1', 5123: '<u2'}[a['componentType']]
    nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
    off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    return np.frombuffer(bytes(b), dtype=dt, count=a['count'] * nc, offset=off).reshape(a['count'], nc).copy()

# ------------------------------------------------------------------ quaternion math

def qmul(a, b):
    x1, y1, z1, w1 = a; x2, y2, z2, w2 = b
    return np.array([w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
                     w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
                     w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
                     w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2])

def qconj(q):
    return np.array([-q[0], -q[1], -q[2], q[3]])

def qnorm(q):
    q = np.asarray(q, float); n = np.linalg.norm(q)
    return q / n if n > 0 else np.array([0, 0, 0, 1.0])

def qaxis(axis, deg):
    a = math.radians(deg) * 0.5; s = math.sin(a)
    v = np.asarray(axis, float); v = v / np.linalg.norm(v)
    return np.array([v[0] * s, v[1] * s, v[2] * s, math.cos(a)])

def qof(*ops):
    out = np.array([0.0, 0.0, 0.0, 1.0])
    for axis, deg in ops:
        out = qmul(out, qaxis(axis, deg))
    return out

def q2m(q):
    x, y, z, w = q
    n = math.sqrt(x * x + y * y + z * z + w * w); x, y, z, w = x / n, y / n, z / n, w / n
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])

def m2q(R):
    R = np.asarray(R, float)
    tr = R[0, 0] + R[1, 1] + R[2, 2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2
        w = 0.25 * s; x = (R[2, 1] - R[1, 2]) / s; y = (R[0, 2] - R[2, 0]) / s; z = (R[1, 0] - R[0, 1]) / s
    elif R[0, 0] > R[1, 1] and R[0, 0] > R[2, 2]:
        s = math.sqrt(1.0 + R[0, 0] - R[1, 1] - R[2, 2]) * 2
        w = (R[2, 1] - R[1, 2]) / s; x = 0.25 * s; y = (R[0, 1] + R[1, 0]) / s; z = (R[0, 2] + R[2, 0]) / s
    elif R[1, 1] > R[2, 2]:
        s = math.sqrt(1.0 + R[1, 1] - R[0, 0] - R[2, 2]) * 2
        w = (R[0, 2] - R[2, 0]) / s; x = (R[0, 1] + R[1, 0]) / s; y = 0.25 * s; z = (R[1, 2] + R[2, 1]) / s
    else:
        s = math.sqrt(1.0 + R[2, 2] - R[0, 0] - R[1, 1]) * 2
        w = (R[1, 0] - R[0, 1]) / s; x = (R[0, 2] + R[2, 0]) / s; y = (R[1, 2] + R[2, 1]) / s; z = 0.25 * s
    q = np.array([x, y, z, w]); return q / np.linalg.norm(q)

def qrot_between(a, b):
    """quaternion of the minimal rotation taking unit vector a to unit vector b."""
    a = np.asarray(a, float); a = a / np.linalg.norm(a)
    b = np.asarray(b, float); b = b / np.linalg.norm(b)
    v = np.cross(a, b); c = float(np.dot(a, b)); s = float(np.linalg.norm(v))
    if s < 1e-12:
        if c > 0: return np.array([0.0, 0.0, 0.0, 1.0])
        p = np.array([1.0, 0.0, 0.0]) if abs(a[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
        ax = np.cross(a, p); ax /= np.linalg.norm(ax)
        return np.array([ax[0], ax[1], ax[2], 0.0])
    q = np.array([v[0], v[1], v[2], 1.0 + c])
    return q / np.linalg.norm(q)

def qslerp(q0, q1, u):
    q0 = qnorm(q0); q1 = qnorm(q1)
    d = float(np.dot(q0, q1))
    if d < 0: q1 = -q1; d = -d
    if d > 0.9995:
        return qnorm(q0 * (1 - u) + q1 * u)
    th = math.acos(min(1.0, max(-1.0, d))); st = math.sin(th)
    return qnorm(math.sin((1 - u) * th) / st * q0 + math.sin(u * th) / st * q1)

Z = np.array([0.0, 0.0, 1.0]); X = np.array([1.0, 0.0, 0.0]); Y = np.array([0.0, 1.0, 0.0])

# ------------------------------------------------------------------ skeleton

class Rig:
    def __init__(self, j, b):
        self.j = j; self.b = b
        names = {i: n.get('name') for i, n in enumerate(j['nodes'])}
        self.names = names
        self.idx = {v: k for k, v in names.items()}
        parent = {}
        for i, n in enumerate(j['nodes']):
            for c in n.get('children', []): parent[c] = i
        self.parent = parent
        # rest world positions
        def world(i):
            M = np.eye(4)
            T = np.array(j['nodes'][i].get('translation', [0, 0, 0]), float)
            R = q2m(j['nodes'][i].get('rotation', [0, 0, 0, 1])) if 'rotation' in j['nodes'][i] else np.eye(3)
            M[:3, :3] = R; M[:3, 3] = T
            if i in parent: return world(parent[i]) @ M
            return M
        self.rest_world = {i: world(i) for i in range(len(j['nodes']))}
        self.JPOS = {nm: self.rest_world[self.idx[nm]][:3, 3].copy() for nm in self.idx}
        self.JPARENT = {names[i]: names[parent[i]] if i in parent else None for i in range(len(j['nodes']))}
        self.JOINTS = ['hips', 'spine', 'chest', 'neck', 'head',
                       'shoulder.L', 'upperarm.L', 'forearm.L', 'hand.L',
                       'shoulder.R', 'upperarm.R', 'forearm.R', 'hand.R',
                       'thigh.L', 'shin.L', 'foot.L', 'thigh.R', 'shin.R', 'foot.R']
        # mesh reference: ground & sole tables
        prim0 = j['meshes'][0]['primitives'][0]
        P0 = acc_arr(j, b, prim0['attributes']['POSITION']).astype(float)
        self.ground = float(P0[:, 1].min())
        WJ = acc_arr(j, b, prim0['attributes']['JOINTS_0'])
        WW = acc_arr(j, b, prim0['attributes']['WEIGHTS_0']).astype(float)
        self.sole = {}
        for s in ('L', 'R'):
            ji = self.idx['foot.' + s]
            k = j['skins'][0]['joints'].index(ji)
            sel = np.where((WJ[:, 0] == k) & (WW[:, 0] > 0.5))[0]
            rel = P0[sel] - self.JPOS['foot.' + s]
            self.sole[s] = rel
        # bone vectors (rest local), per side (L/R mirror in z)
        self.a_hat = {}; self.b_hat = {}
        for s in ('L', 'R'):
            av = self.JPOS['shin.' + s] - self.JPOS['thigh.' + s]
            bv = self.JPOS['foot.' + s] - self.JPOS['shin.' + s]
            self.a_hat[s] = av / np.linalg.norm(av); self.b_hat[s] = bv / np.linalg.norm(bv)
        self.a_vec = self.JPOS['shin.L'] - self.JPOS['thigh.L']
        self.b_vec = self.JPOS['foot.L'] - self.JPOS['shin.L']
        self.L1 = float(np.linalg.norm(self.a_vec)); self.L2 = float(np.linalg.norm(self.b_vec))
        self.LMAX = self.L1 + self.L2 - 0.0008
        self._extract_stand()

    # -------- retargeted idle t=0 = STAND
    def _extract_stand(self):
        j, b = self.j, self.b
        idle = [a for a in j['animations'] if a['name'] in ('idle', 'Idle')][0]
        ch = {}
        for c in idle['channels']:
            s = idle['samplers'][c['sampler']]
            ch[(self.names[c['target']['node']], c['target']['path'])] = (
                acc_arr(j, b, s['input']).ravel().astype(float), acc_arr(j, b, s['output']).astype(float))
        self.stand_q = {}
        for nm in self.JOINTS:
            if (nm, 'rotation') in ch:
                q = ch[(nm, 'rotation')][1][0].astype(float)
                if q[3] < 0: q = -q
                self.stand_q[nm] = qnorm(q)
            else:
                self.stand_q[nm] = np.array([0.0, 0.0, 0.0, 1.0])
        self.stand_hips = ch[('hips', 'translation')][1][0].astype(float)
        # world foot positions of idle t=0 (via FK)
        W = self.fk(self.stand_q, self.stand_hips)
        self.stand_foot = {s: W[self.idx['foot.' + s]][:3, 3].copy() for s in ('L', 'R')}
        self.stand_knee = {s: W[self.idx['shin.' + s]][:3, 3].copy() for s in ('L', 'R')}

    def fk(self, quats, hips_t, extra=None):
        """world matrices for all nodes given local quats for JOINTS (others identity/rest)."""
        W = {}
        for i in range(len(self.j['nodes'])):
            n = self.j['nodes'][i]; nm = self.names[i]
            if nm == 'hips' and hips_t is not None:
                T = np.asarray(hips_t, float)
            else:
                T = np.array(n.get('translation', [0, 0, 0]), float)
            q = quats.get(nm, np.array([0., 0., 0., 1.]))
            R = q2m(q)
            M = np.eye(4); M[:3, :3] = R; M[:3, 3] = T
            W[i] = W[self.parent[i]] @ M if i in self.parent else M
        if extra:
            for nm, q in extra.items():
                pass
        return W

    def min_sole(self, R, side):
        """lowest sole vertex offset (in world y) below the ankle for foot world rotation R."""
        p = self.sole[side]
        return float(np.min(p @ R[1, :]))   # (R @ p).y = p . R_row1

    def solve(self, spec):
        """spec: dict of scalar channels -> (quats dict, hips translation)."""
        q = {}
        qh = self.stand_q['hips']
        q['hips'] = qnorm(qmul(qmul(qaxis(Y, spec['hips_yaw']), qh),
                               qof((Z, -spec['hips_pitch']), (X, spec['hips_roll']))))
        R_hips = q2m(q['hips'])
        hp = np.array([spec['hips_x'], spec['hips_y'], spec['hips_z']], float)
        for nm, pnm in (('spine', 'spine_p'), ('chest', 'chest_p')):
            pass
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
        # legs: world IK
        for s, sg in (('L', 1.0), ('R', -1.0)):
            fq = qnorm(qmul(qaxis(Y, spec['foot%s_yaw' % s]),
                            qof((Z, spec['foot%s_pitch' % s]), (X, spec['foot%s_roll' % s]))))
            Rf = q2m(fq)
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
            pv = q2m(qaxis(Y, spec['foot%s_yaw' % s])) @ np.array([math.cos(math.radians(out)), 0.0, sg * math.sin(math.radians(out))])
            w = pv - np.dot(pv, u) * u
            nw = np.linalg.norm(w)
            if nw < 1e-6:
                w = np.array([1.0, 0.0, 0.0]) - u[0] * u; nw = np.linalg.norm(w)
            w = w / nw
            knee = hj + a * u + h * w
            thigh_dir = (knee - hj); thigh_dir /= np.linalg.norm(thigh_dir)
            shin_dir = (ankle - knee); shin_dir /= np.linalg.norm(shin_dir)
            tl = R_hips.T @ thigh_dir
            qth = qrot_between(self.a_hat[s], tl)
            Rth = q2m(qth)
            d2 = (R_hips @ Rth).T @ shin_dir
            qsh = qrot_between(self.b_hat[s], d2)
            Rpar = R_hips @ Rth @ q2m(qsh)
            qft = m2q(Rpar.T @ Rf)
            q['thigh.' + s] = qnorm(qth); q['shin.' + s] = qnorm(qsh); q['foot.' + s] = qnorm(qft)
        return q, hp

# ------------------------------------------------------------------ defaults (STAND)

def make_defaults(rig):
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
        'kneeL_out': 22.0, 'kneeR_out': 22.0,
    }

if __name__ == '__main__':
    j, b = read_glb(V6)
    rig = Rig(j, b)
    D = make_defaults(rig)
    print('ground', rig.ground, 'L1', rig.L1, 'L2', rig.L2)
    print('stand hips', rig.stand_hips.round(4))
    print('stand foot L', rig.stand_foot['L'].round(4), 'R', rig.stand_foot['R'].round(4))
    print('sole min L', rig.min_sole(np.eye(3), 'L'), 'R', rig.min_sole(np.eye(3), 'R'))
    # test knee out calibration
    for out in (0.0, 4.0, 8.0, 12.0, 16.0):
        D2 = dict(D); D2['kneeL_out'] = out; D2['kneeR_out'] = out
        q, hp = rig.solve(D2)
        W = rig.fk(q, hp)
        knee = W[rig.idx['shin.L']][:3, 3]
        err = np.linalg.norm(knee - rig.stand_knee['L'])
        # quat error vs idle
        ang = 2 * math.degrees(math.acos(min(1.0, abs(float(np.dot(q['thigh.L'], rig.stand_q['thigh.L']))))))
        ang2 = 2 * math.degrees(math.acos(min(1.0, abs(float(np.dot(q['shin.L'], rig.stand_q['shin.L']))))))
        print(f"out={out:4.1f} knee_err={err*1000:6.2f}mm thigh_err={ang:5.2f} shin_err={ang2:5.2f}")
