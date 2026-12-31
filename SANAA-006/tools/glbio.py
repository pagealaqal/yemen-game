"""Minimal glTF 2.0 binary (.glb) writer used by SANAA-006 character builder.

Pure standard-library + numpy.  Writes one skinned mesh (single primitive,
vertex colours, single PBR material) plus an armature (24 bones) and a set
of animation clips.
"""
import json
import struct

import numpy as np

FLOAT = 5126
UINT = 5125
USHORT = 5123
UBYTE = 5121


class GlbBuilder:
    def __init__(self):
        self.blob = bytearray()
        self.buffer_views = []
        self.accessors = []

    def _view(self, data: bytes, target=None):
        while len(self.blob) % 4:
            self.blob.append(0)
        off = len(self.blob)
        self.blob += data
        bv = {"buffer": 0, "byteOffset": off, "byteLength": len(data)}
        if target is not None:
            bv["target"] = target
        self.buffer_views.append(bv)
        return len(self.buffer_views) - 1

    def accessor(self, arr, comp_type, atype, target=None, minmax=False,
                 normalized=False):
        arr = np.ascontiguousarray(arr)
        bv = self._view(arr.tobytes(), target)
        acc = {
            "bufferView": bv,
            "componentType": comp_type,
            "count": int(arr.shape[0]),
            "type": atype,
        }
        if normalized:
            acc["normalized"] = True
        if minmax:
            a = arr.astype(np.float64)
            if a.ndim == 1:
                acc["min"] = [float(a.min())]
                acc["max"] = [float(a.max())]
            else:
                acc["min"] = [float(x) for x in a.min(axis=0)]
                acc["max"] = [float(x) for x in a.max(axis=0)]
        self.accessors.append(acc)
        return len(self.accessors) - 1

    def write(self, path, gltf):
        while len(self.blob) % 4:
            self.blob.append(0)
        gltf["buffers"] = [{"byteLength": len(self.blob)}]
        gltf["bufferViews"] = self.buffer_views
        gltf["accessors"] = self.accessors
        js = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
        while len(js) % 4:
            js += b" "
        total = 12 + 8 + len(js) + 8 + len(self.blob)
        with open(path, "wb") as f:
            f.write(struct.pack("<4sII", b"glTF", 2, total))
            f.write(struct.pack("<I4s", len(js), b"JSON"))
            f.write(js)
            f.write(struct.pack("<I4s", len(self.blob), b"BIN\x00"))
            f.write(bytes(self.blob))
        return total
