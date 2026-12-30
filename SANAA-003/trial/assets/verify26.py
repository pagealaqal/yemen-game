"""Verification for SANAA-003 v7: Khronos, static identity, ground contact, loops, names."""
import sys, os, json, math, subprocess
import numpy as np
import rig26 as R

HERE = os.path.dirname(os.path.abspath(__file__))
V7 = os.path.join(HERE, 'sanaa-003-player-rigged-v7.glb')
V6 = R.V6

REQUIRED = ['Idle', 'Walk', 'Run', 'Sprint', 'Jump', 'Fall', 'Land', 'Crouch', 'Climb', 'Turn',
            'Jump Start', 'Jump Loop', 'Jump Land', 'Hard Landing', 'Running Jump', 'Long Jump',
            'Vault Low', 'Vault High', 'Climb Up', 'Climb Down', 'Mantle', 'Drop Down',
            'Roll Landing', 'Get Up', 'Ladder Climbing', 'Obstacle Traversal']
LOOPS = ['Idle', 'Walk', 'Run', 'Sprint', 'Fall', 'Jump Loop', 'Climb', 'Ladder Climbing', 'Obstacle Traversal',
         'Roll Landing']


def q2m(q):
    return R.q2m(q)


def sample(times, vals, t, isq=False):
    if t <= times[0]: v = vals[0]; return v / np.linalg.norm(v) if isq else np.asarray(v, float)
    if t >= times[-1]: v = vals[-1]; return v / np.linalg.norm(v) if isq else np.asarray(v, float)
    i = int(np.searchsorted(times, t, side='right') - 1); i = max(0, min(i, len(times) - 2))
    a = (t - times[i]) / (times[i + 1] - times[i]) if times[i + 1] > times[i] else 0.0
    if isq:
        q0 = np.asarray(vals[i], float); q1 = np.asarray(vals[i + 1], float)
        return R.qslerp(q0, q1, a)
    return vals[i].astype(float) * (1 - a) + vals[i + 1].astype(float) * a


def main():
    j, b = R.read_glb(V7)
    j6, b6 = R.read_glb(V6)
    rig = R.Rig(j, b)
    names = rig.names
    idx = rig.idx
    # ---- static identity: geometry/skin/materials/images unchanged vs v6
    static_keys = ['asset', 'scene', 'scenes', 'nodes', 'skins', 'meshes', 'materials', 'textures',
                   'images', 'samplers', 'extensionsUsed', 'extensionsRequired']
    static_ok = True
    for k in static_keys:
        if json.dumps(j.get(k), sort_keys=True) != json.dumps(j6.get(k), sort_keys=True):
            print('STATIC DIFF in', k); static_ok = False
    # buffer prefix (everything before new animation data) identical
    n6 = len(b6) - (len(b6) % 4)
    pref_ok = bytes(b[:n6]) == bytes(b6[:n6])
    print('static json identical:', static_ok, '| buffer prefix identical:', pref_ok, f'({n6} bytes)')
    images_ok = all(bytes(b[img_off(img, j, b):]) for img in []) if False else None

    prim0 = j['meshes'][0]['primitives'][0]
    P0 = R.acc_arr(j, b, prim0['attributes']['POSITION']).astype(float)
    ground = float(P0[:, 1].min())
    WJ = R.acc_arr(j, b, prim0['attributes']['JOINTS_0'])
    WW = R.acc_arr(j, b, prim0['attributes']['WEIGHTS_0']).astype(float)
    sk = j['skins'][0]; joints = sk['joints']
    ibm = R.acc_arr(j, b, sk['inverseBindMatrices']).reshape(-1, 4, 4).astype(float)
    IBM = np.array([m.T for m in ibm])
    prims = []
    for prim in j['meshes'][0]['primitives']:
        prims.append((R.acc_arr(j, b, prim['attributes']['POSITION']).astype(float),
                      R.acc_arr(j, b, prim['attributes']['JOINTS_0']),
                      R.acc_arr(j, b, prim['attributes']['WEIGHTS_0']).astype(float)))
    foot_sel = {}
    for s in ('L', 'R'):
        kk = joints.index(idx['foot.' + s])
        foot_sel[s] = np.where((WJ[:, 0] == kk) & (WW[:, 0] > 0.5))[0]

    # idle t=0 pose for crossfade reference
    idle = [a for a in j['animations'] if a['name'] == 'Idle'][0]
    def clip_channels(a):
        ch = {}
        for c in a['channels']:
            s = a['samplers'][c['sampler']]
            ch[(names[c['target']['node']], c['target']['path'])] = (
                np.asarray(R.acc_arr(j, b, s['input'])).ravel().astype(float),
                R.acc_arr(j, b, s['output']).astype(float))
        return ch

    def world_pose(ch, t):
        W = {}
        hp = sample(*ch[('hips', 'translation')], t)
        for i in range(len(j['nodes'])):
            nm = names[i]; n = j['nodes'][i]
            T = np.asarray(n.get('translation', [0, 0, 0]), float)
            if nm == 'hips': T = hp
            q = np.array([0, 0, 0, 1.0])
            if (nm, 'rotation') in ch: q = sample(*ch[(nm, 'rotation')], t, isq=True)
            M = np.eye(4); M[:3, :3] = q2m(q); M[:3, 3] = T
            W[i] = W[rig.parent[i]] @ M if i in rig.parent else M
        return W

    def skin_min(W):
        mats = np.array([W[ji] @ IBM[k] for k, ji in enumerate(joints)])
        mins = []; foots = {'L': [], 'R': []}
        for pi, (P, J4, Wt) in enumerate(prims):
            Ph = np.concatenate([P, np.ones((len(P), 1))], 1)
            out = np.zeros((len(P), 3))
            for c in range(4):
                M = mats[J4[:, c]]
                tp = np.einsum('nij,nj->ni', M, Ph)[:, :3]
                out += Wt[:, c, None] * tp
            mins.append(float(out[:, 1].min()))
            if pi == 0:
                for s in ('L', 'R'):
                    foots[s] = float(out[foot_sel[s], 1].min())
        return min(mins), foots

    # idle reference pose (quats + hips)
    ch0 = clip_channels(idle)
    idle_q = {nm: sample(*ch0[(nm, 'rotation')], 0.0, isq=True) for nm in rig.JOINTS}
    idle_h = sample(*ch0[('hips', 'translation')], 0.0)

    metrics = {}
    print(f"\n{'clip':20s} {'dur':>6s} {'keys':>4s} {'sink_mm':>8s} {'lift_mm':>8s} {'contact':>9s} {'loopRot':>8s} {'loopPos_mm':>10s} {'drift_mm':>8s} {'startIdle':>9s} {'endIdle':>8s}")
    for a in j['animations']:
        ch = clip_channels(a)
        times = ch[('hips', 'translation')][0]
        dur = float(times[-1])
        n = max(2, int(round(dur * 60)) + 1)
        ts = np.linspace(0, dur, n)
        minys = []; lows = []; lifts = []
        for t in ts:
            W = world_pose(ch, float(t))
            mn, foots = skin_min(W)
            minys.append(mn)
            lows.append(min(foots['L'], foots['R']))
            lifts.append(max(foots['L'], foots['R']))
        sink = (ground - min(minys)) * 1000
        lowarr = np.array(lows)
        contact = int((np.abs(lowarr - ground) < 0.002).sum())
        lift = (max(lifts) - ground) * 1000
        # loop closure
        W0 = world_pose(ch, 0.0); W1 = world_pose(ch, dur)
        mr = 0.0; mp = 0.0
        for i in range(len(j['nodes'])):
            if names[i] in ('player_with_head', 'root'): continue
            R0 = W0[i][:3, :3]; R1 = W1[i][:3, :3]
            ang = np.degrees(np.arccos(np.clip((np.trace(R0.T @ R1) - 1) / 2, -1, 1)))
            mr = max(mr, float(ang)); mp = max(mp, float(np.linalg.norm(W0[i][:3, 3] - W1[i][:3, 3])))
        # horizontal drift of hips over clip
        hp = ch[('hips', 'translation')][1]
        drift = float(np.hypot(hp[-1][0] - hp[0][0], hp[-1][2] - hp[0][2])) * 1000
        # pose distance to Idle t=0 (max joint angle / hips distance)
        def pose_dist(W):
            ang = 0.0
            Wi = world_pose(ch0, 0.0)
            for i in range(len(j['nodes'])):
                if names[i] in ('player_with_head', 'root'): continue
                Rp = Wi[i][:3, :3]; Rq = W[i][:3, :3]
                ang = max(ang, float(np.degrees(np.arccos(np.clip((np.trace(Rp.T @ Rq) - 1) / 2, -1, 1)))))
            dp = float(np.linalg.norm(W[idx['hips']][:3, 3] - Wi[idx['hips']][:3, 3])) * 1000
            return ang, dp
        s_ang, s_dp = pose_dist(W0)
        e_ang, e_dp = pose_dist(W1)
        metrics[a['name']] = dict(dur=dur, keys=len(times), sink_mm=sink, lift_mm=lift, contact_frames=contact,
                                  frames=n, loop_rot=mr, loop_pos_mm=mp * 1000, drift_mm=drift,
                                  start_idle_ang=s_ang, start_idle_hips_mm=s_dp,
                                  end_idle_ang=e_ang, end_idle_hips_mm=e_dp)
        print(f"{a['name']:20s} {dur:6.3f} {len(times):4d} {sink:8.2f} {lift:8.1f} {contact:4d}/{n:<4d} {mr:8.2f} {mp*1000:10.2f} {drift:8.2f} {s_ang:9.2f} {e_ang:8.2f}")

    got = [a['name'] for a in j['animations']]
    print('\nnames exact:', got == REQUIRED, '| count', len(got))
    if got != REQUIRED:
        print('missing:', [x for x in REQUIRED if x not in got], 'extra:', [x for x in got if x not in REQUIRED])
    json.dump(metrics, open(os.path.join(HERE, 'verify26_metrics.json'), 'w'), indent=1)
    # Khronos
    try:
        r = subprocess.run(['node', '/tmp/gltfval/val.mjs', V7], capture_output=True, text=True, timeout=120)
        print(r.stdout.strip()[:2000])
        if r.stderr.strip(): print('stderr:', r.stderr.strip()[:500])
    except Exception as e:
        print('khronos run failed:', e)


if __name__ == '__main__':
    main()
