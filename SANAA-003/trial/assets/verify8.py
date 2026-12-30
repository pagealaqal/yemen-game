"""Verification for SANAA-003 v8: Khronos, static identity, ground contact, loops,
chain continuity, names and 'no base-character data' provenance checks."""
import sys, os, json, math, subprocess, hashlib
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
import rig26 as R
from skin8 import Skinner

V8 = os.path.join(HERE, 'sanaa-003-player-rigged-v8.glb')
V6 = R.V6
V5 = R.V5

REQUIRED = ['Idle', 'Walk', 'Run', 'Sprint', 'Jump', 'Fall', 'Land', 'Crouch', 'Climb', 'Turn',
            'Jump Start', 'Jump Loop', 'Jump Land', 'Hard Landing', 'Running Jump', 'Long Jump',
            'Vault Low', 'Vault High', 'Climb Up', 'Climb Down', 'Mantle', 'Drop Down',
            'Roll Landing', 'Get Up', 'Ladder Climbing', 'Obstacle Traversal']
LOOPS = ['Idle', 'Walk', 'Run', 'Sprint', 'Fall', 'Jump Loop', 'Climb', 'Ladder Climbing',
         'Obstacle Traversal']
CHAINS = [
    ('Jump', 'start', 'Jump Start', 'start'),
    ('Jump', '0.400', 'Jump Start', 'end'),
    ('Jump', '0.400', 'Jump Land', 'start'),
    ('Jump', 'end', 'Jump Land', 'end'),
    ('Fall', 'end', 'Land', 'start'),
    ('Fall', 'end', 'Hard Landing', 'start'),
    ('Drop Down', 'end', 'Land', 'start'),
    ('Roll Landing', 'end', 'Get Up', 'start'),
    ('Running Jump', 'end', 'Jump Loop', 'start'),
    ('Jump Start', 'end', 'Jump Loop', 'start'),
    ('Jump Loop', 'end', 'Jump Land', 'start'),
    ('Jump Land', 'end', 'Idle', 'start'),
    ('Jump', 'end', 'Idle', 'start'),
    ('Get Up', 'end', 'Idle', 'start'),
    ('Idle', 'end', 'Idle', 'start'),
]


def sample(times, vals, t, isq=False):
    if t <= times[0]:
        v = vals[0]
        return v / np.linalg.norm(v) if isq else np.asarray(v, float)
    if t >= times[-1]:
        v = vals[-1]
        return v / np.linalg.norm(v) if isq else np.asarray(v, float)
    i = int(np.searchsorted(times, t, side='right') - 1); i = max(0, min(i, len(times) - 2))
    a = (t - times[i]) / (times[i + 1] - times[i]) if times[i + 1] > times[i] else 0.0
    if isq:
        q0 = np.asarray(vals[i], float); q1 = np.asarray(vals[i + 1], float)
        return R.qslerp(q0, q1, a)
    return vals[i].astype(float) * (1 - a) + vals[i + 1].astype(float) * a


def main():
    j, b = R.read_glb(V8)
    j6, b6 = R.read_glb(V6)
    j5, b5 = R.read_glb(V5)
    rig = R.Rig(j, b)
    names = rig.names
    print('v8 size', os.path.getsize(V8), 'sha256', hashlib.sha256(open(V8, 'rb').read()).hexdigest())

    # ---------------- static identity vs v6
    static_keys = ['asset', 'scene', 'scenes', 'nodes', 'skins', 'meshes', 'materials', 'textures',
                   'images', 'extensionsUsed', 'extensionsRequired']
    static_ok = all(json.dumps(j.get(k), sort_keys=True) == json.dumps(j6.get(k), sort_keys=True)
                    for k in static_keys)
    acc_ok = json.dumps(j['accessors'][:15], sort_keys=True) == json.dumps(j6['accessors'][:15], sort_keys=True)
    bv_ok = json.dumps(j['bufferViews'][:21], sort_keys=True) == json.dumps(j6['bufferViews'][:21], sort_keys=True)
    prefix = max(bv.get('byteOffset', 0) + bv['byteLength'] for bv in j['bufferViews'][:21])
    pref_ok = bytes(b[:prefix]) == bytes(b6[:prefix])
    print(f'static json identical: {static_ok} | accessors[0:15]: {acc_ok} | bufferViews[0:21]: {bv_ok} | '
          f'static buffer prefix identical: {pref_ok} ({prefix} B of {len(b)})')

    # ---------------- provenance: no base-character / v5 / v6 animation data in the file
    old_arrays = []
    for (jj, bb) in ((j6, b6), (j5, b5)):
        for a in jj['animations']:
            for s in a['samplers']:
                for ai in (s['input'], s['output']):
                    old_arrays.append(R.acc_arr(jj, bb, ai).tobytes())
    old_set = set(old_arrays)
    new_arrays = []
    for a in j['animations']:
        for s in a['samplers']:
            for ai in (s['input'], s['output']):
                new_arrays.append(R.acc_arr(j, b, ai).tobytes())
    overlap = sum(1 for x in new_arrays if x in old_set)
    only_new_views = all(j['accessors'][ai]['bufferView'] >= 21
                         for a in j['animations'] for s in a['samplers'] for ai in (s['input'], s['output']))
    no_uri = not any('uri' in im for im in j.get('images', []))
    print(f'provenance: animation accessors bytes identical to v5/v6 retargeted clips: {overlap} | '
          f'all animation data in new bufferViews(>=21): {only_new_views} | no external URIs: {no_uri} | '
          f'v6 animation bytes in v8 buffer: {bytes(b6[prefix:prefix+16]) in bytes(b)}')

    # ---------------- per-clip metrics
    skin = Skinner(j6, b6, rig)
    ground = rig.ground
    idx = rig.idx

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
            M = np.eye(4); M[:3, :3] = R.q2m(q); M[:3, 3] = T
            W[i] = W[rig.parent[i]] @ M if i in rig.parent else M
        return W

    def pose_dist(Wa, Wb):
        ang = 0.0
        for i in range(len(j['nodes'])):
            if names[i] in ('player_with_head', 'root'): continue
            R0 = Wa[i][:3, :3]; R1 = Wb[i][:3, :3]
            ang = max(ang, float(np.degrees(np.arccos(np.clip((np.trace(R0.T @ R1) - 1) / 2, -1, 1)))))
        dp = float(np.linalg.norm(Wa[idx['hips']][:3, 3] - Wb[idx['hips']][:3, 3])) * 1000
        return ang, dp

    chans = {a['name']: clip_channels(a) for a in j['animations']}
    idle_W0 = world_pose(chans['Idle'], 0.0)
    metrics = {}
    print(f"\n{'clip':20s} {'dur':>6s} {'keys':>4s} {'sink_mm':>8s} {'sub_mm':>7s} {'lift_mm':>8s} {'contact':>9s} {'loopRot':>8s} "
          f"{'loopPos_mm':>10s} {'drift_mm':>8s} {'startIdle':>9s} {'endIdle':>8s}")
    for a in j['animations']:
        ch = chans[a['name']]
        times = ch[('hips', 'translation')][0]
        dur = float(times[-1])
        n = max(2, int(round(dur * 60)) + 1)
        ts = np.linspace(0, dur, n)
        minys = []; lows = []; lifts = []
        for t in ts:
            W = world_pose(ch, float(t))
            # solve pose -> quats dict for the skinner
            qd = {nm: (sample(*ch[(nm, 'rotation')], float(t), isq=True) if (nm, 'rotation') in ch
                       else np.array([0, 0, 0, 1.0])) for nm in rig.JOINTS}
            hp = sample(*ch[('hips', 'translation')], float(t))
            mn, fL, fR = skin.feet_and_min(qd, hp)
            minys.append(mn); lows.append(min(fL, fR)); lifts.append(max(fL, fR))
        sink = (ground - min(minys)) * 1000
        # sub-frame check: engine interpolates LINEAR between keys -> evaluate at 240 Hz
        sub = 0.0
        for t in np.arange(0.0, dur + 1e-9, 1.0 / 240):
            qd = {nm: (sample(*ch[(nm, 'rotation')], float(t), isq=True) if (nm, 'rotation') in ch
                       else np.array([0, 0, 0, 1.0])) for nm in rig.JOINTS}
            hp2 = sample(*ch[('hips', 'translation')], float(t))
            sub = max(sub, ground - skin.min_y(qd, hp2))
        sub *= 1000
        lowarr = np.array(lows)
        contact = int((np.abs(lowarr - ground) < 0.002).sum())
        lift = (max(lifts) - ground) * 1000
        W0 = world_pose(ch, 0.0); W1 = world_pose(ch, dur)
        mr, mp = pose_dist(W0, W1)
        hp = ch[('hips', 'translation')][1]
        drift = float(np.hypot(hp[-1][0] - hp[0][0], hp[-1][2] - hp[0][2])) * 1000
        s_ang, s_dp = pose_dist(idle_W0, W0)
        e_ang, e_dp = pose_dist(idle_W0, W1)
        metrics[a['name']] = dict(dur=dur, keys=len(times), sink_mm=sink, subframe_mm=sub, lift_mm=lift, contact_frames=contact,
                                  frames=n, loop_rot=mr, loop_pos_mm=mp, drift_mm=drift,
                                  start_idle_ang=s_ang, start_idle_hips_mm=s_dp,
                                  end_idle_ang=e_ang, end_idle_hips_mm=e_dp)
        print(f"{a['name']:20s} {dur:6.3f} {len(times):4d} {sink:8.2f} {sub:7.2f} {lift:8.1f} {contact:4d}/{n:<4d} {mr:8.2f} "
              f"{mp:10.2f} {drift:8.2f} {s_ang:9.2f} {e_ang:8.2f}")
    json.dump(metrics, open(os.path.join(HERE, 'verify8_metrics.json'), 'w'), indent=1)

    # ---------------- chain continuity
    print('\nchains (max joint angle | hips offset):')
    chain_rows = []
    for a1, e1, a2, e2 in CHAINS:
        def _t(a, e):
            if e == 'start': return 0.0
            if e == 'end': return float(chans[a][('hips', 'translation')][0][-1])
            return float(e)
        t1 = _t(a1, e1); t2 = _t(a2, e2)
        ang, dp = pose_dist(world_pose(chans[a1], t1), world_pose(chans[a2], t2))
        print(f'  {a1:14s} {e1:5s} -> {a2:14s} {e2:5s} : {ang:6.2f} deg | {dp:6.2f} mm')
        chain_rows.append(dict(a=a1, ae=e1, b=a2, be=e2, ang=ang, hips_mm=dp))

    got = [a['name'] for a in j['animations']]
    print('\nnames exact:', got == REQUIRED, '| count', len(got))
    if got != REQUIRED:
        print('missing:', [x for x in REQUIRED if x not in got], 'extra:', [x for x in got if x not in REQUIRED])

    json.dump({'metrics': metrics, 'chains': chain_rows, 'static_ok': static_ok, 'prefix': prefix,
               'overlap': overlap, 'only_new_views': only_new_views, 'no_uri': no_uri},
              open(os.path.join(HERE, 'verify8_summary.json'), 'w'), indent=1)

    # ---------------- Khronos
    r = subprocess.run(['node', '/tmp/gltfval/val.mjs', V8], capture_output=True, text=True, timeout=180)
    print(r.stdout.strip()[:2000])
    if r.stderr.strip(): print('stderr:', r.stderr.strip()[:500])
    open(os.path.join(HERE, 'khronos_v8.txt'), 'w').write(r.stdout)


if __name__ == '__main__':
    main()
