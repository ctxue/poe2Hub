"""Fetch pinned, MIT-licensed PoB runtimes and bridge without using Git."""
from pathlib import Path, PurePosixPath
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import re
import urllib.request
import zipfile
import time

ROOT = Path(__file__).resolve().parents[1]
SEASON = json.loads((ROOT / 'scripts/season.json').read_text(encoding='utf-8'))
CACHE = ROOT / '.pob-downloads'
PINS = {
    'bridge': ('pobredux/pob-redux', SEASON['bridge']),
    'poe1': ('PathOfBuildingCommunity/PathOfBuilding', '55021d35f0c4c60a34a5abc3408966fe219a4174'),
    'poe2': ('PathOfBuildingCommunity/PathOfBuilding-PoE2', SEASON['engine']),
}

def archive(entry):
    key, (repo, commit) = entry
    CACHE.mkdir(exist_ok=True)
    path = CACHE / f'{key}-{commit}.zip'
    if path.exists():
        print(f'Ready {key}: {path.stat().st_size / 1048576:.1f} MB', flush=True)
        return key, path
    request = urllib.request.Request(f'https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1', headers={'User-Agent': 'poeHub-build'})
    with urllib.request.urlopen(request, timeout=60) as response:
        tree = json.load(response)
    if tree.get('truncated'):
        raise ValueError('Incomplete upstream file listing')
    def needed(relative):
        if key == 'bridge':
            return relative.startswith(('crates/pob-engine/', 'patches/', 'trees/')) or relative == 'LICENSE'
        return (relative.startswith('src/') and relative.split('/')[1] not in ['TreeData', 'Export', 'Builds'] and not relative.endswith('.bin')
            or relative.startswith('runtime/lua/') and relative.endswith('.lua')
            or relative in ['LICENSE.md', 'manifest.xml', 'help.txt', 'changelog.txt'])
    files = [f for f in tree['tree'] if f['type'] == 'blob' and needed(f['path'])]
    previous = next(iter(sorted(CACHE.glob(f'{key}-*.zip'))), None)
    old = zipfile.ZipFile(previous) if previous else None
    old_entries = {n.split('/',1)[-1]: n for n in old.namelist()} if old else {}
    def fetch(file):
        relative = file['path']
        directory = CACHE / f'{key}-files' / commit
        local = directory / relative
        if local.exists():
            return relative, local
        if relative in old_entries:
            content = old.read(old_entries[relative])
            blob = b'blob ' + str(len(content)).encode() + b'\0' + content
            if hashlib.sha1(blob).hexdigest() == file['sha']:
                write(directory, relative, content)
                return relative, local
        request = urllib.request.Request(f'https://raw.githubusercontent.com/{repo}/{commit}/{relative}', headers={'User-Agent': 'poeHub-build'})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(request, timeout=120) as response:
                    content = response.read()
                blob = b'blob ' + str(len(content)).encode() + b'\0' + content
                if hashlib.sha1(blob).hexdigest() != file['sha']:
                    raise ValueError(f'Upstream blob mismatch: {relative}')
                write(directory, relative, content)
                return relative, local
            except Exception:
                if attempt == 3:
                    raise
                time.sleep(attempt + 1)
    print(f'Preparing {len(files)} pinned {key} files', flush=True)
    try:
        with ThreadPoolExecutor(max_workers=12) as executor, zipfile.ZipFile(path.with_suffix('.building'), 'w', zipfile.ZIP_DEFLATED) as output:
            for index, (relative, local) in enumerate(executor.map(fetch, files), 1):
                output.write(local, 'runtime/' + relative)
                if index % 100 == 0:
                    print(f'{key}: {index}/{len(files)}', flush=True)
        path.with_suffix('.building').replace(path)
    finally:
        if old:
            old.close()
    return key, path

def write(directory, relative, content):
    base = directory.resolve()
    target = (directory / relative).resolve()
    if not target.is_relative_to(base):
        raise ValueError(f'Archive path escapes destination: {relative!r} -> {target}')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)

def apply_patch(directory, patch):
    """Apply pinned upstream unified patches with exact context, without Git."""
    lines = patch.replace('\r\n', '\n').splitlines(keepends=True)
    i = 0
    while i < len(lines):
        if not lines[i].startswith('+++ b/src/'):
            i += 1
            continue
        relative = lines[i].strip().removeprefix('+++ b/src/')
        target = (directory / relative).resolve()
        if not target.is_relative_to(directory.resolve()):
            raise ValueError('Patch path escapes destination')
        original = target.read_text(encoding='utf-8').splitlines(keepends=True) if target.exists() and lines[i - 1].strip() != '--- /dev/null' else []
        result, cursor = [], 0
        i += 1
        while i < len(lines) and not lines[i].startswith('diff --git'):
            match = re.match(r'@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@', lines[i])
            if not match:
                i += 1
                continue
            i += 1
            removed, added = [], []
            while i < len(lines) and not lines[i].startswith(('@@ ', 'diff --git', '-- ')):
                line = lines[i]
                if line[:1] not in [' ', '+', '-']:
                    break
                if line[0] in [' ', '-']:
                    removed.append(line[1:])
                if line[0] in [' ', '+']:
                    added.append(line[1:])
                i += 1
                if i < len(lines) and lines[i].startswith('\\ No newline'):
                    if line[0] in [' ', '-']:
                        removed[-1] = removed[-1].rstrip('\n')
                    if line[0] in [' ', '+']:
                        added[-1] = added[-1].rstrip('\n')
                    i += 1
            matches = [pos for pos in range(cursor, len(original) - len(removed) + 1) if original[pos:pos + len(removed)] == removed]
            expected = max(0, int(match[1]) - 1)
            if expected in matches:
                matches = [expected]
            if len(matches) != 1:
                raise ValueError(f'Patch context must match exactly once: {relative}, hunk {match[0]}, found {len(matches)}')
            start = matches[0]
            result.extend(original[cursor:start])
            result.extend(added)
            cursor = start + len(removed)
        result.extend(original[cursor:])
        write(directory, relative, ''.join(result).encode())

def prepare():
    sources = {}
    with ThreadPoolExecutor(max_workers=3) as executor:
        archives = dict(executor.map(archive, PINS.items()))
    with zipfile.ZipFile(archives['bridge']) as bridge:
        for entry in bridge.infolist():
            if entry.is_dir():
                continue
            relative = str(PurePosixPath(entry.filename).relative_to(PurePosixPath(entry.filename).parts[0]))
            if relative.startswith('crates/pob-engine/'):
                local = relative.removeprefix('crates/pob-engine/')
                if local.startswith(('src/', 'lua/')) or local == 'Cargo.toml':
                    write(ROOT / 'vendor/pob-engine', local, bridge.read(entry))
            if relative == 'LICENSE':
                write(ROOT / 'vendor/pob-engine', 'LICENSE', bridge.read(entry))
            for game in ['poe1', 'poe2']:
                prefix = f'trees/{game}/'
                if relative.startswith(prefix) and relative.endswith(('.lua', '.json')):
                    write(ROOT / 'src-tauri/resources' / game, 'TreeData/' + relative.removeprefix(prefix), bridge.read(entry))
                if game == 'poe1' and relative.startswith(prefix) and relative.endswith(('.webp', 'sprites.lua', '.png')):
                    write(ROOT / 'public/pob/tree/poe1', relative.removeprefix(prefix), bridge.read(entry))
        # Preserve source patch files for auditing; pinned upstreams are validated at boot.
    cargo = ROOT / 'vendor/pob-engine/Cargo.toml'
    text = cargo.read_text(encoding='utf-8')
    for key, value in [('version', '"0.9.30"'), ('edition', '"2021"'), ('license', '"MIT"')]:
        text = re.sub(rf'{key}\.workspace\s*=\s*true', f'{key} = {value}', text)
    for key, value in [('serde', '{ version = "1", features = ["derive"] }'), ('serde_json', '"1"'), ('thiserror', '"2"'), ('log', '"0.4"')]:
        text = text.replace(f'{key}.workspace = true', f'{key} = {value}')
    text = text.replace('clap = { workspace = true, optional = true }', 'clap = { version = "4", features = ["derive", "env"], optional = true }')
    text = text.replace('env_logger = { workspace = true, optional = true }', 'env_logger = { version = "0.11", optional = true }')
    text = text.replace('mimalloc = { workspace = true, optional = true }', 'mimalloc = { version = "0.1", optional = true }')
    text = text.replace('default = ["cli"]', 'default = []').replace('[lints]\nworkspace = true', '')
    cargo.write_text(text, encoding='utf-8')
    bridge_file = ROOT / 'vendor/pob-engine/lua/bridge.lua'
    bridge_text = bridge_file.read_text(encoding='utf-8')
    assert bridge_text.rstrip().endswith('return M')
    extension = (ROOT / 'scripts/pob-extension.lua').read_text(encoding='utf-8')
    bridge_file.write_text(bridge_text.rstrip()[:-len('return M')] + extension + '\nreturn M\n', encoding='utf-8')
    for game in ['poe1', 'poe2']:
        destination = ROOT / 'src-tauri/resources' / game
        with zipfile.ZipFile(archives[game]) as package:
            for entry in package.infolist():
                if entry.is_dir():
                    continue
                relative = str(PurePosixPath(entry.filename).relative_to(PurePosixPath(entry.filename).parts[0]))
                if relative.startswith('src/'):
                    local = relative.removeprefix('src/')
                    if local.split('/')[0] not in ['TreeData', 'Export', 'Builds'] and not local.endswith('.bin') and Path(local).name not in ['HeadlessWrapper.lua', 'Settings.xml', 'LaunchInstall.lua', '_SimpleGraphic.def.lua']:
                        content = package.read(entry)
                        if local.endswith('.lua') and content.startswith(b'#@ SimpleGraphic'):
                            content = b'-- SimpleGraphic host directive omitted by poeHub\n' + content.split(b'\n', 1)[1]
                        write(destination, local, content)
                elif relative.startswith('runtime/lua/') and relative.endswith('.lua'):
                    write(destination, relative.removeprefix('runtime/'), package.read(entry))
                elif relative in ['LICENSE.md', 'changelog.txt', 'help.txt', 'manifest.xml']:
                    write(destination, relative, package.read(entry))
        versions = sorted(p.name for p in (destination / 'TreeData').iterdir() if p.is_dir() and re.fullmatch(r'\d+_\d+', p.name))
        write(destination, 'TreeData/versions.lua', ('return { ' + ', '.join(json.dumps(v) for v in versions) + ' }\n').encode())
        print(f'Prepared {game}: tree versions {versions}', flush=True)
        with zipfile.ZipFile(archives['bridge']) as bridge:
            for entry in sorted(bridge.namelist()):
                if f'/patches/{game}/' in entry and entry.endswith('.patch'):
                    apply_patch(destination, bridge.read(entry).decode())
        if game == 'poe2':
            skills = destination / 'Classes/SkillsTab.lua'
            skill_text = skills.read_text(encoding='utf-8')
            old_count = 'countGroup = not provided'
            if skill_text.count(old_count) != 1:
                raise ValueError('PoE2 granted-skill slot counting adapter needs review')
            skills.write_text(skill_text.replace(old_count, old_count + ' and not socketGroup.source and not socketGroup.sourceItem and not socketGroup.sourceNode'), encoding='utf-8')
            importer = destination / 'Classes/ImportTab.lua'
            content = importer.read_text(encoding='utf-8')
            begin = content.index('function ImportTabClass:ImportPassiveTreeAndJewels(')
            end = content.index('\nfunction ', begin + 1)
            method = content[begin:end]
            if method.count('latestTreeVersion') != 2:
                raise ValueError('PoE2 import version adapter needs review')
            importer.write_text(content[:begin] + method.replace('latestTreeVersion', '(charData.treeVersion or latestTreeVersion)') + content[end:], encoding='utf-8')
        manifest = destination / 'manifest.xml'
        version = re.search(r'number="([^"]+)"', manifest.read_text())[1]
        manifest.write_text(f'<PoBVersion><Version number="{version}" branch="release" platform="win32" /></PoBVersion>')
    for key, path in archives.items():
        sources[key] = {'repository': PINS[key][0], 'commit': PINS[key][1], 'archiveSha256': hashlib.file_digest(path.open('rb'), 'sha256').hexdigest()}
    write(ROOT / 'vendor/pob-engine', 'SOURCES.json', json.dumps(sources, indent=2).encode())

if __name__ == '__main__':
    prepare()
