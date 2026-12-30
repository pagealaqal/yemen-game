"""Retarget the 16 animations of `base-character.glb` onto the SANAA-003 player skeleton.

Input : anim-copy/base-character.glb                 (source animations only; never modified)
        rig-work/player-rigged-v4.glb                (approved geometry/skin/materials/images + old clips)
Output: anim-copy/sanaa-003-player-rigged-v5.glb     (same geometry/skin/materials/images; animations replaced)

Method (pure python/numpy):
  * source bone world rotations -> delta from the source bind (T-)pose:  D(t) = R(t) * Rbind^T
  * per-bone bind->our-rest frame correspondence C_j (bone direction + forward/up reference)
    gives our joint world rotation  W_j(t) = M D(t) M^T C_j^T   (M = source->our world rotation)
  * joints whose bone actually carries mesh in the source are mapped to our skeleton joints;
    source helper/control bones (Bone, PoleTarget.*, source Fist etc. already covered) are ignored
  * hips position from the mapped midpoint of the source hip joints, scaled by the leg-length
    ratio k = our leg / source leg, anchored to the ground plane
  * feet: orientation from the source foot bone delta; ankle target from the mapped source sole
    contact point (lowest sole vertex) so the boot rests exactly on our ground plane; planted
    lift is clamped >= 0; legs solved by analytic 2-bone IK with the source knee as pole and
    thigh/shin twist taken from the source (minimal-rotation alignment)
  * loops (idle, walk, run, jump-like cycles) closed exactly: last key == first key
"""
import json, struct, math, os, sys
import numpy as np

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'base-character.glb')
OUR = os.path.join(ROOT, '..', 'rig-work', 'player-rigged-v4.glb')
DST = os.path.join(ROOT, 'sanaa-003-player-rigged-v5.glb')

# ------------------------------------------------------------------ glb io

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

# ------------------------------------------------------------------ math

def q2m(q):
    x, y, z, w = q
    n = math.sqrt(x*x + y*y + z*z + w*w); x, y, z, w = x/n, y/n, z/n, w/n
    return np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                     [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                     [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])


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


def rot_between(a, b):
    """minimal rotation matrix taking unit vector a to unit vector b."""
    a = np.asarray(a, float); a = a / np.linalg.norm(a)
    b = np.asarray(b, float); b = b / np.linalg.norm(b)
    v = np.cross(a, b); c = float(np.dot(a, b)); s = float(np.linalg.norm(v))
    if s < 1e-12:
        if c > 0: return np.eye(3)
        # 180 deg: any axis perpendicular to a
        p = np.array([1.0, 0.0, 0.0]) if abs(a[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
        ax = np.cross(a, p); ax /= np.linalg.norm(ax)
        return 2.0 * np.outer(ax, ax) - np.eye(3)
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K * ((1.0 - c) / (s * s))


def frame(u, ref):
    u = np.asarray(u, float); u = u / np.linalg.norm(u)
    w = np.asarray(ref, float) - np.dot(ref, u) * u
    nw = np.linalg.norm(w)
    if nw < 1e-6:
        alt = np.array([1.0, 0.0, 0.0]) if abs(u[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
        w = alt - np.dot(alt, u) * u; nw = np.linalg.norm(w)
    w = w / nw
    return np.stack([u, w, np.cross(u, w)], axis=1)   # columns


def sample(times, vals, t):
    if t <= times[0]: return vals[0]
    if t >= times[-1]: return vals[-1]
    i = int(np.searchsorted(times, t) - 1)
    i = max(0, min(i, len(times) - 2))
    t0, t1 = times[i], times[i + 1]
    a = (t - t0) / (t1 - t0) if t1 > t0 else 0.0
    return vals[i] * (1.0 - a) + vals[i + 1] * a


def sample_q(times, vals, t):
    if t <= times[0]:
        q = vals[0]; return q / np.linalg.norm(q)
    if t >= times[-1]:
        q = vals[-1]; return q / np.linalg.norm(q)
    i = int(np.searchsorted(times, t) - 1)
    i = max(0, min(i, len(times) - 2))
    t0, t1 = times[i], times[i + 1]
    a = (t - t0) / (t1 - t0) if t1 > t0 else 0.0
    return slerp_q(np.asarray(vals[i], float), np.asarray(vals[i + 1], float), a)


def qmul(a, b):
    x1, y1, z1, w1 = a; x2, y2, z2, w2 = b
    return np.array([w1*x2 + x1*w2 + y1*z2 - z1*y2,
                     w1*y2 - x1*z2 + y1*w2 + z1*x2,
                     w1*z2 + x1*y2 - y1*x2 + z1*w2,
                     w1*w2 - x1*x2 - y1*y2 - z1*z2])


def qconj(q):
    return np.array([-q[0], -q[1], -q[2], q[3]])


def q_axis_angle(axis_angle):
    a = float(np.linalg.norm(axis_angle))
    if a < 1e-12: return np.array([0.0, 0.0, 0.0, 1.0])
    ax = axis_angle / a; h = a * 0.5
    return np.array([ax[0]*math.sin(h), ax[1]*math.sin(h), ax[2]*math.sin(h), math.cos(h)])


def q_log(q):
    q = np.asarray(q, float)
    if q[3] < 0: q = -q
    v = q[:3]; s = float(np.linalg.norm(v))
    if s < 1e-12: return np.zeros(3)
    ang = 2.0 * math.atan2(s, q[3])
    return v / s * ang


def slerp_q(q0, q1, a):
    q0 = q0 / np.linalg.norm(q0); q1 = q1 / np.linalg.norm(q1)
    d = float(np.dot(q0, q1))
    if d < 0: q1 = -q1; d = -d
    if d > 0.9995: 
        q = q0 * (1 - a) + q1 * a; return q / np.linalg.norm(q)
    th = math.acos(d); s = math.sin(th)
    return (math.sin((1 - a) * th) * q0 + math.sin(a * th) * q1) / s

# ------------------------------------------------------------------ source

SJ, SB = read_glb(SRC)
S_NAME = {i: n.get('name') for i, n in enumerate(SJ['nodes'])}
S_PARENT = {}
for i, n in enumerate(SJ['nodes']):
    for c in n.get('children', []): S_PARENT[c] = i
S_SK = SJ['skins'][0]; S_JOINTS = S_SK['joints']
_ibm = acc_arr(SJ, SB, S_SK['inverseBindMatrices']).reshape(-1, 4, 4).astype(float)
S_IBM = np.array([m.T for m in _ibm])                # mesh -> joint (row-major)
S_BIND_WORLD = {ji: np.linalg.inv(S_IBM[k]) for k, ji in enumerate(S_JOINTS)}
# nodes that are not skin joints (skip duplicates by picking the skinned one where needed)
def snode(name, skinned=True):
    cands = [i for i in range(len(SJ['nodes'])) if S_NAME[i] == name and ((i in S_BIND_WORLD) == skinned)]
    assert len(cands) == 1, (name, cands)
    return cands[0]

S_BODY = snode('Body'); S_HIPS = snode('Hips'); S_ABD = snode('Abdomen'); S_TORSO = snode('Torso')
S_NECK = snode('Neck'); S_HEAD = snode('Head')
S_SH = {'L': snode('Shoulder.L'), 'R': snode('Shoulder.R')}
S_UA = {'L': snode('UpperArm.L'), 'R': snode('UpperArm.R')}
S_LA = {'L': snode('LowerArm.L'), 'R': snode('LowerArm.R')}
S_FI = {'L': snode('Fist.L'), 'R': snode('Fist.R')}
S_UL = {'L': snode('UpperLeg.L'), 'R': snode('UpperLeg.R')}
S_LL = {'L': snode('LowerLeg.L'), 'R': snode('LowerLeg.R')}
S_FT = {'L': snode('Foot.L'), 'R': snode('Foot.R')}
S_PT = {'L': snode('PoleTarget.L'), 'R': snode('PoleTarget.R')}

S_BPOS = {i: S_BIND_WORLD[i][:3, 3] for i in S_BIND_WORLD}
S_BROT = {i: S_BIND_WORLD[i][:3, :3] for i in S_BIND_WORLD}

# source mesh foot vertices (rigidly carried by Foot.L / Foot.R)
_sprim = SJ['meshes'][0]['primitives'][0]
S_P = acc_arr(SJ, SB, _sprim['attributes']['POSITION']).astype(float)
S_WJ = acc_arr(SJ, SB, _sprim['attributes']['JOINTS_0'])
S_WW = acc_arr(SJ, SB, _sprim['attributes']['WEIGHTS_0']).astype(float)
S_FOOTV = {}
for side in ('L', 'R'):
    k = S_JOINTS.index(S_FT[side])
    sel = np.where((S_WJ == k).any(1) & (S_WW.max(1) > 0.5))[0]
    r = S_P[sel] - S_BPOS[S_FT[side]]
    S_FOOTV[side] = r
S_GROUND = float(min((S_BPOS[S_FT[s]] + S_FOOTV[s])[:, 1].min() for s in ('L', 'R')))
# sole reference point of each source foot (bind, relative to foot joint)
S_SOLE_R = {}
for side in ('L', 'R'):
    r = S_FOOTV[side]
    S_SOLE_R[side] = np.array([(r[:, 0].min() + r[:, 0].max()) / 2, r[:, 1].min(), (r[:, 2].min() + r[:, 2].max()) / 2])

# ------------------------------------------------------------------ our rig

OJ, OB = read_glb(OUR)
O_NAME = {i: n.get('name') for i, n in enumerate(OJ['nodes'])}
O_IDX = {}
for i, n in enumerate(OJ['nodes']):
    if n.get('name') in O_IDX: assert False, 'dup ' + n['name']
    O_IDX[n.get('name')] = i
O_PARENT = {}
for i, n in enumerate(OJ['nodes']):
    for c in n.get('children', []): O_PARENT[c] = i

def opos(name):
    p = np.zeros(3); i = O_IDX[name]
    while i is not None:
        p += np.array(OJ['nodes'][i].get('translation', [0, 0, 0]), float)
        i = O_PARENT.get(i)
    return p

O_POS = {nm: opos(nm) for nm in O_IDX if nm not in ('player_with_head',)}
O_GROUND = float(acc_arr(OJ, OB, OJ['meshes'][0]['primitives'][0]['attributes']['POSITION'])[:, 1].min())
# our foot vertices (rigid boot sole carried by foot.L / foot.R)
_prim0 = OJ['meshes'][0]['primitives'][0]
O_P = acc_arr(OJ, OB, _prim0['attributes']['POSITION']).astype(float)
O_WJ = acc_arr(OJ, OB, _prim0['attributes']['JOINTS_0'])
O_WW = acc_arr(OJ, OB, _prim0['attributes']['WEIGHTS_0']).astype(float)
O_FOOTV = {}
O_SOLE_R = {}
for side in ('L', 'R'):
    k = O_JOINTS_IDX = OJ['skins'][0]['joints'].index(O_IDX['foot.' + side])
    sel = np.where((O_WJ == k).any(1) & (O_WJ[:, 0] == k) & (O_WW[:, 0] > 0.5))[0]
    r = O_P[sel] - O_POS['foot.' + side]
    O_FOOTV[side] = r
    O_SOLE_R[side] = np.array([(r[:, 0].min() + r[:, 0].max()) / 2, r[:, 1].min(), (r[:, 2].min() + r[:, 2].max()) / 2])

# source -> our world rotation M : our_x = src_z, our_y = src_y, our_z = -src_x
M = np.array([[0.0, 0.0, 1.0], [0.0, 1.0, 0.0], [-1.0, 0.0, 0.0]])
FWD_S = np.array([0.0, 0.0, 1.0]); UP_S = np.array([0.0, 1.0, 0.0])
FWD_O = np.array([1.0, 0.0, 0.0]); UP_O = np.array([0.0, 1.0, 0.0])

# scale: leg length ratio (our hip-joint height above ground / source hip-joint height above ground)
O_HIP_Y = float((O_POS['thigh.L'][1] + O_POS['thigh.R'][1]) / 2)
S_HIP_Y = float((S_BPOS[S_UL['L']][1] + S_BPOS[S_UL['R']][1]) / 2)
K = (O_HIP_Y - O_GROUND) / (S_HIP_Y - S_GROUND)

# ------------------------------------------------------------------ correspondence frames
# our-side joint <- source bone (sides are crossed: source 'L' (+X) maps to our -Z = our '.R' joints)
def swap(s): return 'R' if s == 'L' else 'L'

# our rest bone directions
def o_dir(name, leaf_dir=None):
    p = O_POS[name]
    # child along the chain
    child = {'hips': 'spine', 'spine': 'chest', 'chest': 'neck', 'neck': 'head'}.get(name)
    if name == 'head': d = O_POS['head'] - O_POS['neck']; return np.asarray(d, float) / np.linalg.norm(d)
    if name.startswith('shoulder.'): child = 'upperarm.' + name[-1]
    if name.startswith('upperarm.'): child = 'forearm.' + name[-1]
    if name.startswith('forearm.'): child = 'hand.' + name[-1]
    if name.startswith('thigh.'): child = 'shin.' + name[-1]
    if name.startswith('shin.'): child = 'foot.' + name[-1]
    if child:
        d = O_POS[child] - p
    else:
        d = leaf_dir
    return np.asarray(d, float) / np.linalg.norm(d)

u_hand = {s: o_dir('forearm.' + s) for s in ('L', 'R')}
u_foot = {s: FWD_O.copy() for s in ('L', 'R')}

# source bind bone directions (u_s) and reference vectors
def s_dir(a, b):
    d = S_BPOS[b] - S_BPOS[a]; return d / np.linalg.norm(d)

S_CHAIN = [
    # (our joint, source bone, our u, our ref, source u, source ref, follow_mode)
    ('hips',     S_HIPS,  None, FWD_O, None, FWD_S, 'rot'),
    ('spine',    S_ABD,   None, FWD_O, None, FWD_S, 'rot'),
    ('chest',    S_TORSO, None, FWD_O, None, FWD_S, 'rot'),
    ('neck',     S_NECK,  None, FWD_O, None, FWD_S, 'rot'),
    ('head',     S_HEAD,  None, FWD_O, None, FWD_S, 'rot'),
]
for s in ('L', 'R'):
    ssrc = swap(s)
    S_CHAIN += [
        (f'shoulder.{s}', S_SH[ssrc], None, FWD_O, None, FWD_S, 'rot'),
        (f'upperarm.{s}', S_UA[ssrc], None, FWD_O, None, FWD_S, 'rot'),
        (f'forearm.{s}',  S_LA[ssrc], None, FWD_O, None, FWD_S, 'rot'),
        (f'hand.{s}',     S_FI[ssrc], u_hand[s], FWD_O, S_BROT[S_FI[ssrc]][:, 1], FWD_S, 'rot'),
    ]

def u_s(tag, src):
    if tag == 'hips':   return s_dir(S_HIPS, S_ABD)
    if tag == 'spine':  return s_dir(S_ABD, S_TORSO)
    if tag == 'chest':  return s_dir(S_TORSO, S_NECK)
    if tag == 'neck':   return s_dir(S_NECK, S_HEAD)
    if tag == 'head':   return S_BROT[S_HEAD][:, 1]
    base, side = tag.split('.')   # our joint name
    ssrc = swap(side)
    if base == 'shoulder': return s_dir(S_SH[ssrc], S_UA[ssrc])
    if base == 'upperarm': return s_dir(S_UA[ssrc], S_LA[ssrc])
    if base == 'forearm':  return s_dir(S_LA[ssrc], S_FI[ssrc])
    if base == 'hand':     return S_BROT[S_FI[ssrc]][:, 1]
    if base == 'thigh':    return s_dir(S_UL[ssrc], S_LL[ssrc])
    if base == 'shin':     return S_BROT[S_LL[ssrc]][:, 1]
    if base == 'foot':     return S_BROT[S_FT[ssrc]][:, 1]
    raise KeyError(tag)

CFRAME = {}   # our joint -> C = F_j (M F_s)^T  (maps our rest vectors -> source bind vectors)
for tag, src, uj_override, ref_j, us_override, ref_s, mode in S_CHAIN:
    uj = o_dir(tag) if uj_override is None else uj_override
    us = u_s(tag, src) if us_override is None else us_override
    Fj = frame(uj, ref_j)
    Fs = M @ frame(us, ref_s)
    CFRAME[tag] = Fj @ Fs.T

# legs: precompute source rest frames for thigh/shin/foot (for twist alignment)
LEG = {}
for s in ('L', 'R'):
    ssrc = swap(s)
    LEG[s] = {
        'thigh': (CFRAME.get('thigh.' + s), None),
    }
for s in ('L', 'R'):
    ssrc = swap(s)
    for tag in (f'thigh.{s}', f'shin.{s}', f'foot.{s}'):
        uj = o_dir(tag) if tag.startswith('thigh.') or tag.startswith('shin.') else u_foot[s]
        refj = UP_O if tag.startswith('foot.') else FWD_O
        us = u_s(tag, None)
        refs = UP_S if tag.startswith('foot.') else FWD_S
        Fj = frame(uj, refj); Fs = M @ frame(us, refs)
        CFRAME[tag] = Fj @ Fs.T

# our rest limb vectors / lengths
O_L1 = float(np.linalg.norm(O_POS['shin.L'] - O_POS['thigh.L']))
O_L2 = float(np.linalg.norm(O_POS['foot.L'] - O_POS['shin.L']))
O_LEG_MAX = O_L1 + O_L2
THIGH_OFF = {s: O_POS['thigh.' + s] - O_POS['hips'] for s in ('L', 'R')}
# our rest foot frames (for W_foot) and sole offset
O_UREF = {}
for tag, src, uj_override, ref_j, us_override, ref_s, mode in S_CHAIN:
    O_UREF[tag] = (o_dir(tag) if uj_override is None else uj_override, ref_j)
for s in ('L', 'R'):
    for tag in (f'thigh.{s}', f'shin.{s}', f'foot.{s}'):
        uj = o_dir(tag) if tag.startswith('thigh.') or tag.startswith('shin.') else u_foot[s]
        refj = UP_O if tag.startswith('foot.') else FWD_O
        O_UREF[tag] = (uj, refj)

# ------------------------------------------------------------------ sampling source pose
def clip_channels(anim):
    ch = {}
    for c in anim['channels']:
        s = anim['samplers'][c['sampler']]
        ch[(c['target']['node'], c['target']['path'])] = (
            acc_arr(SJ, SB, s['input']).ravel().astype(float),
            acc_arr(SJ, SB, s['output']).astype(float))
    times = ch[next(iter(ch))][0]
    return ch, times


def source_world(ch, t):
    loc = {}
    for i in range(len(SJ['nodes'])):
        n = SJ['nodes'][i]
        T = np.array(n.get('translation', [0, 0, 0]), float)
        R = q2m(n.get('rotation', [0, 0, 0, 1])) if 'rotation' in n else np.eye(3)
        S = np.array(n.get('scale', [1, 1, 1]), float)
        if (i, 'translation') in ch: T = sample(*ch[(i, 'translation')], t)
        if (i, 'rotation') in ch:
            q = sample_q(*ch[(i, 'rotation')], t)
            R = q2m(q)
        if (i, 'scale') in ch: S = sample(*ch[(i, 'scale')], t)
        loc[i] = (T, R, S)
    out = {}
    def W(i):
        if i in out: return out[i]
        T, R, S = loc[i]
        m = np.eye(4); m[:3, :3] = R @ np.diag(S); m[:3, 3] = T
        if i in S_PARENT: m = W(S_PARENT[i]) @ m
        out[i] = m; return m
    for i in range(len(SJ['nodes'])): W(i)
    return out

# ------------------------------------------------------------------ clip names
RENAME = {'Idle': 'idle', 'Walk': 'walk', 'Run': 'run', 'Jump': 'jump'}
LOOPS = {'idle', 'walk', 'run', 'run_carry', 'walk_carry'}

# ------------------------------------------------------------------ per-frame solve
LIFT_DEAD = 0.045   # source units: gaps below this (planted foot noise / source double-support hop) are treated as contact


def solve_frame(wd, t, root_lift=0.0):
    """returns dict joint -> 3x3 world rotation, plus hips world pos"""
    def D(ji):
        return M @ (wd[ji][:3, :3] @ S_BROT[ji].T) @ M.T
    W = {}
    for tag in ('hips', 'spine', 'chest', 'neck', 'head',
                'shoulder.L', 'upperarm.L', 'forearm.L', 'hand.L',
                'shoulder.R', 'upperarm.R', 'forearm.R', 'hand.R'):
        W[tag] = D(S_HIPS if tag == 'hips' else next(s for t2, s, *_ in S_CHAIN if t2 == tag)) @ CFRAME[tag].T
    # hips position: midpoint of source hip joints, mapped
    src_hip_mid = (wd[S_UL['L']][:3, 3] + wd[S_UL['R']][:3, 3]) / 2.0
    p_hips = np.array([0.0, O_GROUND, 0.0]) + K * (M @ (src_hip_mid - np.array([0.0, S_GROUND, 0.0])))
    p_hips = p_hips + np.array([0.0, root_lift, 0.0])
    # feet + legs
    for s in ('L', 'R'):
        ssrc = swap(s)
        ft = S_FT[ssrc]
        Df = D(ft)
        # our foot world rotation
        Wf = Df @ CFRAME[f'foot.{s}'].T
        W[f'foot.{s}'] = Wf
        # source foot sole lowest point at t (rigid per source foot bone)
        pf = wd[ft][:3, 3]
        low_src = float((pf + (Df @ S_FOOTV[ssrc].T).T)[:, 1].min())
        lift = max(0.0, low_src - S_GROUND - LIFT_DEAD) * K
        # source sole reference point -> our target sole point (horizontal)
        S_ref_w = pf + Df @ S_SOLE_R[ssrc]
        P_sole = np.array([0.0, O_GROUND, 0.0]) + K * (M @ (S_ref_w - np.array([0.0, S_GROUND, 0.0])))
        r_o = O_SOLE_R[s]
        # our lowest boot vertex offset for this foot orientation
        rv = (Wf @ O_FOOTV[s].T).T
        lmin_o = float(rv[:, 1].min())
        A = np.empty(3)
        A[0] = P_sole[0] - (Wf @ r_o)[0]
        A[2] = P_sole[2] - (Wf @ r_o)[2]
        A[1] = O_GROUND + lift - lmin_o
        # hip joint (our thigh) world position
        H = p_hips + W['hips'] @ THIGH_OFF[s]
        # IK to A with source knee as pole
        K_src = wd[S_LL[ssrc]][:3, 3]
        K_map = np.array([0.0, O_GROUND, 0.0]) + K * (M @ (K_src - np.array([0.0, S_GROUND, 0.0])))
        d_vec = A - H; d = float(np.linalg.norm(d_vec))
        dmax = O_LEG_MAX - 0.0015; dmin = abs(O_L1 - O_L2) + 0.05
        clamped = False
        if d > dmax:
            # keep the ankle at its ground-contact height: pull the horizontal offset in
            dy = d_vec[1]; hlen = math.hypot(d_vec[0], d_vec[2])
            if abs(dy) < dmax - 0.005 and hlen > 1e-6:
                hmax = math.sqrt(dmax * dmax - dy * dy)
                kk = hmax / hlen
                A = np.array([H[0] + d_vec[0] * kk, A[1], H[2] + d_vec[2] * kk])
            else:
                A = H + d_vec * (dmax / d)
            d_vec = A - H; d = float(np.linalg.norm(d_vec)); clamped = True
        if d < dmin:
            A = H + d_vec * (dmin / max(d, 1e-9)); d_vec = A - H; d = dmin; clamped = True
        ax = d_vec / d
        pole = K_map - H
        perp = pole - np.dot(pole, ax) * ax
        if np.linalg.norm(perp) < 1e-6:
            fw = W['hips'] @ FWD_O
            perp = fw - np.dot(fw, ax) * ax
        perp = perp / np.linalg.norm(perp)
        a = (O_L1 * O_L1 - O_L2 * O_L2 + d * d) / (2 * d)
        h = math.sqrt(max(O_L1 * O_L1 - a * a, 0.0))
        Kp = H + a * ax + h * perp
        dir_th = (Kp - H) / np.linalg.norm(Kp - H)
        dir_sh = (A - Kp) / np.linalg.norm(A - Kp)
        # source-driven twist + minimal align to IK directions
        Wth_src = D(S_UL[ssrc]) @ CFRAME[f'thigh.{s}'].T
        Wsh_src = D(S_LL[ssrc]) @ CFRAME[f'shin.{s}'].T
        u_th = O_UREF[f'thigh.{s}'][0]; u_sh = O_UREF[f'shin.{s}'][0]
        W[f'thigh.{s}'] = rot_between(Wth_src @ u_th, dir_th) @ Wth_src
        W[f'shin.{s}'] = rot_between(Wsh_src @ u_sh, dir_sh) @ Wsh_src
        # recompute foot world rotation consistent with shin? foot fixed from source
        # (foot joint position is A; its orientation Wf is independent)
    return W, p_hips

# ------------------------------------------------------------------ our skinning (ground self-check)

O_MESH_PRIMS = []
for _prim in OJ['meshes'][0]['primitives']:
    O_MESH_PRIMS.append((acc_arr(OJ, OB, _prim['attributes']['POSITION']).astype(float),
                         acc_arr(OJ, OB, _prim['attributes']['JOINTS_0']),
                         acc_arr(OJ, OB, _prim['attributes']['WEIGHTS_0']).astype(float)))
O_SKJ = OJ['skins'][0]['joints']
_O_IBM = acc_arr(OJ, OB, OJ['skins'][0]['inverseBindMatrices']).reshape(-1, 4, 4).astype(float)
O_IBM = np.array([m.T for m in _O_IBM])


def our_world(W, p_hips):
    world = {}

    def rec(i, Rpar, ppar):
        n = OJ['nodes'][i]; nm = n.get('name')
        if nm == 'hips':
            p = ppar + Rpar @ p_hips; R = W['hips']
        elif nm in W:
            t = np.array(n.get('translation', [0, 0, 0]), float)
            p = ppar + Rpar @ t; R = W[nm]
        else:
            t = np.array(n.get('translation', [0, 0, 0]), float)
            p = ppar + Rpar @ t; R = Rpar
        world[i] = (R, p)
        for c in n.get('children', []): rec(c, R, p)
    rec(O_IDX['root'], np.eye(3), np.zeros(3))
    return world


def our_min_y(W, p_hips):
    world = our_world(W, p_hips)
    mats = []
    for k, ji in enumerate(O_SKJ):
        R, p = world[ji]
        M = np.eye(4); M[:3, :3] = R; M[:3, 3] = p
        mats.append(M @ O_IBM[k])
    mats = np.array(mats)
    miny = 1e9
    for Pp, WJ, WW in O_MESH_PRIMS:
        Ph = np.concatenate([Pp, np.ones((len(Pp), 1))], 1)
        out = np.zeros((len(Pp), 3))
        for c in range(4):
            M = mats[WJ[:, c]]
            tp = np.einsum('nij,nj->ni', M, Ph)[:, :3]
            out += WW[:, c, None] * tp
        miny = min(miny, float(out[:, 1].min()))
    return miny


# ------------------------------------------------------------------ build all clips
def densify(src_times, dur, fps=60.0):
    n = int(math.floor(dur * fps + 1e-6))
    grid = np.arange(0, n + 1) / fps
    cand = np.sort(np.concatenate([src_times, grid, [dur]]))
    out = [float(cand[0])]
    for x in cand[1:]:
        if x - out[-1] > 1e-4: out.append(float(x))
    if abs(out[-1] - dur) > 1e-9: out[-1] = dur
    return np.array(out)


JOINT_NAMES = [n for n in O_IDX if n not in ('player_with_head', 'root')]
JOINT_ORDER = sorted(JOINT_NAMES, key=lambda n: O_IDX[n])


def frames_to_locals(frames):
    rots = {j: [] for j in JOINT_NAMES}
    hip_tr = []
    for W, p_hips in frames:
        for j in JOINT_NAMES:
            pname = O_NAME.get(O_PARENT[O_IDX[j]])
            local = W[j] if pname == 'root' else W[pname].T @ W[j]
            rots[j].append(m2q(local))
        hip_tr.append(np.asarray(p_hips, float))
    return {j: np.array(v) for j, v in rots.items()}, np.array(hip_tr, float)


def interp_world(rots, hip_tr, i, s_, N):
    """world pose at fraction s_ inside key interval i (engine-style interpolation)."""
    W = {}
    for j in JOINT_ORDER:
        q = slerp_q(rots[j][i], rots[j][i + 1], s_) if i + 1 < N else rots[j][i]
        R = q2m(q)
        pname = O_NAME.get(O_PARENT[O_IDX[j]])
        W[j] = R if pname == 'root' else W[pname] @ R
    p = hip_tr[i] * (1 - s_) + hip_tr[i + 1] * s_ if i + 1 < N else hip_tr[i]
    return W, p


def build_clip(anim):
    name = RENAME.get(anim['name'], anim['name'])
    ch, times = clip_channels(anim)
    times = np.asarray(times, float)
    dur = float(times[-1])
    times = list(densify(times, dur))
    cache = {}

    nm0 = name.lower()
    wd0 = source_world(ch, 0.0)
    wd_end = source_world(ch, dur)
    fade = {}
    if nm0 in ('roll', 'swordslash'):
        for ji in wd0:
            if ji not in S_BIND_WORLD: continue
            D = wd0[ji][:3, :3] @ wd_end[ji][:3, :3].T
            fade[ji] = (q_log(m2q(D)), wd0[ji][:3, 3] - wd_end[ji][:3, 3])

    def fade_world(wd, frac):
        if not fade or frac <= 0: return wd
        out = {}
        for ji, m in wd.items():
            if ji in fade:
                om, dp = fade[ji]
                R = q2m(q_axis_angle(om * frac)) @ m[:3, :3]
                p = m[:3, 3] + dp * frac
                mm = np.eye(4); mm[:3, :3] = R; mm[:3, 3] = p
                out[ji] = mm
            else:
                out[ji] = m
        return out

    def solve_at(t):
        key = round(float(t), 6)
        if key in cache: return cache[key]
        wd = source_world(ch, float(t))
        if fade:
            wd = fade_world(wd, float(t) / dur)
        lift = 0.0
        W, p_hips = solve_frame(wd, float(t), 0.0)
        for _ in range(8):
            my = our_min_y(W, p_hips)
            res = O_GROUND - my
            if res < 3e-4: break
            lift += res
            W, p_hips = solve_frame(wd, float(t), lift)
        cache[key] = (W, p_hips)
        return W, p_hips

    frames = [solve_at(t) for t in times]
    nm = name.lower()
    # adaptive refinement: insert keys where engine-style interpolation dips below ground
    for it in range(5):
        rots, hip_tr = frames_to_locals(frames)
        N = len(times)
        bad = []
        worst = 0.0
        for i in range(N - 1):
            for s_ in (0.5, 0.25, 0.75):
                W, p = interp_world(rots, hip_tr, i, s_, N)
                my = our_min_y(W, p)
                if O_GROUND - my > worst: worst = O_GROUND - my
                if my < O_GROUND - 1e-3:
                    bad.append((i, s_))
                    break
        if not bad:
            break
        newts = []
        for i, s_ in bad:
            t_new = times[i] + (times[i + 1] - times[i]) * s_
            if min(abs(t_new - x) for x in times) > 2e-4:
                newts.append(t_new)
        if not newts:
            break
        all_t = sorted(times + newts)
        times = all_t
        frames = [solve_at(t) for t in times]
    if nm in LOOPS or nm in ('roll', 'swordslash'):
        frames[-1] = frames[0]

    rots, hip_tr = frames_to_locals(frames)
    # quaternion continuity
    for j in JOINT_NAMES:
        qs = rots[j]
        for i in range(1, len(qs)):
            if np.dot(qs[i - 1], qs[i]) < 0: qs[i] = -qs[i]
    return name, np.array(times, float), rots, hip_tr, 0


# ------------------------------------------------------------------ write into our GLB
def main():
    global OB
    # find animation tail of our v4 file
    anim_acc, anim_views = set(), set()
    for a in OJ['animations']:
        for s in a['samplers']:
            for k in ('input', 'output'):
                ai = s[k]; anim_acc.add(ai); anim_views.add(OJ['accessors'][ai]['bufferView'])
    a_min_acc = min(anim_acc); a_min_view = min(anim_views)
    nonanim_acc = [i for i in range(len(OJ['accessors'])) if i not in anim_acc]
    nonanim_views = set(OJ['accessors'][i]['bufferView'] for i in nonanim_acc)
    assert max(nonanim_acc) < a_min_acc and max(nonanim_views) < a_min_view, 'anim tail not contiguous'
    # truncate bin at start of first animation bufferView
    cut = min(OJ['bufferViews'][v].get('byteOffset', 0) for v in anim_views)
    end_nonanim = max(OJ['bufferViews'][v].get('byteOffset', 0) + OJ['bufferViews'][v]['byteLength'] for v in nonanim_views)
    assert end_nonanim <= cut, (end_nonanim, cut)
    OB = OB[:end_nonanim]
    OJ['accessors'] = OJ['accessors'][:a_min_acc]
    OJ['bufferViews'] = OJ['bufferViews'][:a_min_view]

    def add_view(data, target=None):
        while len(OB) % 4: OB.append(0)
        off = len(OB); OB.extend(bytes(data))
        bv = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target: bv['target'] = target
        OJ['bufferViews'].append(bv)
        return len(OJ['bufferViews']) - 1

    def add_acc(arr, ctype, atype, minmax=False):
        arr = np.asarray(arr)
        dt = {5125: '<u4', 5126: '<f4', 5121: '<u1', 5123: '<u2'}[ctype]
        data = arr.astype(dt).tobytes()
        bv = add_view(data)
        a = {'bufferView': bv, 'componentType': ctype, 'count': int(len(arr)), 'type': atype}
        if minmax:
            if arr.ndim == 1: a['min'] = [float(arr.min())]; a['max'] = [float(arr.max())]
            else: a['min'] = [float(x) for x in arr.min(0)]; a['max'] = [float(x) for x in arr.max(0)]
        OJ['accessors'].append(a)
        return len(OJ['accessors']) - 1

    new_anims = []
    report = []
    for anim in SJ['animations']:
        name, times, rots, hip_tr, nlift = build_clip(anim)
        na = {'name': name, 'channels': [], 'samplers': []}
        t_acc = add_acc(times.astype(np.float32), 5126, 'SCALAR', minmax=True)
        for j, qs in rots.items():
            qs = qs.astype(np.float32)
            q_acc = add_acc(qs, 5126, 'VEC4')
            na['samplers'].append({'input': t_acc, 'output': q_acc, 'interpolation': 'LINEAR'})
            na['channels'].append({'sampler': len(na['samplers']) - 1,
                                   'target': {'node': O_IDX[j], 'path': 'rotation'}})
        ht = hip_tr.astype(np.float32)
        h_acc = add_acc(ht, 5126, 'VEC3')
        na['samplers'].append({'input': t_acc, 'output': h_acc, 'interpolation': 'LINEAR'})
        na['channels'].append({'sampler': len(na['samplers']) - 1,
                               'target': {'node': O_IDX['hips'], 'path': 'translation'}})
        new_anims.append(na)
        report.append((name, len(times), float(times[-1])))
        print(f'built {name:16s} keys={len(times):3d} dur={times[-1]:.4f} rootLiftFrames={nlift}')

    OJ['animations'] = new_anims
    while len(OB) % 4: OB.append(0)
    OJ['buffers'] = [{'byteLength': len(OB)}]
    write_glb(DST, OJ, OB)
    print('wrote', DST, os.path.getsize(DST), 'bytes; K =', K, 'O_GROUND', O_GROUND, 'S_GROUND', S_GROUND)

if __name__ == '__main__':
    main()
