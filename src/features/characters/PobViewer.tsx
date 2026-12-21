import type { PobBuild } from './pob';
import { PobWorkspace } from './PobWorkspace';
export function PobViewer({
  build,
  restore,
  openMarketPage,
  active = true,
}: {
  restore?: (build: PobBuild) => void;
  openMarketPage?: (url: string) => void;
  build: PobBuild;
  active?: boolean;
}) {
  return (
    <PobWorkspace restore={restore} build={build} active={active} openMarketPage={openMarketPage} />
  );
}
