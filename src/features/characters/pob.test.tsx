import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { decodePobCode, encodePobCode, importKind, parsePobXml } from './pob';
import { PobViewer } from './PobViewer';

const encode = async (xml: string) => {
  const data = await new Response(
    new Blob([xml]).stream().pipeThrough(new CompressionStream('deflate')),
  ).arrayBuffer();
  return btoa(String.fromCharCode(...new Uint8Array(data)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
};
afterEach(() => vi.unstubAllGlobals());
describe('PoB 双来源导入', () => {
  it('识别短 PoB 码、WeGame 链接与原始分享码，并正确解压', async () => {
    const xml = '<PathOfBuilding2><Build level="95" /></PathOfBuilding2>';
    expect(importKind(await encode(xml))).toBe('pob');
    expect(importKind('https://www.wegame.com.cn/helper/poe2/#/share/test')).toBe('wegame');
    expect(importKind('WXSKyxUt7CiAfAGMmazERpBTSEf19Rg02inPh9eeclGnDvkka6l948Wh3_SqSk91')).toBe(
      'wegame',
    );
    expect(await decodePobCode(await encode(xml))).toBe(xml);
    expect(await decodePobCode(await encodePobCode(xml))).toBe(xml);
    await expect(decodePobCode((await encode(xml)).slice(0, -12))).rejects.toThrow('不完整');
    expect(importKind(xml)).toBe('pob');
    expect(await decodePobCode(xml)).toBe(xml);
    await expect(decodePobCode('<!DOCTYPE x><PathOfBuilding/>')).rejects.toThrow('DTD');
    await expect(decodePobCode('not valid!')).rejects.toThrow('格式');
    await expect(decodePobCode(await encode('<!DOCTYPE x><PathOfBuilding/>'))).rejects.toThrow(
      'DTD',
    );
    await expect(decodePobCode(await encode('a'.repeat(2_000_001)))).rejects.toThrow('过大');
  });
  it('保留全部属性、原文、子记录，并按根元素区分 PoE2', () => {
    const item = {
      tagName: 'Item',
      attributes: [{ name: 'id', value: '7' }],
      childNodes: [{ nodeType: 3, textContent: '<script>物品原文</script>' }],
      children: [],
    };
    const build = {
      tagName: 'Build',
      attributes: [{ name: 'level', value: '100' }],
      childNodes: [],
      children: [],
      getAttribute: () => '0_4',
    };
    const root = {
      tagName: 'PathOfBuilding2',
      attributes: [],
      childNodes: [],
      children: [build, item],
    };
    vi.stubGlobal(
      'DOMParser',
      class {
        parseFromString() {
          return {
            documentElement: root,
            querySelector: (tag: string) =>
              tag === 'Build'
                ? build
                : tag === 'PoeHubDisplay[version="1"]'
                  ? {
                      textContent: JSON.stringify({
                        items: [
                          {
                            id: 'source-item',
                            name: '中文装备名',
                            baseType: '基底',
                            icon: 'https://attacker.example/track.png',
                            properties: ['品质：20%'],
                            mods: [{ lines: ['+20 生命'] }],
                          },
                        ],
                        warnings: ['请核对配置'],
                      }),
                    }
                  : null,
          };
        }
      },
    );
    const result = parsePobXml('<PathOfBuilding2/>');
    expect(result.game).toBe('PoE2');
    expect(result.counts.Item).toBe(1);
    expect(result.sourceItems?.[0].name).toBe('中文装备名');
    expect(result.sourceItems?.[0].icon).toBeUndefined();
    expect(result.sourceItems?.[0].mods[0].lines).toEqual(['+20 生命']);
    expect(result.root.children[1].attributes.id).toBe('7');
    expect(result.root.children[1].text).toBe('<script>物品原文</script>');
    const html = renderToStaticMarkup(<PobViewer build={result} />);
    expect(html).not.toContain('导入文件的全部原始数据');
    expect(html).not.toContain('<script>物品原文');
  });
  it('拒绝不受支持的 XML 声明', () => {
    expect(() => parsePobXml('<!ENTITY x SYSTEM "file:///test">')).toThrow('声明');
  });
});
