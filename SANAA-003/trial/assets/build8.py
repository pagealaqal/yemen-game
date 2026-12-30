"""Build SANAA-003 v8: 26 clips, ALL authored procedurally on the 20-joint rig.

Starts from v6's geometry / skin / materials / images only (bufferViews 0..20,
accessors 0..14). Nothing from the retargeted base-character clips (v5/v6
animations) is copied: the new buffer is the v6 static prefix + our own
animation data, and every animation accessor is written by this builder.
"""
import json, copy, os, sys, math
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
import rig26 as R
import rig8 as R8
import clips as C7
import authored8 as A8
from skin8 import Skinner

FPS = 60
V6 = R.V6
OUT = os.path.join(HERE, 'sanaa-003-player-rigged-v8.glb')
N_STATIC_BV = 21    # v6 bufferViews 0..20: geometry, images, skin
N_STATIC_ACC = 15   # v6 accessors 0..14


class Builder:
    def __init__(self, j, b):
        self.j = j; self.b = b

    def add_view(self, data):
        while len(self.b) % 4: self.b.append(0)
        off = len(self.b); self.b.extend(data)
        self.j['bufferViews'].append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data)})
        return len(self.j['bufferViews']) - 1

    def add_acc(self, arr, ctype, atype, minmax=False):
        arr = np.asarray(arr)
        data = arr.astype('<f4').tobytes()
        bv = self.add_view(data)
        a = {'bufferView': bv, 'componentType': ctype, 'count': int(len(arr)), 'type': atype}
        if minmax:
            a['min'] = [float(np.min(arr))]; a['max'] = [float(np.max(arr))]
        self.j['accessors'].append(a)
        return len(self.j['accessors']) - 1


def fix_signs(quats):
    for nm, arr in quats.items():
        for i in range(1, len(arr)):
            if float(np.dot(arr[i], arr[i - 1])) < 0:
                arr[i] = -arr[i]


def force_loop(quats, hips):
    for nm in quats:
        quats[nm][-1] = quats[nm][0]
    hips[-1] = hips[0]


def make_clip(bd, rig, name, times, quats, hips):
    anim = {'name': name, 'channels': [], 'samplers': []}
    t_acc = bd.add_acc(np.asarray(times, np.float32), 5126, 'SCALAR', minmax=True)
    for nm in rig.JOINTS:
        q = np.asarray(quats[nm], np.float32)
        o = bd.add_acc(q, 5126, 'VEC4')
        anim['samplers'].append({'input': t_acc, 'output': o, 'interpolation': 'LINEAR'})
        anim['channels'].append({'sampler': len(anim['samplers']) - 1,
                                 'target': {'node': rig.idx[nm], 'path': 'rotation'}})
    o = bd.add_acc(np.asarray(hips, np.float32), 5126, 'VEC3')
    anim['samplers'].append({'input': t_acc, 'output': o, 'interpolation': 'LINEAR'})
    anim['channels'].append({'sampler': len(anim['samplers']) - 1,
                             'target': {'node': rig.idx['hips'], 'path': 'translation'}})
    return anim


def sample_fn(rig, D, fn_spec, dur, loop=False, fps=FPS):
    n = max(2, int(round(dur * fps)))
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


def build_roll(rig, D, skin, fps=120):
    """Roll Landing with iterative ground-clearance lift for the somersault."""
    n = int(round(A8.T_ROLL * fps))
    times = np.linspace(0.0, A8.T_ROLL, n + 1)
    lift = np.zeros(len(times))

    def liftf(t):
        return float(np.interp(t, times, lift))

    for it in range(5):
        fn, dur = A8.roll_fn(D, rig, lift=liftf)
        quats = {nm: [] for nm in rig.JOINTS}
        hips = []
        for t in times:
            q, hp = rig.solve(fn(float(t), D))
            for nm in rig.JOINTS:
                quats[nm].append(np.asarray(q[nm], float))
            hips.append(np.asarray(hp, float))
        for nm in rig.JOINTS:
            quats[nm] = np.array(quats[nm])
        hips = np.array(hips)
        fix_signs(quats)
        deficits = np.zeros(len(times))
        for i, t in enumerate(times):
            my = skin.min_y({nm: quats[nm][i] for nm in rig.JOINTS}, hips[i])
            target = rig.ground + 0.0002
            if my < target and 0.13 <= t <= 0.82:
                deficits[i] = target - my
        print(f'  roll lift iter {it}: max lift needed {deficits.max()*1000:7.2f} mm, frames {int((deficits>0).sum())}')
        if deficits.max() < 0.0008:
            break
        lift += deficits
    return times, quats, hips


def make_stand(j, b):
    """Neutral STAND = pose of our authored Idle at t=0."""
    rig0 = R8.Rig8(j, b)                    # rest-pose stand
    D0 = R8.make_defaults(rig0, knee_out=6.0)
    neutral = dict(D0)
    neutral.update(A8.NEUTRAL)
    neutral['hips_y'] = 0.030 - 0.006       # STAND hips 6 mm below rest so the legs breathe by IK
    q0, h0 = rig0.solve(neutral)
    rig = R8.Rig8(j, b)
    rig.set_stand(q0, h0)
    D = R8.make_defaults(rig, knee_out=6.0)
    # sanity: solve(neutral_spec(D)) reproduces the stand pose
    q1, h1 = rig.solve(A8.neutral_spec(D))
    assert np.allclose(h1, rig.stand_hips, atol=1e-9), (h1, rig.stand_hips)
    return rig, D


def main():
    j6, b6 = R.read_glb(V6)
    rig, D = make_stand(j6, b6)
    print('STAND hips', rig.stand_hips.round(5), 'feet L', rig.stand_foot['L'].round(4),
          'R', rig.stand_foot['R'].round(4))

    # ---- new file: v6 static prefix only
    j = copy.deepcopy(j6)
    j['bufferViews'] = copy.deepcopy(j6['bufferViews'][:N_STATIC_BV])
    j['accessors'] = copy.deepcopy(j6['accessors'][:N_STATIC_ACC])
    prefix = max(bv.get('byteOffset', 0) + bv['byteLength'] for bv in j['bufferViews'])
    print('static prefix bytes', prefix, 'of', len(b6))
    b = bytearray(b6[:prefix])
    j['animations'] = []
    bd = Builder(j, b)
    skin = Skinner(j6, b6, rig)

    out = []

    DOUBLE_FPS = ('Jump', 'Jump Start', 'Jump Land', 'Land', 'Hard Landing', 'Vault Low', 'Vault High',
                  'Drop Down', 'Long Jump', 'Running Jump')

    def proc(name, res, loop=False, fps=None):
        fn_spec, dur = res
        if not name.startswith(('Idle', 'Walk', 'Run', 'Jump', 'Land', 'Hard Landing', 'Drop Down',
                                'Roll Landing', 'Get Up', 'Running Jump')):
            base_fn = fn_spec
            fn_spec = lambda t, D: A8.clamp_hips(base_fn(t, D), rig)
        if fps is None:
            fps = 120 if name in DOUBLE_FPS else FPS
        times, q, hip = sample_fn(rig, D, fn_spec, dur, loop=loop, fps=fps)
        out.append(make_clip(bd, rig, name, times, q, hip))

    # 1-3 authored idle/walk/run
    proc('Idle', A8.idle_fn(D, rig), loop=True)
    proc('Walk', A8.walk_fn(D, rig), loop=True)
    proc('Run', A8.run_fn(D, rig), loop=True)
    # 4 sprint (authored in v7)
    proc('Sprint', C7.sprint_fn(D, rig), loop=True)
    # 5 jump
    proc('Jump', A8.jump_fn(D, rig))
    # 6 fall
    proc('Fall', C7.fall_fn(D, rig), loop=True)
    # 7 land
    proc('Land', A8.land_fn(D, rig))
    # 8 crouch
    proc('Crouch', C7.crouch_fn(D, rig))
    # 9 climb loop
    proc('Climb', C7.climb_loop_fn(D, rig), loop=True)
    # 10 turn
    proc('Turn', C7.turn_fn(D, rig))
    # 11 jump start (slice of our jump: 0 -> apex)
    proc('Jump Start', A8.jump_start_fn(D, rig))
    # 12 jump loop (hovers on the jump apex pose)
    proc('Jump Loop', A8.jumploop_fn(D, rig), loop=True)
    # 13 jump land (slice of our jump: apex -> end)
    proc('Jump Land', A8.jump_land_fn(D, rig))
    # 14 hard landing
    proc('Hard Landing', A8.hard_landing_fn(D, rig))
    # 15 running jump
    proc('Running Jump', A8.running_jump_fn(D, rig))
    # 16 long jump
    proc('Long Jump', C7.long_jump_fn(D, rig))
    # 17-18 vaults
    proc('Vault Low', C7.vault_low_fn(D, rig))
    proc('Vault High', C7.vault_high_fn(D, rig))
    # 19-20 climb up/down
    proc('Climb Up', C7.climb_up_fn(D, rig))
    proc('Climb Down', A8.climb_down_fn(D, rig))
    # 21 mantle
    proc('Mantle', C7.mantle_fn(D, rig))
    # 22 drop down (ends on the Land start pose)
    proc('Drop Down', A8.drop_down_fn(D, rig))
    # 23 roll landing (authored, auto ground clearance)
    print('building Roll Landing ...')
    rt, rq, rh = build_roll(rig, D, skin)
    out.append(make_clip(bd, rig, 'Roll Landing', rt, rq, rh))
    # 24 get up (from Roll Landing end pose to STAND)
    proc('Get Up', A8.getup_fn(D, rig))
    # 25-26 loops
    proc('Ladder Climbing', C7.ladder_loop_fn(D, rig), loop=True)
    proc('Obstacle Traversal', C7.obstacle_loop_fn(D, rig), loop=True)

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
