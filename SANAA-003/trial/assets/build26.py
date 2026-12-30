"""Build SANAA-003 v7: 26 clips with the owner's exact names on the v6 skeleton."""
import math, json, os, sys
import numpy as np
import rig26 as R
import clips as C

FPS = 60
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'sanaa-003-player-rigged-v7.glb')


class Builder:
    def __init__(self, j, b):
        self.j = j; self.b = b

    def add_view(self, data, target=None):
        while len(self.b) % 4: self.b.append(0)
        off = len(self.b); self.b.extend(data)
        bv = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        self.j['bufferViews'].append(bv)
        return len(self.j['bufferViews']) - 1

    def add_acc(self, arr, ctype, atype, minmax=False):
        arr = np.asarray(arr)
        dt = {5126: '<f4'}[ctype]
        data = arr.astype(dt).tobytes()
        bv = self.add_view(data)
        a = {'bufferView': bv, 'componentType': ctype, 'count': int(len(arr)), 'type': atype}
        if minmax:
            a['min'] = [float(np.min(arr))]; a['max'] = [float(np.max(arr))]
        self.j['accessors'].append(a)
        return len(self.j['accessors']) - 1


def read_clip_arrays(j, b, anim):
    """name -> (times, {joint: quats}, hips)"""
    names = {i: n.get('name') for i, n in enumerate(j['nodes'])}
    ch = {}
    for c in anim['channels']:
        s = anim['samplers'][c['sampler']]
        ch[(names[c['target']['node']], c['target']['path'])] = (
            R.acc_arr(j, b, s['input']).ravel().astype(float),
            R.acc_arr(j, b, s['output']).astype(float))
    times = ch[('hips', 'translation')][0]
    quats = {nm: ch[(nm, 'rotation')][1] for nm in ch if ch[(nm, 'rotation')] is not None} if False else {}
    for (nm, path), (t, v) in ch.items():
        if path == 'rotation': quats[nm] = v
    hips = ch[('hips', 'translation')][1]
    return times, quats, hips


def sample_arrays(times, vals, t, isq=False):
    if t <= times[0]: v = vals[0]; return v / np.linalg.norm(v) if isq else np.array(v, float)
    if t >= times[-1]: v = vals[-1]; return v / np.linalg.norm(v) if isq else np.array(v, float)
    k = int(np.searchsorted(times, t, side='right') - 1); k = max(0, min(k, len(times) - 2))
    a = (t - times[k]) / (times[k + 1] - times[k]) if times[k + 1] > times[k] else 0.0
    if isq:
        q0 = np.asarray(vals[k], float); q1 = np.asarray(vals[k + 1], float)
        return R.qslerp(q0, q1, a)
    v = vals[k].astype(float) * (1 - a) + vals[k + 1].astype(float) * a
    return v


def force_loop(quats, hips):
    for nm in quats:
        quats[nm][-1] = quats[nm][0]
    hips[-1] = hips[0]


def fix_signs(quats):
    for nm, arr in quats.items():
        for i in range(1, len(arr)):
            if float(np.dot(arr[i], arr[i - 1])) < 0:
                arr[i] = -arr[i]


def make_clip(bd, rig, name, times, quats, hips):
    node_of = rig.idx
    anim = {'name': name, 'channels': [], 'samplers': []}
    t_acc = bd.add_acc(np.asarray(times, np.float32), 5126, 'SCALAR', minmax=True)
    for nm in rig.JOINTS:
        q = np.asarray(quats[nm], np.float32)
        o = bd.add_acc(q, 5126, 'VEC4')
        anim['samplers'].append({'input': t_acc, 'output': o, 'interpolation': 'LINEAR'})
        anim['channels'].append({'sampler': len(anim['samplers']) - 1,
                                 'target': {'node': node_of[nm], 'path': 'rotation'}})
    o = bd.add_acc(np.asarray(hips, np.float32), 5126, 'VEC3')
    anim['samplers'].append({'input': t_acc, 'output': o, 'interpolation': 'LINEAR'})
    anim['channels'].append({'sampler': len(anim['samplers']) - 1,
                             'target': {'node': node_of['hips'], 'path': 'translation'}})
    return anim


def build_proc(rig, D, fn_spec, dur, loop=False):
    n = max(2, int(round(dur * FPS)))
    times = np.linspace(0.0, dur, n + 1)
    quats = {nm: [] for nm in rig.JOINTS}
    hips = []
    for t in times:
        spec = fn_spec(float(t), D)
        q, hp = rig.solve(spec)
        for nm in rig.JOINTS:
            quats[nm].append(np.asarray(q[nm], float))
        hips.append(np.asarray(hp, float))
    for nm in rig.JOINTS:
        quats[nm] = np.array(quats[nm])
    hips = np.array(hips)
    if loop:
        force_loop(quats, hips)
    fix_signs(quats)
    return times, quats, hips


def build_quat(rig, fn, dur, loop=False):
    n = max(2, int(round(dur * FPS)))
    times = np.linspace(0.0, dur, n + 1)
    quats = {nm: [] for nm in rig.JOINTS}
    hips = []
    for t in times:
        q, hp = fn(float(t))
        for nm in rig.JOINTS:
            quats[nm].append(np.asarray(q[nm], float))
        hips.append(np.asarray(hp, float))
    for nm in rig.JOINTS:
        quats[nm] = np.array(quats[nm])
    hips = np.array(hips)
    if loop:
        force_loop(quats, hips)
    fix_signs(quats)
    return times, quats, hips


def slice_clip(src, t0, t1, loop=False):
    """resample an existing clip (times, quats, hips) into [t0, t1] at 60 Hz."""
    times, quats, hips = src
    dur = t1 - t0
    n = max(2, int(round(dur * FPS)))
    ts = np.linspace(t0, t1, n + 1)
    out_times = ts - t0
    qo = {nm: np.array([sample_arrays(times, quats[nm], float(t), isq=True) for t in ts]) for nm in quats}
    ho = np.array([sample_arrays(times, hips, float(t)) for t in ts])
    if loop:
        force_loop(qo, ho)
    fix_signs(qo)
    return out_times, qo, ho


def main():
    j, b = R.read_glb(R.V6)
    rig = R.Rig(j, b)
    D = R.make_defaults(rig)
    bd = Builder(j, b)
    j5, b5 = R.read_glb(R.V5)

    src_v6 = {}
    for a in j['animations']:
        src_v6[a['name']] = read_clip_arrays(j, b, a)
    roll_v5 = None
    for a in j5['animations']:
        if a['name'] == 'Roll':
            roll_v5 = read_clip_arrays(j5, b5, a)
    # Roll copied verbatim (v5 accessors) -> re-add to v7 buffer
    roll_t, roll_q, roll_h = roll_v5
    fix_signs(roll_q)

    out = []  # (name, kind, data)

    def add_direct(name, aname):
        # duplicate the v6 animation dict, share samplers/accessors
        a = [x for x in j['animations'] if x['name'] == aname][0]
        a2 = json.loads(json.dumps(a)); a2['name'] = name
        out.append(a2)

    add_direct('Idle', 'idle')
    add_direct('Walk', 'walk')
    add_direct('Run', 'run')

    # Sprint
    sf, sdur = C.sprint_fn(D, rig)
    s_t, s_q, s_h = build_proc(rig, D, sf, sdur, loop=True)
    out.append(make_clip(bd, rig, 'Sprint', s_t, s_q, s_h))
    add_direct('Jump', 'jump')

    def proc(name, res, loop=False):
        fn_spec, dur = res
        times, q, hip = build_proc(rig, D, fn_spec, dur, loop=loop)
        out.append(make_clip(bd, rig, name, times, q, hip))

    proc('Fall', C.fall_fn(D, rig), loop=True)
    proc('Land', C.land_fn(D, rig))
    proc('Crouch', C.crouch_fn(D, rig))
    proc('Climb', C.climb_loop_fn(D, rig), loop=True)
    proc('Turn', C.turn_fn(D, rig))

    # Jump Start / Jump Land sliced from the retargeted Jump
    jt, jq, jh = src_v6['jump']
    out.append(make_clip(bd, rig, 'Jump Start', *slice_clip((jt, jq, jh), 0.0, 0.178)))
    proc('Jump Loop', C.jumploop_fn(D, rig), loop=True)
    out.append(make_clip(bd, rig, 'Jump Land', *slice_clip((jt, jq, jh), 0.650, float(jt[-1]))))
    proc('Hard Landing', C.hard_landing_fn(D, rig))
    proc('Running Jump', C.running_jump_fn(D, rig))
    proc('Long Jump', C.long_jump_fn(D, rig))
    proc('Vault Low', C.vault_low_fn(D, rig))
    proc('Vault High', C.vault_high_fn(D, rig))
    proc('Climb Up', C.climb_up_fn(D, rig))
    proc('Climb Down', C.climb_down_fn(D, rig))
    proc('Mantle', C.mantle_fn(D, rig))
    proc('Drop Down', C.drop_down_fn(D, rig))

    # Roll Landing = v5 Roll retargeted clip verbatim (renamed)
    fix_signs(roll_q)
    out.append(make_clip(bd, rig, 'Roll Landing', roll_t, {nm: roll_q[nm] for nm in rig.JOINTS}, roll_h))

    # Get Up from Roll t=0 pose
    cap_q = {nm: roll_q[nm][0].copy() for nm in rig.JOINTS}
    cap_h = roll_h[0].copy()
    fn, dur = C.getup_data(D, rig, (cap_q, cap_h))
    times, q, hip = build_quat(rig, fn, dur)
    out.append(make_clip(bd, rig, 'Get Up', times, q, hip))

    proc('Ladder Climbing', C.ladder_loop_fn(D, rig), loop=True)
    proc('Obstacle Traversal', C.obstacle_loop_fn(D, rig), loop=True)

    names = [a['name'] for a in out]
    print('clips:', len(names))
    for a in out:
        ts = np.asarray(R.acc_arr(j, b, a['samplers'][0]['input'])).ravel()
        print(f"  {a['name']:20s} {float(ts[-1]):6.3f}s keys={len(ts)}")
    j['animations'] = out
    R.write_glb(OUT, j, b)
    print('wrote', OUT, os.path.getsize(OUT))


if __name__ == '__main__':
    main()
