"""Build a portable variant from a verified release ZIP and an independently tested engine."""
import hashlib
import json
from pathlib import Path
import sys
import zipfile
import xml.etree.ElementTree as ET


def build(source: Path, engine: Path):
    version = ET.parse(engine / 'manifest.xml').find('Version').attrib['number']
    if not version.replace('.', '').isdigit():
        raise ValueError('Unexpected engine version')
    target = source.with_name(source.stem + '-pob-' + version + '.zip')
    files = json.loads((engine / 'checksums.json').read_bytes())
    if not {'Launch.lua', 'Modules/Calcs.lua', 'manifest.xml', 'TreeData/versions.lua'} <= files.keys():
        raise ValueError('Incomplete engine')
    prefix = 'pob/poe2/'
    with zipfile.ZipFile(source) as old, zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as new:
        for name in old.namelist():
            local = name.removeprefix(prefix)
            if name.startswith(prefix) and (local in files or local.endswith('.lua') or local == 'checksums.json'):
                continue
            new.writestr(name, old.read(name))
        for name, digest in files.items():
            path = (engine / name).resolve()
            if not path.is_relative_to(engine.resolve()) or path.relative_to(engine.resolve()).as_posix() != name:
                raise ValueError(name)
            data = path.read_bytes()
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(name)
            new.writestr(prefix + name, data)
        new.write(engine / 'checksums.json', prefix + 'checksums.json')
    with zipfile.ZipFile(target) as result:
        if result.testzip() or len(result.namelist()) != len(set(result.namelist())):
            raise ValueError('Invalid ZIP')
    with target.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    target.with_suffix('.zip.sha256').write_text(f'{digest}  {target.name}\n', encoding='ascii')
    print(target, digest)


if __name__ == '__main__':
    build(Path(sys.argv[1]), Path(sys.argv[2]))
