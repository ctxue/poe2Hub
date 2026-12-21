import { parsePobXml } from './pob';
import type { EngineSnapshot } from './pobEngine';
export type Plan = {
  id: string;
  name: string;
  game: string;
  simulation: boolean;
  automatic: boolean;
  time: number;
  character: string;
  questPoints: number;
  ascendancyPoints: number;
  stats: EngineSnapshot['stats']['stats'];
};
export function makePlan(
  game: string,
  state: Pick<EngineSnapshot, 'simulation' | 'pointBudget' | 'build' | 'stats'>,
  name: string,
  automatic = false,
): Plan {
  const { level, className, ascendClassName } = state.build;
  return {
    id: crypto.randomUUID(),
    time: Date.now(),
    game,
    simulation: !!state.simulation,
    automatic,
    name: name.trim() || '自动存档',
    character: (ascendClassName || className) + ' · Lv. ' + level,
    questPoints: Math.max(0, state.pointBudget[0] - level + 1),
    ascendancyPoints: state.pointBudget[1],
    stats: state.stats.stats,
  };
}
export function expired(plans: Plan[], next: Plan) {
  return plans
    .filter((p) => p.automatic && p.game === next.game && p.simulation === next.simulation)
    .sort((a, b) => b.time - a.time)
    .slice(4);
}
function transaction<T>(
  mode: IDBTransactionMode,
  run: (meta: IDBObjectStore, xml: IDBObjectStore, done: (value: T) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('poehub-plans', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('meta', { keyPath: 'id' });
      req.result.createObjectStore('xml');
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result,
        tx = db.transaction(['meta', 'xml'], mode);
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
      try {
        run(tx.objectStore('meta'), tx.objectStore('xml'), (v) => {
          result = v;
        });
      } catch (e) {
        tx.abort();
        reject(e);
      }
      db.close();
    };
  });
}
export const listPlans = (game: string) =>
  transaction<Plan[]>('readonly', (meta, _, done) => {
    const q = meta.getAll();
    q.onsuccess = () =>
      done((q.result as Plan[]).filter((p) => p.game === game).sort((a, b) => b.time - a.time));
  });
export async function savePlan(plan: Plan, xml: string) {
  parsePobXml(xml);
  await transaction<void>('readwrite', (meta, files) => {
    if (plan.automatic) {
      const all = meta.getAll();
      all.onsuccess = () => {
        for (const p of expired(all.result, plan)) {
          meta.delete(p.id);
          files.delete(p.id);
        }
      };
    }
    meta.put(plan);
    files.put(xml, plan.id);
  });
  window.dispatchEvent(new Event('plans-changed'));
}
export async function removePlan(id: string) {
  await transaction<void>('readwrite', (meta, files) => {
    meta.delete(id);
    files.delete(id);
  });
  window.dispatchEvent(new Event('plans-changed'));
}
export async function restorePlan(p: Plan) {
  const xml = await transaction<string>('readonly', (_, files, done) => {
    const q = files.get(p.id);
    q.onsuccess = () => done(q.result);
  });
  if (!xml) throw Error('找不到该存档');
  const build = parsePobXml(xml);
  if (build.game.toLowerCase() !== p.game) throw Error('存档版本不匹配');
  return {
    ...build,
    simulation: p.simulation,
    questPoints: p.questPoints,
    ascendancyPoints: p.ascendancyPoints,
  };
}
