import { pobAction } from './pobEngine';

interface Frame {
  atlas: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface TreeArt {
  frames: Map<string, Frame>;
  images: Map<string, HTMLImageElement>;
}
export const artKey = (key: string) =>
  key
    .replace(/^(normalActive|notableActive|keystoneActive|masteryEffectActive):/, '')
    .replace(/\.dds$/i, '.png')
    .toLowerCase();
export function nodeArtKeys(type: string, allocated: boolean, icon: string, highlighted = false) {
  const category =
    type === 'Mastery'
      ? allocated
        ? 'masteryActiveSelected'
        : highlighted
          ? 'masteryConnected'
          : 'masteryInactive'
      : `${type.toLowerCase()}${allocated ? 'Active' : 'Inactive'}`;
  return [
    `${category.toLowerCase()}:${artKey(icon)}`,
    ...(!allocated ? [`inactive:${artKey(icon)}`] : []),
    artKey(icon),
  ];
}
const loads = new Map<string, Promise<TreeArt>>();
export function loadPobTreeArt(
  game: string,
  version: string,
  revision: number,
  className: string,
  jewelIcons: Record<string, string> = {},
  ascendancyName = '',
) {
  const key = `${game}:${version}:${className}:${ascendancyName}:${JSON.stringify(jewelIcons)}`;
  let loading = loads.get(key);
  if (!loading) {
    loading = (async () => {
      const frames = new Map<string, Frame>();
      if (game === 'poe2') {
        const modern = /^\d+_\d+$/.test(version) && Number(version.split('_')[0]) >= 1;
        if (!modern && version !== '0_5') throw new Error(`尚未安装 ${version} 的天赋图集`);
        const response = await fetch(modern ? `/pob/tree/poe2/${version}/data.json` : '/tree/data.json');
        if (!response.ok) throw new Error('天赋图集不可用');
        const bundle = await response.json();
        for (const [key, frame] of Object.entries(
          modern ? bundle.frames : bundle.manifest.frames,
        ) as [string, Frame][]) {
          if (
            /^class[^:]+:/.test(key) &&
            !key.toLowerCase().startsWith(`class${className}:`.toLowerCase())
          )
            continue;
          if (
            modern &&
            key.startsWith('Classes') &&
            key !== `Classes${className}` &&
            key !== `Classes${ascendancyName}`
          )
            continue;
          frames.set(artKey(key), {
            ...frame,
            atlas: modern ? frame.atlas : '/tree/' + frame.atlas,
          });
          if (modern && key === `Classes${className}`)
            frames.set(artKey(`class${className}:Class0`), frame);
        }
      } else {
        const base = `/pob/tree/poe1/${encodeURIComponent(version)}/`;
        const data = await pobAction<{
          sprites: Record<
            string,
            { filename: string; coords: Record<string, Omit<Frame, 'atlas'>> }
          >;
          extra: Record<string, { filename: string; coords: Record<string, Omit<Frame, 'atlas'>> }>;
        }>(game, 'tree_art', { revision });
        for (const [category, sprite] of Object.entries(data.sprites))
          for (const [key, rect] of Object.entries(sprite.coords)) {
            frames.set(`${category.toLowerCase()}:${artKey(key)}`, {
              ...rect,
              atlas: base + encodeURIComponent(sprite.filename),
            });
            if (!frames.has(artKey(key)))
              frames.set(artKey(key), {
                ...rect,
                atlas: base + encodeURIComponent(sprite.filename),
              });
          }
        for (const [category, sprite] of Object.entries(data.extra || {}))
          for (const [key, rect] of Object.entries(sprite.coords)) {
            const frame = {
              ...rect,
              atlas: '/pob/tree/poe1/legion/' + encodeURIComponent(sprite.filename),
            };
            frames.set(`${category.toLowerCase()}:${artKey(key)}`, frame);
            frames.set(artKey(key), frame);
          }
      }
      const images = new Map<string, HTMLImageElement>();
      await Promise.all(
        [
          ...new Set([...frames.values()].map((f) => f.atlas).concat(Object.values(jewelIcons))),
        ].map(async (url) => {
          const img = new Image();
          img.src = url;
          try {
            await img.decode();
          } catch (error) {
            if (Object.values(jewelIcons).includes(url)) return;
            throw error;
          }
          images.set(url, img);
        }),
      );
      return { frames, images };
    })().catch((error) => {
      loads.delete(key);
      throw error;
    });
    loads.set(key, loading);
  }
  return loading;
}
