"""Build skeleton + skin weights + 4 animations (idle, walk, run, jump) for the approved SANAA-003 player GLB.

Input : rig-work/approved.glb (unchanged geometry/materials; 2 primitives: 0 = body, 1 = head)
Output: rig-work/player-rigged.glb

Pure python/numpy, free tools only.
"""
import json, struct, math, os, sys
import numpy as np
sys.path.insert(0, '/home/user/agent-state/workspace/sanaa-side-edit/face-work')
from lib3d import islands as mesh_islands

WD = '/home/user/agent-state/workspace/sanaa-side-edit/rig-work/'
SRC = WD + 'approved.glb'
DST = WD + 'player-rigged-v4.glb'

# ------------------------------------------------------------------ IO helpers

def read_glb(path):
    d = open(path, 'rb').read()
    assert d[:4] == b'glTF'
    off = 12; chunks = []
    while off < len(d):
        clen, ctype = struct.unpack('<I4s', d[off:off + 8]); off += 8
        chunks.append((ctype, d[off:off + clen])); off += clen
    return json.loads(chunks[0][1].decode()), bytearray(chunks[1][1])


def acc_arr(j, b, idx):
    a = j['accessors'][idx]; bv = j['bufferViews'][a['bufferView']]
    dt = {5125: '<u4', 5126: '<f4', 5121: '<u1', 5120: '<i1', 5123: '<u2'}[a['componentType']]
    nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
    off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    return np.frombuffer(bytes(b), dtype=dt, count=a['count'] * nc, offset=off).reshape(a['count'], nc).copy()


# ------------------------------------------------------------------ skeleton definition
# model faces +X, up +Y, lateral +-Z (L = +Z). raw units (0.998 tall).

def mk_joints():
    J = []  # (name, parent_name, (x,y,z))
    def add(name, parent, p): J.append((name, parent, tuple(float(v) for v in p)))
    add('root', None, (0, 0.0, 0))
    add('hips', 'root', (0, 0.030, 0))
    add('spine', 'hips', (0, 0.115, 0))
    add('chest', 'spine', (0, 0.235, 0))
    add('neck', 'chest', (0, 0.335, 0))
    add('head', 'neck', (0, 0.390, 0))
    for s, sz in (('L', 1.0), ('R', -1.0)):
        add(f'shoulder.{s}', 'chest', (0.0, 0.312, 0.032 * sz))
        add(f'upperarm.{s}', f'shoulder.{s}', (0.0, 0.300, 0.092 * sz))
        add(f'forearm.{s}', f'upperarm.{s}', (0.012, 0.175, 0.116 * sz))
        add(f'hand.{s}', f'forearm.{s}', (0.020, 0.070, 0.152 * sz))
    for s, sz in (('L', 1.0), ('R', -1.0)):
        add(f'thigh.{s}', 'hips', (0.0, 0.030, 0.055 * sz))
        add(f'shin.{s}', f'thigh.{s}', (0.0, -0.215, 0.076 * sz))
        add(f'foot.{s}', f'shin.{s}', (0.0, -0.440, 0.096 * sz))
    return J


JOINTS = mk_joints()
JNAMES = [x[0] for x in JOINTS]
JPARENT = {x[0]: x[1] for x in JOINTS}
JPOS = {x[0]: np.array(x[2]) for x in JOINTS}


def seg_dist(P, a, b):
    """distance from points P (n,3) to segment a-b."""
    a = np.asarray(a, float); b = np.asarray(b, float)
    ab = b - a; L2 = float(ab.dot(ab))
    if L2 < 1e-12:
        return np.linalg.norm(P - a, axis=1)
    t = np.clip(((P - a) @ ab) / L2, 0.0, 1.0)
    proj = a[None, :] + t[:, None] * ab[None, :]
    return np.linalg.norm(P - proj, axis=1)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


# ------------------------------------------------------------------ weights

ARM_COMPS = {9: 'L', 32: 'L', 31: 'L', 51: 'L', 2: 'R', 35: 'R', 34: 'R', 49: 'R'}
ARM_PREV = set(ARM_COMPS)   # comp ids computed on the approved body mesh
LOCAL = '/home/user/agent-state/workspace/sanaa-side-edit/rig-work/'


def chain_coords(P, pts):
    """closest-point arclength s and distance d to a polyline (n,3)."""
    best_d = np.full(len(P), 1e9); best_s = np.zeros(len(P))
    cum = 0.0
    for a, b in zip(pts[:-1], pts[1:]):
        a = np.asarray(a, float); b = np.asarray(b, float)
        ab = b - a; L = float(np.linalg.norm(ab)); L2 = L * L
        t = np.clip(((P - a) @ ab) / L2, 0.0, 1.0)
        proj = a[None, :] + t[:, None] * ab[None, :]
        d = np.linalg.norm(P - proj, axis=1)
        better = d < best_d
        best_d[better] = d[better]; best_s[better] = cum + t[better] * L
        cum += L
    return best_s, best_d


def laplacian_smooth(W, idx, iters=6, lam=0.5, P=None):
    """Alternate: one smoothing pass over the triangle graph, then average vertices
    that share a position (seam duplicates).  Repeating this converges to weights that
    are smooth inside every panel AND identical across sewn seams, so panels can neither
    slit open at a seam nor tear inside."""
    from scipy import sparse
    n = len(W); J = W.shape[1]
    e = np.vstack([idx[:, [0, 1]], idx[:, [1, 2]], idx[:, [2, 0]]])
    e = np.vstack([e, e[:, ::-1]])
    A = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)).tocsr()
    Pn = sparse.diags(1.0 / np.maximum(np.asarray(A.sum(1)).ravel(), 1e-9)) @ A
    inv = None
    if P is not None:
        key = np.round(P / 1e-4).astype(np.int64)
        uniq, inv = np.unique(key, axis=0, return_inverse=True)
        m = len(uniq); cnt = np.maximum(np.bincount(inv, minlength=m), 1)
    for _ in range(iters):
        W = (1 - lam) * W + lam * (Pn @ W)
        W = np.clip(W, 0, None)
        if inv is not None:
            Ww = np.zeros((m, J)); np.add.at(Ww, inv, W)
            W = (Ww / cnt[:, None])[inv]
    return W, inv


def weights_body(P, idx):
    """weights for the body primitive (2803 verts): one continuous spatial field,
    arm shells (sleeve + glove islands) ride the arm chain, everything else the torso/legs."""
    n = len(P); y = P[:, 1]; z = P[:, 2]; az = np.abs(z)
    comps = mesh_islands(P, idx)
    arm_side = np.array([''] * n, dtype=object)
    for c in comps:
        azc = np.abs(P[c, 2])
        if azc.max() >= 0.14 and azc.min() >= 0.095:
            arm_side[c] = 'L' if P[c, 2].mean() > 0 else 'R'

    # ---- arm chains: shoulder -> elbow -> wrist -> fingertips
    CH = {}
    for s, sz in (('L', 1.0), ('R', -1.0)):
        pts = [np.array([0.0, 0.300, 0.092 * sz]),
               np.array([0.012, 0.175, 0.116 * sz]),
               np.array([0.020, 0.070, 0.152 * sz]),
               np.array([0.024, 0.005, 0.160 * sz])]
        CH[s] = chain_coords(P, pts)

    W = np.zeros((n, len(JOINTS)))
    def add(name, w):
        W[:, JNAMES.index(name)] += w

    # ---- torso chain: gaussian distance envelopes
    segs = {
        'hips': ((0, 0.03, 0), (0, 0.115, 0), 0.10),
        'spine': ((0, 0.115, 0), (0, 0.235, 0), 0.105),
        'chest': ((0, 0.235, 0), (0, 0.335, 0), 0.105),
        'neck': ((0, 0.335, 0), (0, 0.39, 0), 0.05),
        'head': ((0, 0.39, 0), (0, 0.47, 0), 0.075),
    }
    for name, (a, b, sg) in segs.items():
        d = seg_dist(P, a, b)
        add(name, np.exp(-0.5 * (d / sg) ** 2))

    # ---- legs: soft left/right split for cloth spanning the midline (fouta), but a
    #      cuff island that hangs below the hem and sits on one side follows that leg only
    sideL = smoothstep(-0.045, 0.045, z)
    island_side = np.zeros(n)
    for c in comps:
        pc = P[c]
        if pc[:, 1].max() < -0.20 and abs(pc[:, 2].mean()) > 0.02 \
           and not (pc[:, 2].min() < -0.025 and pc[:, 2].max() > 0.025):
            island_side[c] = 1.0 if pc[:, 2].mean() > 0 else -1.0
    sideL = np.where(island_side > 0, 1.0, np.where(island_side < 0, 0.0, sideL))
    leg_gate = 1.0 - smoothstep(-0.02, 0.10, y)
    legsegs = {}
    for s, sz in (('L', 1.0), ('R', -1.0)):
        legsegs[f'thigh.{s}'] = ((0, 0.030, 0.055 * sz), (0, -0.215, 0.076 * sz), 0.060)
        legsegs[f'shin.{s}'] = ((0, -0.215, 0.076 * sz), (0, -0.440, 0.096 * sz), 0.055)
        legsegs[f'foot.{s}'] = ((0, -0.440, 0.096 * sz), (0.085, -0.478, 0.096 * sz), 0.058)
    for name, (a, b, sg) in legsegs.items():
        s = 'L' if name.endswith('.L') else 'R'
        w = sideL if s == 'L' else (1.0 - sideL)
        d = seg_dist(P, a, b)
        add(name, leg_gate * w * np.exp(-0.5 * (d / sg) ** 2))

    W = np.clip(W, 0, None)
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)

    # ---- arm blend factor b (0..1), a continuous function of position: sleeve tops,
    #      shoulder caps and collar all blend in the same spatial way (no hard seams),
    #      but only real arm shells keep following the arm far from the shoulder.
    b_arm = np.zeros(n)
    for s_, sz in (('L', 1.0), ('R', -1.0)):
        s_arm, d_arm = CH[s_]
        this = (arm_side == s_)
        f = smoothstep(0.030, 0.120, s_arm)
        fb = f * np.exp(-0.5 * (d_arm / 0.075) ** 2) * smoothstep(0.18, 0.24, y)
        b = np.where(this, f, fb)
        b = b * smoothstep(0.0, 0.02, z * sz)
        b_arm = np.maximum(b_arm, b)

    # scale the torso/leg field, then add arm weights
    W *= (1.0 - b_arm)[:, None]
    armsegs = {}
    for s, sz in (('L', 1.0), ('R', -1.0)):
        armsegs[f'shoulder.{s}'] = ((0, 0.312, 0.032 * sz), (0, 0.300, 0.092 * sz), 0.048)
        armsegs[f'upperarm.{s}'] = ((0, 0.300, 0.092 * sz), (0.012, 0.175, 0.116 * sz), 0.052)
        armsegs[f'forearm.{s}'] = ((0.012, 0.175, 0.116 * sz), (0.020, 0.070, 0.152 * sz), 0.048)
        armsegs[f'hand.{s}'] = ((0.020, 0.070, 0.152 * sz), (0.024, 0.005, 0.160 * sz), 0.045)
    for name, (a, b, sg) in armsegs.items():
        s = 'L' if name.endswith('.L') else 'R'
        d = seg_dist(P, a, b)
        aw = b_arm * np.exp(-0.5 * (d / sg) ** 2) * (b_arm > 0)
        # only the side that owns the blend
        aw = np.where(arm_side == '', aw, np.where(arm_side == s, aw, 0.0))
        add(name, aw)

    W = np.clip(W, 0, None)
    # rows with no weight at all -> nearest torso bone
    bad = W.sum(1) < 1e-9
    if bad.any():
        for name in ('hips', 'spine', 'chest'):
            a, b_, sg = segs[name]
            d = seg_dist(P, a, b_)
            W[bad, JNAMES.index(name)] = np.exp(-0.5 * (d[bad] / sg) ** 2) + 1e-6
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)

    W, inv = laplacian_smooth(W, idx, iters=8, lam=0.5, P=P)
    rigid = y < -0.445
    if rigid.any():
        W[rigid] = 0.0
        W[rigid & (z > 0), JNAMES.index('foot.L')] = 1.0
        W[rigid & (z <= 0), JNAMES.index('foot.R')] = 1.0
    J4, W4 = normalise_top4(W)
    return J4, W4, W


def weights_head(P, idx=None):
    """weights for the merged head primitive (6746 verts). head above the neck, chest below."""
    n = len(P); y = P[:, 1]
    W = np.zeros((n, len(JOINTS)))
    w_head = smoothstep(0.345, 0.415, y)
    w_chest = 1.0 - smoothstep(0.290, 0.345, y)
    w_neck = np.clip(1.0 - w_head - w_chest, 0.0, 1.0)
    W[:, JNAMES.index('head')] = w_head
    W[:, JNAMES.index('chest')] = w_chest
    W[:, JNAMES.index('neck')] = w_neck
    if idx is not None:
        W = laplacian_smooth(W, idx, iters=2, lam=0.5, P=P)[0]
    return normalise_top4(W)


def normalise_top4(W):
    W = np.clip(W, 0, None)
    N = len(W)
    idx = np.argsort(-W, axis=1)[:, :4]
    out = np.zeros((N, 4))
    for k in range(4):
        out[:, k] = W[np.arange(N), idx[:, k]]
    s = out.sum(1, keepdims=True)
    bad = (s[:, 0] < 1e-9)
    if bad.any():
        out[bad] = [1, 0, 0, 0]; idx[bad, 0] = JNAMES.index('hips')
    out = out / np.maximum(out.sum(1, keepdims=True), 1e-9)
    J4 = idx.astype(np.uint16)
    J4[out <= 0.0] = 0        # zero-weight slots must reference joint 0
    return J4, out


# ------------------------------------------------------------------ write helpers

class Builder:
    def __init__(self, j, b):
        self.j = j; self.b = b

    def add_view(self, data, target=None):
        while len(self.b) % 4: self.b.append(0)
        off = len(self.b); self.b.extend(data)
        bv = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target: bv['target'] = target
        self.j['bufferViews'].append(bv)
        return len(self.j['bufferViews']) - 1

    def add_acc(self, arr, ctype, atype, target=None, normalized=False, minmax=False):
        arr = np.asarray(arr)
        dt = {5125: '<u4', 5126: '<f4', 5121: '<u1', 5123: '<u2'}[ctype]
        data = arr.astype(dt)
        bv = self.add_view(data.tobytes(), target)
        a = {'bufferView': bv, 'componentType': ctype, 'count': int(len(arr)), 'type': atype}
        if normalized: a['normalized'] = True
        if minmax:
            if arr.ndim == 1:
                a['min'] = [float(arr.min())]; a['max'] = [float(arr.max())]
            else:
                a['min'] = [float(x) for x in arr.min(0)]; a['max'] = [float(x) for x in arr.max(0)]
        self.j['accessors'].append(a)
        return len(self.j['accessors']) - 1


def quat_mul(a, b):
    x1, y1, z1, w1 = a; x2, y2, z2, w2 = b
    return np.array([w1*x2 + x1*w2 + y1*z2 - z1*y2,
                     w1*y2 - x1*z2 + y1*w2 + z1*x2,
                     w1*z2 + x1*y2 - y1*x2 + z1*w2,
                     w1*w2 - x1*x2 - y1*y2 - z1*z2])


def quat_axis(axis, deg):
    a = np.radians(deg) * 0.5; s = math.sin(a)
    v = np.asarray(axis, float); v = v / np.linalg.norm(v)
    return np.array([v[0]*s, v[1]*s, v[2]*s, math.cos(a)])


def main():
    j, b = read_glb(SRC)
    body_pos = acc_arr(j, b, j['meshes'][0]['primitives'][0]['attributes']['POSITION']).astype(float)
    head_pos = acc_arr(j, b, j['meshes'][0]['primitives'][1]['attributes']['POSITION']).astype(float)
    print('body verts', len(body_pos), 'head verts', len(head_pos))

    body_idx = acc_arr(j, b, j['meshes'][0]['primitives'][0]['indices']).reshape(-1, 3)
    J4b, Wb, Wb_dense = weights_body(body_pos, body_idx)
    head_idx = acc_arr(j, b, j['meshes'][0]['primitives'][1]['indices']).reshape(-1, 3)
    J4h, Wh = weights_head(head_pos, head_idx)

    bd = Builder(j, b)

    # ---- joint nodes
    mesh_node = j['nodes'][0]
    first_joint_node = len(j['nodes'])
    node_of = {}
    for name in JNAMES:
        node_of[name] = len(j['nodes'])
        j['nodes'].append({'name': name})
    for name in JNAMES:
        nd = j['nodes'][node_of[name]]
        par = JPARENT[name]
        loc = JPOS[name] - (JPOS[par] if par else np.zeros(3))
        nd['translation'] = [float(x) for x in loc]
        if par:
            j['nodes'][node_of[par]].setdefault('children', []).append(node_of[name])

    # ---- inverse bind matrices (rest pose: pure translations)
    ibm = np.zeros((len(JNAMES), 16), dtype=np.float32)
    for i, name in enumerate(JNAMES):
        m = np.eye(4, dtype=np.float32)
        p = JPOS[name]
        m[0, 3] = -p[0]; m[1, 3] = -p[1]; m[2, 3] = -p[2]
        ibm[i] = m.reshape((16,), order='F')
    ibm_acc = bd.add_acc(ibm, 5126, 'MAT4')

    j['skins'] = [{
        'joints': [node_of[n] for n in JNAMES],
        'inverseBindMatrices': ibm_acc,
        'skeleton': node_of['root'],
        'name': 'player_skeleton',
    }]
    mesh_node['skin'] = 0
    # the joint hierarchy must be part of the scene as well
    if node_of['root'] not in j['scenes'][0]['nodes']:
        j['scenes'][0]['nodes'].append(node_of['root'])

    # ---- attach JOINTS_0 / WEIGHTS_0
    for prim_i, (J4, W) in enumerate(((J4b, Wb), (J4h, Wh))):
        prim = j['meshes'][0]['primitives'][prim_i]
        ja = bd.add_acc(J4, 5123, 'VEC4', target=34962)
        wa = bd.add_acc(W.astype(np.float32), 5126, 'VEC4', target=34962)
        prim['attributes']['JOINTS_0'] = ja
        prim['attributes']['WEIGHTS_0'] = wa

    # ---- animations ------------------------------------------------------
    def make_clip(name, duration, times, rotations, translations=None):
        """rotations: {joint: (T,4) quats}; translations: {joint: (T,3)}"""
        anim = {'name': name, 'channels': [], 'samplers': []}
        t_arr = np.asarray(times, np.float32)
        t_acc = bd.add_acc(t_arr, 5126, 'SCALAR', minmax=True)
        for jn, q in rotations.items():
            q = np.asarray(q, np.float32)
            o = bd.add_acc(q, 5126, 'VEC4')
            anim['samplers'].append({'input': t_acc, 'output': o, 'interpolation': 'LINEAR'})
            anim['channels'].append({'sampler': len(anim['samplers']) - 1,
                                     'target': {'node': node_of[jn], 'path': 'rotation'}})
        if translations:
            for jn, tr in translations.items():
                tr = np.asarray(tr, np.float32)
                o = bd.add_acc(tr, 5126, 'VEC3')
                anim['samplers'].append({'input': t_acc, 'output': o, 'interpolation': 'LINEAR'})
                anim['channels'].append({'sampler': len(anim['samplers']) - 1,
                                         'target': {'node': node_of[jn], 'path': 'translation'}})
        return anim

    Z = np.array([0.0, 0.0, 1.0])
    X = np.array([1.0, 0.0, 0.0])
    Y = np.array([0.0, 1.0, 0.0])
    from scipy.interpolate import PchipInterpolator

    GROUND = -0.4990          # rest sole plane
    HIPS_Y = 0.030            # rest hip height
    L1, L2 = 0.245, 0.225     # thigh, shin (xy-plane lengths; z offset is constant)
    LMAX = L1 + L2 - 0.0015
    FOOT_J = {'L': np.array([0.0, -0.440, 0.096]), 'R': np.array([0.0, -0.440, -0.096])}

    # ---- boot sole geometry relative to the foot joint (verts dominated by the foot bone)
    def sole_table(side):
        ji = JNAMES.index(f'foot.{side}')
        sel = np.where((J4b == ji).any(1) & (Wb.max(1) > 0.5) & (body_pos[:, 1] < -0.40))[0]
        if len(sel) < 5:
            sel = np.where((body_pos[:, 1] < -0.42) & (body_pos[:, 2] * (1 if side == 'L' else -1) > 0.02))[0]
        rel = body_pos[sel] - FOOT_J[side]
        return rel[:, [0, 1]].copy()

    SOLE = {s_: sole_table(s_) for s_ in ('L', 'R')}

    def sole_drop(pitch_deg):
        """lowest sole offset below the foot joint for a foot pitch (+ = toe up)."""
        th = math.radians(pitch_deg)
        tb = np.vstack([SOLE['L'], SOLE['R']])
        return float(np.min(tb[:, 0] * math.sin(th) + tb[:, 1] * math.cos(th)))

    def ankle_y_for(pitch_deg):
        return GROUND - sole_drop(pitch_deg)

    def leg_ik(hip_y, ankle_x, ankle_y):
        """2-bone sagittal IK -> (thigh deg, shin local deg)."""
        dx = ankle_x; dy = ankle_y - hip_y
        d = min(math.hypot(dx, dy), LMAX)
        phi = math.atan2(dx, -dy)
        gamma = math.acos(max(-1.0, min(1.0, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))))
        th1 = phi + gamma
        cosk = max(-1.0, min(1.0, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2)))
        th2 = -(math.pi - math.acos(cosk))
        return math.degrees(th1), math.degrees(th2)

    def clamp_hip_y(hy, feet):
        for (ax, ay, _p) in feet:
            hy = min(hy, ay + math.sqrt(max(LMAX * LMAX - ax * ax, 1e-9)))
        return hy

    def qof(*ops):
        out = np.array([0.0, 0.0, 0.0, 1.0])
        for axis, deg in ops:
            out = quat_mul(out, quat_axis(axis, deg))
        return out

    def build_clip(name, times, pose_fn):
        """pose_fn(t) -> (rots {joint: quat}, hips_xyz)"""
        rots = {}
        tr = []
        for t in times:
            r, h = pose_fn(float(t))
            for jn, q in r.items():
                rots.setdefault(jn, []).append(q)
            tr.append([h[0], h[1], h[2]])
        return make_clip(name, float(times[-1]), times,
                         {jn: np.array(v) for jn, v in rots.items()},
                         {'hips': np.array(tr, np.float32)})

    # ---------------- idle: 2.0 s loop — breathing + slight sway (readable amplitude)
    T_idle = 2.0; times_i = np.linspace(0, T_idle, 33)

    def idle_pose(t):
        ph = 2 * math.pi * t / T_idle
        s = math.sin(ph); c = math.cos(ph)
        br = math.sin(ph)                     # breath in/out
        r = {
            'spine': qof((Z, 1.6 * br), (X, 0.6 * math.sin(ph + 0.5))),
            'chest': qof((Z, 0.9 * br)),
            'head': qof((Z, -1.3 * br), (Y, 1.0 * math.sin(ph + 0.4))),
            'upperarm.L': qof((Z, 1.8 * math.sin(ph + 0.6)), (X, -1.2 * (0.5 + 0.5 * s))),
            'upperarm.R': qof((Z, 1.8 * math.sin(ph + 0.6)), (X, 1.2 * (0.5 + 0.5 * s))),
            'forearm.L': qof((Z, 6.0 + 2.0 * math.sin(ph + 0.9))),
            'forearm.R': qof((Z, 6.0 + 2.0 * math.sin(ph + 0.9))),
        }
        hips = (0.0, HIPS_Y + 0.0022 * br, 0.0020 * math.sin(ph + 0.8))
        return r, hips

    idle = build_clip('idle', times_i, idle_pose)

    # ---------------- shared gait foot trajectory (in place: stance foot slides back at ground speed)
    def gait_feet(t, T, duty, A, lift, pitch_hs, pitch_to):
        out = {}
        for side, off in (('L', 0.0), ('R', 0.5)):
            ph = ((t / T) - off) % 1.0
            if ph < duty:                                   # stance: planted, moves back
                u = ph / duty
                x = A * (1.0 - 2.0 * u)
                if u < 0.16:
                    pitch = pitch_hs * (1.0 - u / 0.16)
                elif u < 0.72:
                    pitch = 0.0
                else:
                    pitch = pitch_to * ((u - 0.72) / 0.28)
                y = ankle_y_for(pitch)
            else:                                           # swing: lifts and reaches forward
                sp = (ph - duty) / (1.0 - duty)
                e = sp * sp * (3.0 - 2.0 * sp)
                x = -A + 2.0 * A * e
                y0 = ankle_y_for(pitch_to); y1 = ankle_y_for(pitch_hs)
                y = y0 + (y1 - y0) * e + lift * (math.sin(math.pi * sp) ** 1.15)
                pitch = pitch_to + (pitch_hs - pitch_to) * e
            out[side] = (x, y, pitch)
        return out

    def gait_pose(t, T, duty, A, lift, p_hs, p_to, hip_fn, twist, lean, arm_amp, elbow0, elbow_amp, head_pitch):
        feet = gait_feet(t, T, duty, A, lift, p_hs, p_to)
        hy = clamp_hip_y(hip_fn(t), [feet['L'], feet['R']])
        ph = 2 * math.pi * t / T
        c = math.cos(ph)
        r = {}
        for side in ('L', 'R'):
            ax, ay, pitch = feet[side]
            t1, t2 = leg_ik(hy, ax, ay)
            r[f'thigh.{side}'] = qof((Z, t1))
            r[f'shin.{side}'] = qof((Z, t2))
            r[f'foot.{side}'] = qof((Z, pitch - (t1 + t2)))
        r['spine'] = qof((Z, lean * 0.6), (Y, -twist * 0.45 * c))
        r['chest'] = qof((Z, lean * 0.4), (Y, -twist * 0.55 * c))
        r['head'] = qof((Z, head_pitch), (Y, twist * 0.7 * c))
        r['upperarm.L'] = qof((Z, -arm_amp * c))
        r['upperarm.R'] = qof((Z, arm_amp * c))
        r['forearm.L'] = qof((Z, elbow0 - elbow_amp * c))
        r['forearm.R'] = qof((Z, elbow0 + elbow_amp * c))
        hips = (0.0, hy, 0.006 * math.sin(ph))
        return r, hips

    # ---------------- walk: 1.0 s loop (2 steps)
    T_walk = 1.0; times_w = np.linspace(0, T_walk, 33)
    hip_w = lambda t: HIPS_Y - 0.0105 - 0.0050 * math.cos(4 * math.pi * t / T_walk)
    walk = build_clip('walk', times_w, lambda t: gait_pose(
        t, T_walk, duty=0.62, A=0.112, lift=0.052, p_hs=8.0, p_to=-16.0,
        hip_fn=hip_w, twist=3.0, lean=-3.5, arm_amp=15.0, elbow0=10.0, elbow_amp=5.0, head_pitch=2.5))

    # ---------------- run v4: 0.7 s loop — running cycle (heel recovery, knee drive, arm pump)
    T_run = 0.7; times_r = np.linspace(0, T_run, 29)
    R_DUTY = 0.30
    R_AF, R_AB = 0.105, 0.165                 # ankle x at contact / toe-off
    R_PHS, R_PTO = 4.0, -28.0                 # heel-strike / toe-off foot pitch
    _rsw = [(0.00, -R_AB, ankle_y_for(R_PTO), R_PTO),
            (0.22, -0.172, -0.360, -24.0),
            (0.48, -0.010, -0.290, -8.0),
            (0.72,  0.080, -0.330,  2.0),
            (0.88,  0.100, -0.395,  4.0),
            (1.00,  R_AF, ankle_y_for(R_PHS), R_PHS)]
    _rsw_x = PchipInterpolator([k[0] for k in _rsw], [k[1] for k in _rsw])
    _rsw_y = PchipInterpolator([k[0] for k in _rsw], [k[2] for k in _rsw])
    _rsw_p = PchipInterpolator([k[0] for k in _rsw], [k[3] for k in _rsw])

    def run_leg(p):
        if p < R_DUTY:
            u = p / R_DUTY
            x = R_AF + (-R_AB - R_AF) * u
            if u < 0.18: pitch = R_PHS * (1.0 - u / 0.18)
            elif u < 0.70: pitch = 0.0
            else: pitch = R_PTO * ((u - 0.70) / 0.30)
            y = ankle_y_for(pitch)
        else:
            s = (p - R_DUTY) / (1.0 - R_DUTY)
            x = float(_rsw_x(s)); y = float(_rsw_y(s)); pitch = float(_rsw_p(s))
        return x, y, pitch

    # hip height over the half cycle q in [0,1]: contact, mid-stance, toe-off, flight apex, contact
    _rhq = PchipInterpolator([0.0, 0.30, 0.60, 0.80, 1.0], [-0.014, -0.040, 0.004, 0.020, -0.014])

    def run_hips(t):
        p = (t / T_run) % 1.0
        q = (p * 2.0) % 1.0
        return HIPS_Y + float(_rhq(q))

    def run_pose(t):
        p = (t / T_run) % 1.0
        feet = {'L': run_leg(p), 'R': run_leg((p + 0.5) % 1.0)}
        hy = clamp_hip_y(run_hips(t), [feet['L'], feet['R']])
        ph = 2 * math.pi * t / T_run; c = math.cos(ph)
        r = {}
        for side in ('L', 'R'):
            ax, ay, pitch = feet[side]
            t1, t2 = leg_ik(hy, ax, ay)
            r[f'thigh.{side}'] = qof((Z, t1))
            r[f'shin.{side}'] = qof((Z, t2))
            r[f'foot.{side}'] = qof((Z, pitch - (t1 + t2)))
        # torso: straight 8 deg forward lean over spine+chest; neck+head bring the head back level
        lean, twist = -10.0, 5.0
        r['spine'] = qof((Z, lean * 0.42), (Y, -twist * 0.45 * c))
        r['chest'] = qof((Z, lean * 0.38), (Y, -twist * 0.55 * c))
        r['neck'] = qof((Z, 3.0))
        r['head'] = qof((Z, 4.0), (Y, twist * 0.7 * c))
        # arms pump opposite to the legs, elbows held ~80 deg
        arm_amp, elbow0, elbow_amp, abd = 30.0, 78.0, 8.0, 5.0
        r['upperarm.L'] = qof((Z, -arm_amp * c), (X, -abd))
        r['upperarm.R'] = qof((Z, arm_amp * c), (X, abd))
        r['forearm.L'] = qof((Z, elbow0 - elbow_amp * c))
        r['forearm.R'] = qof((Z, elbow0 + elbow_amp * c))
        return r, (0.0, hy, 0.0)

    run = build_clip('run', times_r, run_pose)

    # ---------------- jump: 0.8 s one-shot (crouch -> launch -> air -> land -> recover), ends at rest
    T_jump = 0.8; times_j = np.linspace(0, T_jump, 41)
    def sk(keys):
        """piecewise smoothstep between keys: zero velocity at every key, C1"""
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

    # hips: cubic Hermite with real velocities (ballistic air phase 0.25..0.55)
    from scipy.interpolate import CubicHermiteSpline
    _k = [0.00, 0.15, 0.25, 0.55, 0.66, 0.80]
    _y = [0.030, -0.064, 0.058, 0.058, -0.045, 0.030]
    _v_air = 2 * (0.160 - 0.058) / 0.15          # parabola through the apex at t=0.40
    _m = [0.0, 0.0, _v_air, -_v_air, 0.0, 0.0]
    hy_j = CubicHermiteSpline(_k, _y, _m)
    def hy_jump(t):
        t = min(max(t, 0.0), 0.80)
        if 0.25 <= t <= 0.55:                      # exact parabola in the air
            return 0.160 - (_v_air / (2 * 0.15)) * (t - 0.40) ** 2
        return float(hy_j(t))

    pit_j = sk([(0.00, 0.0), (0.18, 0.0), (0.25, -35.0), (0.34, -25.0), (0.42, -10.0),
                (0.50, 2.0), (0.53, 6.0), (0.56, 0.0), (0.80, 0.0)])
    ay_j = sk([(0.25, ankle_y_for(-35.0)), (0.32, -0.265), (0.40, -0.190), (0.46, -0.270),
               (0.50, -0.380), (0.53, ankle_y_for(6.0))])
    ax_j = sk([(0.00, 0.0), (0.25, 0.0), (0.40, -0.025), (0.53, 0.0), (0.80, 0.0)])
    spine_j = sk([(0.00, 0.0), (0.15, -22.0), (0.24, -8.0), (0.30, -2.0), (0.40, 0.0),
                  (0.50, -4.0), (0.55, -12.0), (0.68, -20.0), (0.80, 0.0)])
    chest_j = sk([(0.00, 0.0), (0.15, -9.0), (0.25, -3.0), (0.40, 0.0), (0.55, -5.0), (0.68, -8.0), (0.80, 0.0)])
    arm_j = sk([(0.00, 0.0), (0.15, -42.0), (0.21, -10.0), (0.26, 30.0), (0.34, 46.0),
                (0.42, 40.0), (0.50, 28.0), (0.55, 22.0), (0.68, 10.0), (0.80, 0.0)])
    arm_abd = sk([(0.00, 0.0), (0.26, 0.0), (0.34, 9.0), (0.48, 6.0), (0.56, 2.0), (0.80, 0.0)])
    elbow_j = sk([(0.00, 0.0), (0.15, 22.0), (0.26, 26.0), (0.40, 46.0), (0.55, 44.0), (0.68, 34.0), (0.80, 0.0)])

    def jump_pose(t):
        pitch = float(pit_j(t))
        if t <= 0.18 or t >= 0.56:
            ay = ankle_y_for(pitch)
            ax = float(ax_j(t))
        elif t <= 0.25:                       # heel lift: toe stays on the ground
            ay = ankle_y_for(pitch); ax = 0.0
        elif t <= 0.53:                       # airborne (pitch free)
            ay = float(ay_j(t)); ax = float(ax_j(t))
        else:                                 # 0.53..0.56 heel strike rolls flat
            ay = ankle_y_for(pitch); ax = float(ax_j(t))
        hy = clamp_hip_y(hy_jump(t), [(ax, ay, pitch)])
        t1, t2 = leg_ik(hy, ax, ay)
        sp = float(spine_j(t)); ch = float(chest_j(t)); ar = float(arm_j(t))
        abd = float(arm_abd(t)); el = float(elbow_j(t))
        r = {
            'thigh.L': qof((Z, t1)), 'thigh.R': qof((Z, t1)),
            'shin.L': qof((Z, t2)), 'shin.R': qof((Z, t2)),
            'foot.L': qof((Z, pitch - (t1 + t2))), 'foot.R': qof((Z, pitch - (t1 + t2))),
            'spine': qof((Z, sp)), 'chest': qof((Z, ch)), 'head': qof((Z, -0.45 * (sp + ch))),
            'upperarm.L': qof((Z, ar), (X, -abd)), 'upperarm.R': qof((Z, ar), (X, abd)),
            'forearm.L': qof((Z, el)), 'forearm.R': qof((Z, el)),
        }
        return r, (0.0, hy, 0.0)

    jump = build_clip('jump', times_j, jump_pose)

    j['animations'] = [idle, walk, run, jump]

    # ---- write out
    j['buffers'][0]['byteLength'] = len(b)
    js = json.dumps(j, separators=(',', ':')).encode()
    while len(js) % 4: js += b' '
    while len(b) % 4: b.append(0)
    total = 12 + 8 + len(js) + 8 + len(b)
    with open(DST, 'wb') as f:
        f.write(b'glTF' + struct.pack('<II', 2, total))
        f.write(struct.pack('<I4s', len(js), b'JSON')); f.write(js)
        f.write(struct.pack('<I4s', len(b), b'BIN\x00')); f.write(bytes(b))
    print('wrote', DST, os.path.getsize(DST), 'bytes; nodes', len(j['nodes']),
          'accessors', len(j['accessors']), 'animations', [a['name'] for a in j['animations']])


if __name__ == '__main__':
    main()
