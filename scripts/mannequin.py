#!/usr/bin/env python3
# The exercise mannequin (public/models/mannequin.glb) from Quaternius's Universal Animation Library
# (CC0, https://opengameart.org/content/universal-animation-library, "Standard" pack, the Godot
# .glb): its rigged mesh and skeleton only. The animations, the texture coordinates and the
# materials are left out, the bones renamed (DEF-thigh.L: thigh_L); the app colours the body
# itself and poses the bones from the drawn moves.
#
#   python3 -I scripts/mannequin.py AnimationLibrary_Godot_Standard.glb public/models/mannequin.glb

import json
import struct
import sys

KEEP = ('POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0')


def read(path):
    data = open(path, 'rb').read()
    magic, _, _ = struct.unpack('<III', data[:12])
    assert magic == 0x46546C67, 'not a .glb'
    offset, gltf, binary = 12, None, b''
    while offset < len(data):
        size, kind = struct.unpack('<II', data[offset:offset + 8])
        chunk = data[offset + 8:offset + 8 + size]
        if kind == 0x4E4F534A:
            gltf = json.loads(chunk)
        elif kind == 0x004E4942:
            binary = chunk
        offset += 8 + size
    return gltf, binary


def main(source, target):
    gltf, binary = read(source)
    gltf.pop('animations', None)
    for key in ('images', 'textures', 'samplers'):
        gltf.pop(key, None)
    gltf['materials'] = [{'name': 'Mannequin'}]
    # Bone names without the dots three.js strips from node names: DEF-thigh.L -> thigh_L
    for node in gltf['nodes']:
        if 'name' in node:
            node['name'] = node['name'].removeprefix('DEF-').replace('.', '_')
    for mesh in gltf['meshes']:
        for primitive in mesh['primitives']:
            primitive['attributes'] = {k: v for k, v in primitive['attributes'].items() if k in KEEP}
            primitive['material'] = 0

    # The accessors still used, in order, and their bytes copied into a new buffer
    used = []
    for mesh in gltf['meshes']:
        for primitive in mesh['primitives']:
            used += list(primitive['attributes'].values())
            if 'indices' in primitive:
                used.append(primitive['indices'])
    for skin in gltf.get('skins', []):
        if 'inverseBindMatrices' in skin:
            used.append(skin['inverseBindMatrices'])
    used = sorted(set(used))
    remap = {old: new for new, old in enumerate(used)}
    accessors, views, out = [], [], bytearray()
    for old in used:
        accessor = dict(gltf['accessors'][old])
        view = gltf['bufferViews'][accessor['bufferView']]
        start = view.get('byteOffset', 0)
        chunk = binary[start:start + view['byteLength']]
        while len(out) % 4:
            out.append(0)
        new_view = {'buffer': 0, 'byteOffset': len(out), 'byteLength': len(chunk)}
        for key in ('byteStride', 'target'):
            if key in view:
                new_view[key] = view[key]
        out += chunk
        accessor['bufferView'] = len(views)
        views.append(new_view)
        accessors.append(accessor)
    for mesh in gltf['meshes']:
        for primitive in mesh['primitives']:
            primitive['attributes'] = {k: remap[v] for k, v in primitive['attributes'].items()}
            if 'indices' in primitive:
                primitive['indices'] = remap[primitive['indices']]
    for skin in gltf.get('skins', []):
        if 'inverseBindMatrices' in skin:
            skin['inverseBindMatrices'] = remap[skin['inverseBindMatrices']]
    gltf['accessors'] = accessors
    gltf['bufferViews'] = views
    while len(out) % 4:
        out.append(0)
    gltf['buffers'] = [{'byteLength': len(out)}]
    gltf['asset'] = {
        'version': '2.0',
        'generator': 'scripts/mannequin.py',
        'copyright': 'Quaternius, CC0 1.0 (Universal Animation Library)',
    }

    text = json.dumps(gltf, separators=(',', ':')).encode()
    while len(text) % 4:
        text += b' '
    total = 12 + 8 + len(text) + 8 + len(out)
    with open(target, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
        f.write(struct.pack('<II', len(out), 0x004E4942) + bytes(out))
    print(f'{target}: {total} bytes')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
