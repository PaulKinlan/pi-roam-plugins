"""Geometry-only print lab helper: INPUT OUTPUT.stl inspect|prepare|repair."""
import io
import json
import os
from pathlib import Path
import re
import resource
import stat
import sys
import xml.etree.ElementTree as ET
import zipfile

if __name__ == '__main__':
    # Bound the whole child, including parsers and native geometry routines.
    for key, cap in [(resource.RLIMIT_AS, 2 << 30), (resource.RLIMIT_CPU, 30)]:
        soft, hard = resource.getrlimit(key)
        resource.setrlimit(key, (min(soft, cap) if soft >= 0 else cap, hard))
    os.environ['OPENBLAS_NUM_THREADS'] = os.environ['OMP_NUM_THREADS'] = '1'

import numpy as np
from scipy.sparse import coo_matrix, csgraph
import trimesh

MAX_BYTES = 32 << 20
MAX_FACES = 400_000


def require(ok, message):
    if not ok:
        raise ValueError(message)


def geometry(vertices, faces):
    v = np.asarray(vertices, dtype=float)
    f = np.asarray(faces, dtype=np.int64)
    require(0 < len(f) <= MAX_FACES and len(v) and f.shape == (len(f), 3)
            and v.shape == (len(v), 3), 'Empty, oversized or invalid geometry')
    require(f.min() >= 0 and f.max() < len(v), 'Invalid vertex reference')
    require(np.all(np.abs(v) <= 1e6), 'Invalid or excessive coordinates')
    return v, f


def read_stl(data):
    if len(data) >= 84 and 84 + 50 * int.from_bytes(data[80:84], 'little') == len(data):
        records = np.frombuffer(data, dtype=[('normal', '<3f'), ('v', '<9f'), ('attr', '<u2')], offset=84)
        vertices = records['v'].reshape(-1, 3)
    else:
        vertices = []
        for line in io.BytesIO(data):
            words = line.lower().split()
            if words and words[0] == b'vertex':
                require(len(words) == 4 and len(vertices) < MAX_FACES * 3, 'Invalid STL vertex count')
                vertices.append(list(map(float, words[1:])))
            elif words:
                require(words[0] in (b'solid', b'endsolid', b'facet', b'endfacet', b'outer', b'endloop'), 'Invalid ASCII STL')
    return geometry(vertices, np.arange(len(vertices)).reshape(-1, 3))


def read_obj(data):
    # Never interpret mtllib, textures, call or any other resource directives.
    vertices, faces = [], []
    for line in io.BytesIO(data):
        words = line.partition(b'#')[0].split()
        if not words:
            continue
        if words[0] == b'v':
            require(len(vertices) < MAX_FACES * 3, 'Too many OBJ vertices')
            vertices.append(list(map(float, words[1:4])))
        elif words[0] == b'f':
            require(4 <= len(words) <= 4097, 'Invalid or oversized OBJ polygon')
            ids = [int(w.partition(b'/')[0]) for w in words[1:]]
            ids = [i - 1 if i >= 0 else len(vertices) + i for i in ids]
            if len(ids) > 3:
                # Fan triangulation must not silently fill a concave outline.
                require(min(ids) >= 0 and max(ids) < len(vertices), 'Invalid polygon indices')
                points = np.array([vertices[i] for i in ids])
                edges = np.roll(points, -1, axis=0) - points
                turns = np.cross(edges, np.roll(edges, -1, axis=0))
                require(np.all(turns @ turns.sum(axis=0) >= 0), 'Triangulate concave OBJ faces first')
            for a, b in zip(ids[1:], ids[2:]):
                faces.append((ids[0], a, b))
            require(len(faces) <= MAX_FACES, 'Too many OBJ triangles')
    return geometry(vertices, faces)


def read_3mf(data):
    # Read only model XML from in-memory archive entries, never extract or
    # resolve relationships. Production components can reference internal parts.
    archive = zipfile.ZipFile(io.BytesIO(data))
    require(len(archive.infolist()) <= 4096, 'Too many archive members')
    parts = {}
    for entry in archive.infolist():
        name = entry.filename.lower()
        if name.endswith('.model'):
            require(name not in parts, 'Ambiguous model path')
            parts[name] = entry
    budget = 64 << 20
    documents = {}
    core = '{http://schemas.microsoft.com/3dmanufacturing/core/2015/02}'
    production = '{http://schemas.microsoft.com/3dmanufacturing/production/2015/06}'

    def document(name):
        nonlocal budget
        if name in documents:
            return documents[name]
        require(re.fullmatch(r'3d/(?:[\w -]+/)*[\w .-]+\.model', name) and name in parts,
                'Missing or unsupported 3MF part')
        entry = parts[name]
        budget -= entry.file_size
        require(budget >= 0 and entry.compress_type in (0, 8), 'Unsupported or oversized 3MF')
        raw = archive.read(entry)
        require(b'<!' not in raw and b'\0' not in raw, 'Unsafe XML or unsupported encoding')
        root = ET.fromstring(raw, parser=ET.XMLParser(encoding='utf-8'))
        require(root.tag == core + 'model', 'Invalid 3MF model')
        scale = {'micron': .001, 'millimeter': 1, 'centimeter': 10, 'inch': 25.4,
                 'foot': 304.8, 'meter': 1000}[root.get('unit', 'millimeter')]
        objects = {}
        for obj in root.findall(core + 'resources/' + core + 'object'):
            key = obj.attrib['id']
            require(key not in objects, 'Duplicate object ID')
            objects[key] = obj
        documents[name] = root, objects, scale
        return documents[name]

    vertices, faces = [], []
    count = offset = visits = 0

    def visit(item, name, parent, depth):
        nonlocal count, offset, visits
        visits += 1
        require(depth < 32 and visits <= 4096, 'Excessive or circular 3MF instances')
        path = item.get(production + 'path')
        if path is not None:
            require(path.startswith('/3D/') or path.startswith('/3d/'), 'Unsupported component path')
            name = path[1:].lower()
        _, objects, scale = document(name)
        obj = objects[item.attrib['objectid']]
        transform = np.eye(4)
        if 'transform' in item.attrib:
            transform[:3] = np.array(item.get('transform').split(), float).reshape(4, 3).T
            transform[:3, 3] *= scale
        transform = parent @ transform
        mesh = obj.find(core + 'mesh')
        if mesh is None:
            children = obj.findall(core + 'components/' + core + 'component')
            require(children, 'Unsupported 3MF object')
            for child in children:
                visit(child, name, transform, depth + 1)
            return
        vv, ff = mesh.find(core + 'vertices'), mesh.find(core + 'triangles')
        count += len(ff)
        require(count <= MAX_FACES and offset + len(vv) <= 3 * MAX_FACES, 'Too many instanced triangles or vertices')
        v, f = geometry([[p.attrib[k] for k in 'xyz'] for p in vv],
                        [[t.attrib[k] for k in ('v1', 'v2', 'v3')] for t in ff])
        vertices.append((v * scale) @ transform[:3, :3].T + transform[:3, 3])
        faces.append(f + offset)
        offset += len(v)

    main = '3d/3dmodel.model'
    root, _, _ = document(main)
    for item in root.findall(core + 'build/' + core + 'item'):
        visit(item, main, np.eye(4), 0)
    require(faces, 'Empty 3MF build')
    return geometry(np.vstack(vertices), np.vstack(faces))


def load(path):
    reader = {'.stl': read_stl, '.obj': read_obj, '.3mf': read_3mf}.get(path.suffix.lower())
    require(reader, 'Expected STL, OBJ or 3MF')
    with open(path, 'rb', opener=lambda p, flags: os.open(p, flags | os.O_NOFOLLOW | os.O_NONBLOCK)) as source:
        info = os.fstat(source.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_size <= MAX_BYTES, 'Expected regular file up to 32 MiB')
        v, f = reader(source.read(MAX_BYTES + 1))
    # Compare exact positions at binary STL precision. No tolerance welding,
    # automatic processing, hole filling, centering or scaling to fit a bed.
    points, inverse = np.unique(v[f.ravel()].astype(np.float32), axis=0, return_inverse=True)
    return trimesh.Trimesh(points, inverse.reshape(-1, 3), process=False)


def orient(mesh, changes):
    if not mesh.is_winding_consistent:
        # Two graph nodes per triangle (original/reversed). Equal edge
        # directions require opposite orientation states across the edge.
        pairs = trimesh.grouping.group_rows(mesh.edges_sorted, require_count=2)
        a, b = (pairs // 3).T
        same = mesh.edges[pairs[:, 0], 0] == mesh.edges[pairs[:, 1], 0]
        n = len(mesh.faces)
        graph = coo_matrix((np.ones(2 * len(a)), (np.r_[a, a+n], np.r_[b+n*same, b+n*~same])), shape=(2*n, 2*n))
        _, labels = csgraph.connected_components(graph, directed=False)
        if np.all(labels[:n] != labels[n:]):
            flip = labels[:n] > labels[n:]
            mesh.faces[flip] = mesh.faces[flip, ::-1]
            changes.append(f'Reoriented {flip.sum()} inconsistent triangles')
    if mesh.is_watertight and mesh.is_winding_consistent and mesh.body_count == 1 and mesh.volume < 0:
        mesh.invert()
        changes.append('Reversed inward-facing shell')


def sample(mesh, issues):
    """Area-weighted inward rays, short-range AABB cull then Möller–Trumbore."""
    tri = np.asarray(mesh.triangles)
    lo, hi = tri.min(axis=1), tri.max(axis=1)
    size = min(128, max(24, 10_000_000 // len(tri)))
    points, ids = trimesh.sample.sample_surface(mesh, size, seed=17)
    hits = []
    for p, i in zip(points, ids):
        d = -mesh.face_normals[i]
        end = p + .8 * d
        mask = np.all((lo <= np.maximum(p, end)) & (hi >= np.minimum(p, end)), axis=1)
        mask[i] = False
        a, b, c = tri[mask].transpose(1, 0, 2)
        e, g = b - a, c - a
        h, q = np.cross(d, g), np.cross(p - a, e)
        dot = lambda x, y: (x * y).sum(axis=1)
        det = dot(e, h)
        with np.errstate(divide='ignore', invalid='ignore'):
            u, v, t = dot(p - a, h) / det, dot(d, q) / det, dot(g, q) / det
        valid = (det < -1e-12) & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-6) & (t < .8)
        if valid.any():
            hits.append(t[valid].min())
    if hits:
        issues.append(f'Possible thin walls (shortest sampled exit {min(hits):.3f} mm)')
    return (f'{len(hits)}/{size} inward rays exited within 0.8 mm. Assumes mm; samples can miss features '
            'or flag bevels and overlapping shells. Not a minimum thickness guarantee.')


def run(source, output, mode):
    require(mode in ('inspect', 'prepare', 'repair'), 'Expected inspect, prepare or repair')
    mesh = load(source)
    issues, changes = [], []
    good = mesh.nondegenerate_faces()
    unique = mesh.unique_faces()
    for mask, kind in [(good, 'degenerate'), (unique, 'duplicate')]:
        if not mask.all():
            target = changes if mode == 'repair' else issues
            target.append(('Removed ' if mode == 'repair' else '') + f'{(~mask).sum()} {kind} triangles')
    if mode == 'repair':
        require((good & unique).any(), 'No usable triangles remain')
        mesh.update_faces(good & unique)
        mesh.remove_unreferenced_vertices()
        orient(mesh, changes)
    bodies = int(mesh.body_count)
    if bodies > 1:
        issues.append(f'{bodies} vertex-connected bodies; check shell orientation and intersections')
    if not mesh.is_watertight:
        issues.append('Not watertight: boundary or non-manifold edges')
    if not mesh.is_winding_consistent:
        issues.append('Inconsistent face normals (winding)')
    elif mesh.is_watertight:
        # A reversed inner shell can represent a cavity. Flag it but don't
        # automatically turn it into an outward-facing solid.
        if bodies == 1:
            if mesh.volume <= 0:
                issues.append('Inward normals or zero signed volume')
        else:
            _, labels = csgraph.connected_components(mesh.edges_sparse, directed=False)
            signed = np.einsum('ij,ij->i', mesh.triangles[:, 0], mesh.triangles_cross)
            volumes = np.bincount(labels[mesh.faces[:, 0]], weights=signed)
            suspect = int((volumes <= 0).sum())
            if suspect:
                issues.append(f'{suspect} inward or zero-volume bodies; verify intended cavities')
    thin = 'Skipped: requires closed, consistently oriented geometry without degenerate or duplicate faces.'
    if mesh.is_volume and (mode == 'repair' or (good.all() and unique.all())):
        thin = sample(mesh, issues)
    if mode != 'inspect':
        require(output.suffix.lower() == '.stl', 'Output must be a new STL')
        data = trimesh.exchange.stl.export_stl(mesh)
        with open(output, 'xb') as dest:
            dest.write(data)
    return dict(watertight=bool(mesh.is_watertight), triangles=len(mesh.faces), bodies=bodies,
                issues=issues, changes=changes, thin=thin)


if __name__ == '__main__':
    try:
        _, source, output, mode = sys.argv
        print(json.dumps(run(Path(source), Path(output), mode)))
    except Exception as exc:
        message = f'{type(exc).__name__}: {str(exc)[:180]}'
        print(json.dumps(dict(watertight=False, triangles=0, bodies=0, issues=[message], changes=[], thin='Not checked')))
        sys.exit(1)
