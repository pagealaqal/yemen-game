"""Build v6 = v5 with only the four core clips (idle, walk, run, jump).
Drops the 12 added clips and their accessors/bufferViews; everything else
(geometry, skin, materials, images, nodes, core clips) is kept byte-identical."""
import json, struct, sys

SRC = sys.argv[1] if len(sys.argv) > 1 else 'sanaa-003-player-rigged-v5.glb'
DST = sys.argv[2] if len(sys.argv) > 2 else 'sanaa-003-player-rigged-v6.glb'
KEEP = ('idle', 'walk', 'run', 'jump')

d = open(SRC, 'rb').read()
clen, ct = struct.unpack('<I4s', d[12:20]); j = json.loads(d[20:20+clen])
blen, bt = struct.unpack('<I4s', d[20+clen:28+clen]); b = d[28+clen:28+clen+blen]

kept_anims = [a for a in j['animations'] if a['name'] in KEEP]
names = [a['name'] for a in kept_anims]
assert sorted(names) == sorted(KEEP), names

# accessors kept: mesh primitives, skin inverse bind, kept animation samplers
acc_keep = set()
for m in j['meshes']:
    for p in m['primitives']:
        for ai in p['attributes'].values(): acc_keep.add(ai)
        if 'indices' in p: acc_keep.add(p['indices'])
for s in j['skins']:
    if 'inverseBindMatrices' in s: acc_keep.add(s['inverseBindMatrices'])
for a in kept_anims:
    for s in a['samplers']:
        acc_keep.add(s['input']); acc_keep.add(s['output'])

bv_keep = set()
for ai in acc_keep:
    bv = j['accessors'][ai].get('bufferView')
    if bv is not None: bv_keep.add(bv)
for im in j['images']:
    if 'bufferView' in im: bv_keep.add(im['bufferView'])

bv_old = sorted(bv_keep)
bv_map = {old: new for new, old in enumerate(bv_old)}
acc_old = sorted(acc_keep)
acc_map = {old: new for new, old in enumerate(acc_old)}

# rebuild buffer
new_bin = bytearray()
new_bvs = []
for old in bv_old:
    bv = j['bufferViews'][old]
    off = bv.get('byteOffset', 0); ln = bv['byteLength']
    while len(new_bin) % 4: new_bin.append(0)
    nb = dict(bv); nb['byteOffset'] = len(new_bin)
    new_bin += b[off:off+ln]
    new_bvs.append(nb)
while len(new_bin) % 4: new_bin.append(0)

def remap_accessors_and_animations():
    out_accessors = []
    for old in acc_old:
        a = json.loads(json.dumps(j['accessors'][old]))
        if 'bufferView' in a: a['bufferView'] = bv_map[a['bufferView']]
        out_accessors.append(a)
    out_anims = []
    for a in kept_anims:
        na = json.loads(json.dumps(a))
        for s in na['samplers']:
            s['input'] = acc_map[s['input']]; s['output'] = acc_map[s['output']]
        out_anims.append(na)
    return out_accessors, out_anims

new_acc, new_anims = remap_accessors_and_animations()

import copy
nj = copy.deepcopy(j)
nj['accessors'] = new_acc
nj['animations'] = new_anims
nj['bufferViews'] = new_bvs
nj['buffers'] = [{'byteLength': len(new_bin)}]
for m in nj['meshes']:
    for p in m['primitives']:
        p['attributes'] = {k: acc_map[v] for k, v in p['attributes'].items()}
        if 'indices' in p: p['indices'] = acc_map[p['indices']]
for s in nj['skins']:
    if 'inverseBindMatrices' in s: s['inverseBindMatrices'] = acc_map[s['inverseBindMatrices']]
for im in nj['images']:
    if 'bufferView' in im: im['bufferView'] = bv_map[im['bufferView']]

js = json.dumps(nj, separators=(',', ':')).encode('utf-8')
while len(js) % 4: js += b' '
total = 12 + 8 + len(js) + 8 + len(new_bin)
out = struct.pack('<4sII', b'glTF', 2, total) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(new_bin), b'BIN\x00') + bytes(new_bin)
open(DST, 'wb').write(out)
print('wrote', DST, len(out), 'bytes; animations:', [a['name'] for a in new_anims], 'accessors', len(new_acc), 'bufferViews', len(new_bvs))
