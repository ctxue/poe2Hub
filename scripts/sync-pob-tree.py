"""Install the pinned PoE2 tree atlas used by the matching PoB runtime."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import hashlib,json,urllib.request,time
ROOT=Path(__file__).resolve().parents[1]
SEASON = json.loads((ROOT / 'scripts/season.json').read_text(encoding='utf-8'))
COMMIT=SEASON['bridge']
VERSION=SEASON['tree']
def fetch(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'poeHub-assets'}),timeout=90) as response:return response.read()
        except Exception:
            if attempt==3:raise
            time.sleep(attempt+1)
def prepare():
    source=f'https://raw.githubusercontent.com/pobredux/pob-redux/{COMMIT}/trees/poe2/art.json'
    content=fetch(source);art=json.loads(content)
    assert art['version']==VERSION
    public=ROOT/'public/pob/tree/poe2'/VERSION
    native=ROOT/'src-tauri/resources/poe2/TreeData'/VERSION/'web'
    def install(entry):
        relative,info=entry
        target=(public/'web'/relative).resolve()
        if not target.is_relative_to((public/'web').resolve()):raise ValueError('Unsafe artwork path')
        cached=ROOT/'.pob-downloads/tree-objects'/(info['hash']+Path(relative).suffix)
        data=cached.read_bytes() if cached.exists() else fetch('https://art.pobredux.com/tree/'+cached.name)
        if hashlib.sha256(data).hexdigest()!=info['hash'] or len(data)!=info['size']:raise ValueError(f'Artwork hash mismatch: {relative}')
        cached.parent.mkdir(parents=True,exist_ok=True);cached.write_bytes(data)
        target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
        dest=native/relative;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(data)
    with ThreadPoolExecutor(max_workers=12) as pool:
        for index,_ in enumerate(pool.map(install,art['files'].items()),1):
            if index%50==0:print(f'{VERSION} tree artwork: {index}/{len(art["files"])}',flush=True)
    frames={}
    for category in ['assets','disabled']:
        for key,rect in art['manifest'][category].items():
            prefix=f'TreeData/{VERSION}/web/'
            if not rect['file'].startswith(prefix):raise ValueError('Unexpected tree atlas version')
            frames[(('inactive:' if category=='disabled' else '')+key)]={**rect,'atlas':f'/pob/tree/poe2/{VERSION}/web/'+rect['file'][len(prefix):]}
    public.mkdir(parents=True,exist_ok=True)
    (public/'data.json').write_text(json.dumps({'version':VERSION,'source':source,'sha256':hashlib.sha256(content).hexdigest(),'frames':frames}),encoding='utf-8')
    (native/'manifest.json').write_text(json.dumps(art['manifest']),encoding='utf-8')
    (native/'files.json').write_text(json.dumps({'files':art['files'],'offline':art['offline']}),encoding='utf-8')
    print(f'Installed PoE2 {VERSION} artwork: {len(frames)} frames',flush=True)
if __name__=='__main__':prepare()
