"""Slice one normalized STL locally with Bambu Studio. No printer connection."""

import argparse
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile


PROFILES = Path.home() / '.config/BambuStudio/system/BBL'
MACHINE = 'Bambu Lab H2C 0.4 nozzle'
BED = 'Textured PEI Plate'
# Native H2C process, walls, infill density and pattern.
PRESETS = {
    'fast': ('0.24mm Standard', 2, '12%', 'grid'),
    'strong': ('0.20mm Standard', 5, '35%', 'gyroid'),
    'economy': ('0.20mm Standard', 2, '7%', 'adaptivecubic'),
    'fine': ('0.12mm High Quality', 3, '15%', 'gyroid'),
}


def profile(kind, name):
    """The CLI needs flat presets, including the H2C's separate G-code templates."""
    data = json.loads((PROFILES / kind / f'{name}.json').read_text())
    parent = data.pop('inherits', None)
    merged = profile(kind, parent) if parent else {}
    for template in data.pop('include', []):
        merged.update(profile(kind, template))
    merged.update(data)
    return merged


def write_presets(work, material, goal):
    base, walls, density, pattern = PRESETS[goal]
    machine = profile('machine', MACHINE)
    filament = profile('filament', f'Generic {material} @BBL H2C 0.4 nozzle')
    process = profile('process', f'{base} @BBL H2C')
    process.update(wall_loops=str(walls), sparse_infill_density=density,
                   sparse_infill_pattern=pattern, enable_support='1',
                   support_type='tree(auto)', curr_bed_type=BED)
    for preset in (machine, process, filament):
        (work / (preset['type'] + '.json')).write_text(json.dumps(preset))
    return process


def support_grams(gcode, config, plate):
    """Studio only reports combined mass. Count relative extrusion on support paths."""
    if config.get('use_relative_e_distances') != '1':
        return None
    length = 0.0
    support = False
    extrusion = re.compile(rb' E([0-9.]+)(?:\s|$)')
    for line in gcode:
        if line.startswith(b'; FEATURE: '):
            support = line.startswith(b'; FEATURE: Support')
        elif support and line.startswith((b'G1 ', b'G2 ', b'G3 ')):
            # Exclude retractions and stationary re-primes.
            move = line.partition(b';')[0]
            if b' X' in move or b' Y' in move:
                match = extrusion.search(move)
                if match:
                    length += float(match[1])
    if not length and 'Support' in plate.get('feature_type_times', {}):
        return None
    radius = float(config['filament_diameter'][0]) / 2
    density = float(config['filament_density'][0])
    return round(length * math.pi * radius**2 * density / 1000, 3)


def slice_model(source, output, material, goal):
    if source.suffix.lower() != '.stl' or not source.is_file():
        raise ValueError('Expected a normalized local STL file')
    output.mkdir(parents=True, exist_ok=True)
    artifact = f'h2c-{material.lower()}-{goal}.gcode.3mf'
    # Studio writes result.json, raw G-code and other files into its working
    # directory. Keep those private and publish only the validated archive.
    with tempfile.TemporaryDirectory(dir=output.resolve()) as directory:
        work = Path(directory)
        shutil.copyfile(source, work / 'model.stl')
        process = write_presets(work, material, goal)
        (work / 'data').mkdir()
        env = dict(os.environ, HOME=directory, XDG_CONFIG_HOME=directory,
                   XDG_CACHE_HOME=directory, TMPDIR=directory)
        run = subprocess.run([
            '/usr/bin/bambu-studio', '--datadir', str(work / 'data'),
            '--load-settings', 'machine.json;process.json',
            '--load-filaments', 'filament.json', '--arrange', '1', '--slice', '0',
            '--skip-useless-pick', '--export-3mf', artifact,
            '--outputdir', directory, 'model.stl',
        ], cwd=work, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            timeout=300, text=True, errors='replace')
        report = work / 'result.json'
        result = json.loads(report.read_text()) if report.exists() else {}
        if run.returncode or result.get('return_code') != 0:
            detail = result.get('error_string') or run.stdout.strip()[-800:]
            raise ValueError(f'Bambu Studio failed ({run.returncode}): {detail}')
        plate, = result['sliced_plates']
        filament, = plate['filaments']
        seconds = round(plate['total_predication'])  # Studio's spelling; includes startup
        grams = float(filament['total_used_g'])
        if seconds <= 0 or not math.isfinite(grams) or grams <= 0:
            raise ValueError('Studio did not report a printable toolpath')
        with zipfile.ZipFile(work / artifact) as archive:
            cfg = json.loads(archive.read('Metadata/project_settings.config'))
            expected = {key: process[key] for key in (
                'layer_height', 'wall_loops', 'sparse_infill_density',
                'sparse_infill_pattern', 'enable_support', 'support_type', 'curr_bed_type')}
            expected.update(printer_settings_id=MACHINE, filament_type=[material])
            for key, value in expected.items():
                if cfg.get(key) != value:
                    raise ValueError(f'Studio did not apply {key}: expected {value}, got {cfg.get(key)}')
            with archive.open('Metadata/plate_1.gcode') as gcode:
                support = support_grams(gcode, cfg, plate)
        warning = (plate.get('warning_message') or '').strip()
        pattern = cfg['sparse_infill_pattern'].replace('adaptivecubic', 'adaptive cubic')
        settings = (f"{cfg['layer_height']} mm, {cfg['wall_loops']} walls, "
                    f"{cfg['sparse_infill_density']} {pattern}, "
                    f"auto tree supports, {BED}")
        (work / artifact).replace(output / artifact)
        return dict(seconds=seconds, grams=round(grams, 3), supportGrams=support,
                    artifact=artifact, profile=f"{MACHINE} · Generic {material} · {process['name']}",
                    settings=settings, warnings=[warning] if warning else [])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, metavar='INPUT.stl')
    parser.add_argument('output', type=Path, metavar='OUTPUT_DIR')
    parser.add_argument('material', choices=['PLA', 'PETG', 'ABS'])
    parser.add_argument('goal', choices=PRESETS)
    args = parser.parse_args()
    try:
        print(json.dumps(slice_model(args.source, args.output, args.material, args.goal)))
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, subprocess.TimeoutExpired) as error:
        parser.exit(1, f'Slice failed: {error}\n')


if __name__ == '__main__':
    main()
