"""Pin Chinese dictionaries and official item artwork identities for both games."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import urllib.request
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
SEASON = json.loads((ROOT / 'scripts/season.json').read_text(encoding='utf-8'))
REPO = 'Hsiung-Shao/PobTools-zh'
COMMIT = SEASON['locale']

def fetch(url):
    request = urllib.request.Request(url, headers={'User-Agent': 'poeHub-build'})
    with urllib.request.urlopen(request, timeout=90) as response:
        return response.read()

def prepare(game):
    destination = ROOT / 'src-tauri/resources/locale' / game
    destination.mkdir(parents=True, exist_ok=True)
    receipts = {}
    for name in ['items', 'uniques', 'gems', 'stats', 'passives', 'LICENSE']:
        relative = 'LICENSE' if name == 'LICENSE' else f'pob-zh-engine/dist/Data/{game}/zh-rCN/{name}.json'
        content = fetch(f'https://raw.githubusercontent.com/{REPO}/{COMMIT}/{relative}')
        if name != 'LICENSE':
            assert isinstance(json.loads(content)['entries'], dict)
        (destination / (name if name == 'LICENSE' else name + '.json')).write_bytes(content)
        receipts[name] = hashlib.sha256(content).hexdigest()
    (destination / 'SOURCE.json').write_text(json.dumps({'repository': REPO, 'commit': COMMIT, 'sha256': receipts}, indent=2), encoding='utf-8')
    art = {}
    sources = {}
    for kind in ['base_items', 'uniques']:
        url = f'https://repoe-fork.github.io/{"poe2/" if game == "poe2" else ""}{kind}.json'
        content = fetch(url)
        sources[url] = hashlib.sha256(content).hexdigest()
        for item in json.loads(content).values():
            path = (item.get('visual_identity') or {}).get('dds_file')
            if path and path.startswith('Art/') and not item.get('is_alternate_art'):
                host,extension = ('https://cdn.poe2db.tw/image/', '.webp') if game == 'poe2' else ('https://web.poecdn.com/image/', '.png')
                art[item['name']] = host + quote(path.removesuffix('.dds') + extension)
    output = ROOT / 'public/pob'
    output.mkdir(exist_ok=True)
    (output / f'{game}-art.json').write_text(json.dumps(art, ensure_ascii=False), encoding='utf-8')
    (output / f'{game}-art-source.json').write_text(json.dumps(sources, indent=2), encoding='utf-8')
    print(f'Prepared {game}: {len(art)} item images', flush=True)

if __name__ == '__main__':
    with ThreadPoolExecutor(max_workers=2) as executor:
        list(executor.map(prepare, ['poe1', 'poe2']))
