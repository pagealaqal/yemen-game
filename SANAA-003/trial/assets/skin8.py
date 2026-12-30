"""Skinning evaluation helper shared by build8 (Roll Landing lift) and verify8."""
import numpy as np
import rig26 as R


class Skinner:
    def __init__(self, j, b, rig):
        self.rig = rig
        self.prims = []
        for prim in j['meshes'][0]['primitives']:
            P = R.acc_arr(j, b, prim['attributes']['POSITION']).astype(float)
            J4 = R.acc_arr(j, b, prim['attributes']['JOINTS_0']).astype(int)
            W = R.acc_arr(j, b, prim['attributes']['WEIGHTS_0']).astype(float)
            Ph = np.concatenate([P, np.ones((len(P), 1))], 1)
            self.prims.append((P, J4, W, Ph))
        sk = j['skins'][0]
        self.joints = sk['joints']
        ibm = R.acc_arr(j, b, sk['inverseBindMatrices']).reshape(-1, 4, 4).astype(float)
        self.IBM = np.array([m.T for m in ibm])
        self.ground = rig.ground
        # foot vertex sets (for the verify table)
        self.foot_sel = {}
        WJ = self.prims[0][1]; WW = self.prims[0][2]
        for s in ('L', 'R'):
            kk = self.joints.index(rig.idx['foot.' + s])
            self.foot_sel[s] = np.where((WJ[:, 0] == kk) & (WW[:, 0] > 0.5))[0]

    def _skin(self, quats, hips):
        W = self.rig.fk(quats, hips)
        mats = np.array([W[ji] @ self.IBM[k] for k, ji in enumerate(self.joints)])
        outs = []
        for (P, J4, Wt, Ph) in self.prims:
            out = np.zeros((len(P), 3))
            for c in range(4):
                M = mats[J4[:, c]]
                tp = np.einsum('nij,nj->ni', M, Ph)[:, :3]
                out += Wt[:, c, None] * tp
            outs.append(out)
        return outs

    def min_y(self, quats, hips):
        outs = self._skin(quats, hips)
        return min(float(o[:, 1].min()) for o in outs)

    def feet_and_min(self, quats, hips):
        outs = self._skin(quats, hips)
        mn = min(float(o[:, 1].min()) for o in outs)
        f0 = outs[0]
        fL = float(f0[self.foot_sel['L'], 1].min())
        fR = float(f0[self.foot_sel['R'], 1].min())
        return mn, fL, fR
