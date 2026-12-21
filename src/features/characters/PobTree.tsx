import { Routes } from './Advice';
import { Select } from '../../components/ui/select';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Input } from '../../components/ui';
import type { Translate } from './pobLocale';
import { activeTreeNodes, ascendancyBounds } from './pobTreeLayout';
import { ItemTipContent } from './ItemTipContent';
import type { Item } from './model';
import { GameTip } from './GameTip';
import { TreeFeedback } from './TreeFeedback';
import { pobAction, type EngineSnapshot } from './pobEngine';
import { artKey, nodeArtKeys, loadPobTreeArt, type TreeArt } from './pobTreeArt';

interface Node {
  id: number;
  x: number;
  y: number;
  name: string;
  stats: string[];
  type: string;
  icon?: string;
  effectIcon?: string;
  allocated: boolean;
  links: number[];
  groupX?: number;
  groupY?: number;
  orbit?: number;
  ascendancy?: string;
}
interface Layout {
  nodes: Node[];
  startNodeId?: number;
  ascendancy?: string;
  secondaryAscendancy?: string;
  centerArt?: { image: string; x: number; y: number; width: number; height: number };
}
const nodeRadius = (n: Node) =>
  n.type === 'Keystone' ? 92 : n.type === 'Notable' || n.type === 'Mastery' ? 62 : 40;
const previewRouteColor = '#ddcbaa';
const allocatedRouteColor = '#ffdc6b';
type HeatRing = { rgb: number[]; opacity: number; width: number };
export function PobTree({
  game,
  state,
  busy,
  act,
  active,
  t,
  jewels = {},
}: {
  game: string;
  state: EngineSnapshot;
  busy: boolean;
  act: (action: string, params?: Record<string, unknown>) => Promise<void>;
  active: boolean;
  t: Translate;
  jewels?: Record<string, Item>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    container = useRef<HTMLDivElement>(null);
  const camera = useRef({ x: 0, y: 0, scale: 0.04 });
  const heatCanvas = useRef<HTMLCanvasElement>(null);
  const paintedHeat = useRef(new Map<number, HeatRing>());
  const heatAnimation = useRef(0);
  const redrawHeat = useRef<((now: number) => number) | undefined>(undefined);
  const [layout, setLayout] = useState<Layout>(),
    [layoutRevision, setLayoutRevision] = useState<number>(),
    [error, setError] = useState(''),
    [query, setQuery] = useState(''),
    [editing, setEditing] = useState(Boolean(state.simulation)),
    [attribute, setAttribute] = useState(1),
    [hover, setHover] = useState<Node>();
  const [route, setRoute] = useState<{
    target: number;
    revision: number;
    path: number[];
    cost: number;
  }>();
  const [committingRoute, setCommittingRoute] = useState<typeof route>();
  const hoveredAllocated = layout?.nodes.find((node) => node.id === hover?.id)?.allocated;
  useEffect(() => {
    if (!busy && layoutRevision === state.revision) setCommittingRoute(undefined);
  }, [busy, layoutRevision, state.revision]);
  useEffect(() => {
    if (
      !active ||
      !editing ||
      !hover ||
      hoveredAllocated ||
      busy ||
      layoutRevision !== state.revision
    )
      return;
    let alive = true;
    const timer = setTimeout(() => {
      void pobAction<{ path: number[]; cost: number }>(game, 'node_path', {
        id: hover.id,
        revision: state.revision,
      })
        .then((result) => {
          if (alive) setRoute({ ...result, target: hover.id, revision: state.revision });
        })
        .catch(() => {
          if (alive) setRoute(undefined);
        });
    }, 40);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [active, editing, hover?.id, hoveredAllocated, busy, layoutRevision, state.revision, game]);
  const visibleRoute = editing
    ? (committingRoute ??
      (route?.target === hover?.id && route?.revision === state.revision && !hoveredAllocated
        ? route
        : undefined))
    : undefined;
  const routeNodes = useMemo(() => new Set(visibleRoute?.path), [visibleRoute]);
  const [planning, setPlanning] = useState(false);
  const planningTipId = useId();
  const [heat, setHeat] = useState(new Map<number, string>());
  const [highlight, setHighlight] = useState<number[]>([]);
  const [frame, setFrame] = useState(0);
  const [artError, setArtError] = useState('');
  const jewelKey = JSON.stringify(Object.fromEntries(
    Object.entries(jewels).flatMap(([id, item]) => item.icon ? [[id, item.icon]] : []),
  ));
  const jewelIcons = useMemo<Record<string, string>>(() => JSON.parse(jewelKey), [jewelKey]);
  const [pinnedTip, setPinnedTip] = useState<{ node: Node; point: { x: number; y: number } }>();
  const [hoverTip, setHoverTip] = useState<typeof pinnedTip>();
  const suppressed = useRef<number | undefined>(undefined);
  const dismissGesture = useRef<Event | undefined>(undefined);
  useEffect(() => {
    if (!pinnedTip) return;
    function dismiss(event: PointerEvent) {
      if (event.target === canvas.current) dismissGesture.current = event;
      suppressed.current = pinnedTip?.node.id;
      setPinnedTip(undefined);
      setHoverTip(undefined);
    }
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [pinnedTip]);
  useEffect(() => {
    if (!active) {
      setPinnedTip(undefined);
      setHoverTip(undefined);
    }
  }, [active]);
  const [art, setArt] = useState<TreeArt>();
  useEffect(() => {
    let alive = true;
    loadPobTreeArt(
      game,
      state.build.treeVersion,
      state.revision,
      state.build.className,
      jewelIcons,
      state.build.ascendClassName,
    )
      .then((a) => {
        if (alive) setArt(a);
      })
      .catch((e) => {
        if (alive) setArtError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [
    game,
    state.build.treeVersion,
    state.revision,
    state.build.className,
    state.build.ascendClassName,
    jewelIcons,
  ]);
  useEffect(() => {
    if (!active || layoutRevision === state.revision) return;
    let alive = true;
    pobAction<Layout>(game, 'tree_layout', { revision: state.revision })
      .then((l) => {
        if (alive) {
          setLayout(l);
          setLayoutRevision(state.revision);
          setError('');
        }
      })
      .catch((e) => {
        if (alive) {
          setCommittingRoute(undefined);
          setError(String(e));
        }
      });
    return () => {
      alive = false;
    };
  }, [active, game, layoutRevision, state.revision]);
  const panelSprite = useMemo(
    () => (name: string) =>
      art?.frames.get(artKey(`Classes${name}`)) ||
      art?.frames.get(
        artKey(`class${state.build.className}:Class${state.build.ascendClassId || 0}`),
      ),
    [art, state.build.className, state.build.ascendClassId],
  );
  const nodes = useMemo(() => {
    if (!layout) return [];
    return activeTreeNodes(
      layout.nodes.filter((n) => !(!n.allocated && n.type === 'Socket' && !n.links.length)),
      [layout.ascendancy, layout.secondaryAscendancy],
      game === 'poe1' ? layout.startNodeId : undefined,
      (name) => {
        const sprite = panelSprite(name);
        return sprite ? sprite.h / sprite.w : 1;
      },
      game === 'poe2' && layout.ascendancy
        ? { name: layout.ascendancy, x: layout.centerArt?.x ?? 0, y: layout.centerArt?.y ?? 0 }
        : undefined,
    );
  }, [game, layout, panelSprite]);
  const names = useMemo(() => new Map(nodes.map((n) => [n.id, n.name])), [nodes]);
  useEffect(() => setHighlight([]), [heat]);
  const ascPanels = useMemo(
    () =>
      [
        ...new Set(nodes.map((n) => n.ascendancy).filter((name): name is string => Boolean(name))),
      ].flatMap((name) => {
        const group = nodes.filter((n) => n.ascendancy === name);
        const sprite = panelSprite(name);
        if (!sprite) return [];
        return [{ name, sprite, ...ascendancyBounds(group, sprite.h / sprite.w) }];
      }),
    [nodes, panelSprite],
  );
  const results = useMemo(
    () =>
      query.trim()
        ? nodes.filter(
            (n) =>
              `${t(n.name)} ${n.name} ${n.stats.map(t).join(' ')} ${n.stats.join(' ')}`
                .toLowerCase()
                .includes(query.toLowerCase()) &&
              n.type !== 'OnlyImage' &&
              !/DNT[-_ ]?UNUSED/i.test(n.name),
          )
        : [],
    [nodes, query, t],
  );
  function focus(allocated = false) {
    const target = allocated ? nodes.filter((n) => n.allocated) : nodes;
    const rect = container.current?.getBoundingClientRect();
    if (!target.length || !rect) return;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const n of target) {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y);
      maxY = Math.max(maxY, n.y);
    }
    camera.current = {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      scale: Math.min(
        (rect.width - 90) / Math.max(100, maxX - minX),
        (rect.height - 90) / Math.max(100, maxY - minY),
        0.6,
      ),
    };
    setFrame((f) => f + 1);
  }
  const firstLayout = useRef(false);
  useLayoutEffect(() => {
    if (!active || !nodes.length || firstLayout.current) return;
    const rect = container.current?.getBoundingClientRect();
    if (!rect || rect.width <= 90 || rect.height <= 90) return;
    firstLayout.current = true;
    focus(nodes.some((n) => n.allocated));
  }, [active, nodes, frame]);
  // Keep a margin of rendered pixels so short pans only move the composited layer.
  const margin = 192;
  const painted = useRef({ x: 0, y: 0, scale: 0 });
  const panFrame = useRef<number | undefined>(undefined);
  useLayoutEffect(
    () => () => {
      if (panFrame.current !== undefined) cancelAnimationFrame(panFrame.current);
      panFrame.current = undefined;
    },
    [active, nodes],
  );
  function schedulePan() {
    if (panFrame.current !== undefined) return;
    panFrame.current = requestAnimationFrame(() => {
      panFrame.current = undefined;
      const view = canvas.current;
      if (!view) return;
      const c = camera.current;
      const dx = (painted.current.x - c.x) * c.scale;
      const dy = (painted.current.y - c.y) * c.scale;
      if (c.scale !== painted.current.scale || Math.max(Math.abs(dx), Math.abs(dy)) >= margin) {
        setFrame((f) => f + 1);
        return;
      }
      view.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      if (heatCanvas.current) heatCanvas.current.style.transform = view.style.transform;
    });
  }
  useEffect(() => {
    if (!container.current) return;
    const o = new ResizeObserver(() => setFrame((f) => f + 1));
    o.observe(container.current);
    return () => o.disconnect();
  }, []);
  useLayoutEffect(() => {
    const view = canvas.current,
      box = container.current;
    if (!view || !box || !active || !art || !layout) return;
    const bounds = box.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const rect = { width: bounds.width + margin * 2, height: bounds.height + margin * 2 };
    const dpr = devicePixelRatio;
    const width = Math.round(rect.width * dpr),
      height = Math.round(rect.height * dpr);
    if (view.width !== width) view.width = width;
    if (view.height !== height) view.height = height;
    view.style.transform = 'translate3d(0, 0, 0)';
    if (heatCanvas.current) heatCanvas.current.style.transform = view.style.transform;
    painted.current = { ...camera.current };
    const ctx = view.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#080809';
    ctx.fillRect(0, 0, rect.width, rect.height);
    const cam = camera.current;
    ctx.translate(rect.width / 2, rect.height / 2);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-cam.x, -cam.y);
    const centerArt = layout.centerArt;
    const background =
      (centerArt && art.frames.get(artKey(centerArt.image))) ||
      (game === 'poe2' && layout.ascendancy && layout.ascendancy !== 'None'
        ? panelSprite(layout.ascendancy)
        : undefined) ||
      art.frames.get(artKey(`class${state.build.className}:Class0`));
    const backgroundImage = background ? art?.images.get(background.atlas) : undefined;
    if (background && backgroundImage && nodes.length && !(
      game === 'poe2' && ascPanels.some((panel) => panel.name === layout.ascendancy)
    )) {
      const width = centerArt?.width ?? 2800;
      const height = centerArt?.height ?? (width * background.h) / background.w;
      ctx.globalAlpha = 0.72;
      ctx.drawImage(
        backgroundImage,
        background.x,
        background.y,
        background.w,
        background.h,
        (centerArt?.x ?? 0) - width / 2,
        (centerArt?.y ?? 0) - height / 2,
        width,
        height,
      );
      ctx.globalAlpha = 1;
    }
    {
      const ring = art.frames.get(artKey('MainCircle')),
        ringImage = ring ? art?.images.get(ring.atlas) : undefined;
      if (ring && ringImage)
        ctx.drawImage(ringImage, ring.x, ring.y, ring.w, ring.h, -1800, -1800, 3600, 3600);
      for (const n of nodes.filter((n) => n.type === 'ClassStart')) {
        const portrait = art?.frames.get(artKey('center' + n.name)),
          image = portrait ? art?.images.get(portrait.atlas) : undefined;
        if (portrait && image)
          ctx.drawImage(
            image,
            portrait.x,
            portrait.y,
            portrait.w,
            portrait.h,
            n.x - 350,
            n.y - 320,
            700,
            640,
          );
      }
    }
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const n of nodes.filter((n) => n.type === 'OnlyImage')) {
      const sprite = n.effectIcon ? art.frames.get(artKey(n.effectIcon)) : undefined;
      const sheet = sprite ? art.images.get(sprite.atlas) : undefined;
      if (sprite && sheet) {
        ctx.globalAlpha = 0.4;
        ctx.drawImage(
          sheet,
          sprite.x,
          sprite.y,
          sprite.w,
          sprite.h,
          n.x - 190,
          n.y - 190,
          380,
          380,
        );
        ctx.globalAlpha = 1;
      }
    }
    const visible = (n: Node) =>
      Math.abs(n.x - cam.x) < rect.width / (2 * cam.scale) + 100 &&
      Math.abs(n.y - cam.y) < rect.height / (2 * cam.scale) + 100;
    for (const batch of [nodes.filter((n) => !n.ascendancy), nodes.filter((n) => n.ascendancy)]) {
      if (batch[0]?.ascendancy) {
        for (const { sprite, x: centerX, y: centerY, width, height } of ascPanels) {
          const sheet = art.images.get(sprite.atlas);
          if (!sheet) continue;
          ctx.beginPath();
          ctx.ellipse(centerX, centerY, width / 2, height / 2, 0, 0, Math.PI * 2);
          ctx.fillStyle = '#080809';
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.drawImage(
            sheet,
            sprite.x,
            sprite.y,
            sprite.w,
            sprite.h,
            centerX - width / 2,
            centerY - height / 2,
            width,
            height,
          );
          ctx.globalAlpha = 1;
        }
      }
      for (const n of batch) {
        if (n.type === 'OnlyImage') continue;
        for (const id of n.links) {
          const other = byId.get(id);
          if (
            !other ||
            id < n.id ||
            (!visible(n) && !visible(other)) ||
            Boolean(n.ascendancy) !== Boolean(other.ascendancy)
          )
            continue;
          const selected = n.allocated && other.allocated;
          const planned =
            (routeNodes.has(n.id) && (routeNodes.has(other.id) || other.allocated)) ||
            (routeNodes.has(other.id) && n.allocated);
          ctx.strokeStyle = selected
            ? allocatedRouteColor
            : planned
              ? previewRouteColor
              : '#45464d';
          ctx.lineWidth = (selected || planned ? 2.2 : 0.8) / cam.scale;
          ctx.beginPath();
          ctx.moveTo(n.x, n.y);
          if (
            n.groupX != null &&
            n.groupY != null &&
            n.groupX === other.groupX &&
            n.groupY === other.groupY &&
            n.orbit === other.orbit
          ) {
            const r = Math.hypot(n.x - n.groupX, n.y - n.groupY),
              a = Math.atan2(n.y - n.groupY, n.x - n.groupX),
              b = Math.atan2(other.y - n.groupY, other.x - n.groupX);
            if (r > 1)
              ctx.arc(
                n.groupX,
                n.groupY,
                r,
                a,
                b,
                ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI < 0,
              );
            else ctx.lineTo(other.x, other.y);
          } else ctx.lineTo(other.x, other.y);
          ctx.stroke();
        }
      }
      const matches = new Set(results.map((n) => n.id));
      for (const n of batch) {
        if (n.type === 'OnlyImage') continue;
        if (!visible(n)) continue;
        const radius = nodeRadius(n);
        ctx.beginPath();
        ctx.arc(n.x, n.y, radius, 0, Math.PI * 2);
        const sprite = n.icon
          ? nodeArtKeys(n.type, n.allocated, n.icon, n.id === hover?.id)
              .map((key) => art?.frames.get(key))
              .find(Boolean)
          : undefined;
        const sheet = sprite ? art?.images.get(sprite.atlas) : undefined;
        if (sprite && sheet) {
          ctx.globalAlpha = n.allocated || routeNodes.has(n.id) ? 1 : 0.72;
          ctx.drawImage(
            sheet,
            sprite.x,
            sprite.y,
            sprite.w,
            sprite.h,
            n.x - radius,
            n.y - radius,
            radius * 2,
            radius * 2,
          );
          ctx.globalAlpha = 1;
          const effect = n.effectIcon
            ? art?.frames.get(`masteryactiveeffect:${artKey(n.effectIcon)}`)
            : undefined;
          const effectSheet = effect ? art?.images.get(effect.atlas) : undefined;
          if (effect && effectSheet)
            ctx.drawImage(
              effectSheet,
              effect.x,
              effect.y,
              effect.w,
              effect.h,
              n.x - radius,
              n.y - radius,
              radius * 2,
              radius * 2,
            );
        }
        ctx.strokeStyle = matches.has(n.id)
          ? '#5eead4'
          : n.id === hover?.id
            ? '#fafafa'
            : n.allocated
              ? '#dec078'
              : '#625743';
        ctx.lineWidth = (matches.has(n.id) ? 2 : 1) / cam.scale;
        if (matches.has(n.id) || (n.id === hover?.id && n.type !== 'Mastery')) ctx.stroke();
        const frameName =
          n.type === 'Keystone'
            ? `KeystoneFrame${n.allocated ? 'Allocated' : 'Unallocated'}`
            : n.type === 'Notable'
              ? `NotableFrame${n.allocated ? 'Allocated' : 'Unallocated'}`
              : n.type === 'Socket'
                ? `JewelFrame${n.allocated ? 'Allocated' : 'Unallocated'}`
                : n.allocated
                  ? 'PSSkillFrameActive'
                  : 'PSSkillFrame';
        const ascFrame =
          n.type === 'AscendClassStart'
            ? game === 'poe1'
              ? 'AscendancyMiddle'
              : 'AscendancyStartNode'
            : game === 'poe1'
              ? `AscendancyFrame${n.type === 'Notable' ? 'Large' : 'Small'}${n.allocated ? 'Allocated' : 'Normal'}`
              : `AscendancyFrame${n.type === 'Notable' ? 'Notable' : 'Normal'}${n.allocated ? 'Allocated' : 'Unallocated'}`;
        const frame =
            (n.ascendancy
              ? art?.frames.get(
                  artKey(
                    n.type === 'AscendClassStart'
                      ? 'AscendancyMiddle'
                      : `${n.ascendancy}Frame${n.type === 'Notable' ? 'Large' : 'Small'}${n.allocated ? 'Allocated' : 'Normal'}`,
                  ),
                ) || art?.frames.get(artKey(ascFrame))
              : undefined) || art?.frames.get(artKey(frameName)),
          frameSheet = frame ? art?.images.get(frame.atlas) : undefined;
        if (frame && frameSheet && n.type !== 'Mastery')
          ctx.drawImage(
            frameSheet,
            frame.x,
            frame.y,
            frame.w,
            frame.h,
            n.x - radius * 1.4,
            n.y - radius * 1.4,
            radius * 2.8,
            radius * 2.8,
          );
        const jewel = art.images.get(jewelIcons[String(n.id)]);
        if (jewels[String(n.id)]) {
          if (jewel) ctx.drawImage(jewel, n.x - 32, n.y - 32, 64, 64);
          else {
            ctx.save();
            ctx.translate(n.x, n.y);
            ctx.rotate(Math.PI / 4);
            ctx.fillStyle = '#72b7b4';
            ctx.fillRect(-19, -19, 38, 38);
            ctx.restore();
          }
        }
        if (
          (n.allocated || routeNodes.has(n.id)) &&
          !['ClassStart', 'AscendClassStart', 'OnlyImage', 'Mastery'].includes(n.type)
        ) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, radius * 1.25, 0, Math.PI * 2);
          ctx.strokeStyle = n.allocated ? allocatedRouteColor : previewRouteColor;
          ctx.lineWidth = (n.id === hover?.id ? 2.5 : 1.6) / cam.scale;
          ctx.stroke();
        }
      }
    }
    // Rebase both bitmaps in the same paint, including redraws triggered only by a route update.
    redrawHeat.current?.(performance.now());
  }, [
    routeNodes,
    nodes,
    frame,
    hover,
    results,
    art,
    active,
    layout,
    ascPanels,
    panelSprite,
    game,
    jewelIcons,
    jewels,
    state.build.className,
    state.build.ascendClassId,
    state.build.ascendClassName,
    layout?.ascendancy,
  ]);
  useLayoutEffect(() => {
    const overlay = heatCanvas.current;
    const view = canvas.current;
    const ctx = overlay?.getContext('2d');
    if (!overlay || !view || !ctx) return;
    const previous = paintedHeat.current;
    const target = new Map<number, HeatRing>();
    const selected = new Set(highlight);
    if (planning && active) {
      for (const [id, color] of heat) {
        const focused = selected.has(id);
        const hex = focused ? 'ffffff' : color.slice(1);
        target.set(id, {
          rgb: [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)),
          opacity: 1,
          width: focused ? 4 : 2.5,
        });
      }
    }
    const positions = new Map(nodes.map((node) => [node.id, node]));
    const transitions = [...new Set([...previous.keys(), ...target.keys()])].flatMap((id) => {
      const node = positions.get(id);
      const before = previous.get(id);
      const after = target.get(id);
      return node
        ? [
            {
              node,
              start: before ?? { ...after!, opacity: 0 },
              end: after ?? { ...before!, opacity: 0 },
            },
          ]
        : [];
    });
    const started = performance.now();
    const animate =
      active && planning && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const changed = transitions.some(
      ({ start, end }) =>
        start.opacity !== end.opacity ||
        start.width !== end.width ||
        start.rgb.some((v, i) => v !== end.rgb[i]),
    );
    function draw(now: number) {
      if (!overlay || !view || !ctx) return 1;
      const ratio = animate && changed ? Math.max(0, Math.min(1, (now - started) / 180)) : 1;
      const progress = 1 - (1 - ratio) ** 2;
      const lerp = (a: number, b: number) => a + (b - a) * progress;
      if (overlay.width !== view.width) overlay.width = view.width;
      if (overlay.height !== view.height) overlay.height = view.height;
      overlay.style.transform = view.style.transform;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, overlay.width, overlay.height);
      const cam = painted.current;
      const scale = cam.scale * devicePixelRatio;
      const displayed = new Map<number, HeatRing>();
      for (const { node, start, end } of transitions) {
        const opacity = lerp(start.opacity, end.opacity);
        if (!opacity || !scale) continue;
        const rgb = start.rgb.map((v, i) => Math.round(lerp(v, end.rgb[i])));
        const width = lerp(start.width, end.width);
        displayed.set(node.id, { rgb, opacity, width });
        ctx.beginPath();
        ctx.arc(
          overlay.width / 2 + (node.x - cam.x) * scale,
          overlay.height / 2 + (node.y - cam.y) * scale,
          Math.max(nodeRadius(node) * 1.4 * scale, 4 * devicePixelRatio),
          0,
          Math.PI * 2,
        );
        ctx.strokeStyle = `rgba(${rgb.join(',')},${opacity})`;
        ctx.lineWidth = width * devicePixelRatio;
        ctx.stroke();
      }
      paintedHeat.current = displayed;
      return ratio;
    }
    function tick(now: number) {
      if (draw(now) < 1) heatAnimation.current = requestAnimationFrame(tick);
    }
    redrawHeat.current = draw;
    tick(started);
    return () => {
      redrawHeat.current = undefined;
      cancelAnimationFrame(heatAnimation.current);
    };
  }, [active, art, frame, heat, highlight, hover, nodes, planning, results]);
  const drag = useRef<
    | { x: number; y: number; cameraX: number; cameraY: number; moved: boolean; dismissed: boolean }
    | undefined
  >(undefined);
  function nearest(x: number, y: number) {
    const r = container.current!.getBoundingClientRect(),
      c = camera.current,
      wx = (x - r.left - r.width / 2) / c.scale + c.x,
      wy = (y - r.top - r.height / 2) / c.scale + c.y;
    let best: Node | undefined,
      distance = Infinity;
    const panel = [...ascPanels]
      .reverse()
      .find((p) => ((wx - p.x) / (p.width / 2)) ** 2 + ((wy - p.y) / (p.height / 2)) ** 2 <= 1);
    for (const n of panel ? nodes.filter((n) => n.ascendancy === panel.name) : nodes) {
      if (n.type === 'OnlyImage') continue;
      const d = Math.hypot(n.x - wx, n.y - wy);
      if (d < distance && d < Math.max(nodeRadius(n) * 1.2, 7 / c.scale)) {
        distance = d;
        best = n;
      }
    }
    return best;
  }
  function hoverNode(x: number, y: number) {
    const node = nearest(x, y);
    setHover(node);
    if (node?.id !== suppressed.current) suppressed.current = undefined;
    const canPreview = node && node.id !== suppressed.current;
    setHoverTip((previous) =>
      !canPreview ? undefined : previous?.node === node ? previous : { node, point: { x, y } },
    );
  }
  function togglePin(node: Node, point: { x: number; y: number }) {
    if (pinnedTip?.node.id === node.id) {
      suppressed.current = node.id;
      setPinnedTip(undefined);
      setHoverTip(undefined);
    } else {
      setPinnedTip(hoverTip?.node.id === node.id ? hoverTip : { node, point });
    }
  }
  const nodeTip = pinnedTip ?? hoverTip;
  function editNode(node: Node) {
    if (busy || node.type === 'ClassStart' || node.type === 'AscendClassStart') return;
    if (visibleRoute?.target === node.id) setCommittingRoute(visibleRoute);
    void act('tree_click', { id: node.id, attribute });
  }
  const choice = state.interaction as
    | {
        needsMastery?: boolean;
        needsOption?: boolean;
        options?: { effect: number; name?: string; stats?: string[] }[];
        effects?: { id?: number; effect?: number; stats?: string[]; text?: string }[];
        id?: number;
      }
    | undefined;
  const feedback =
    error ||
    (typeof state.interaction?.blocked === 'string' ? state.interaction.blocked : '') ||
    (hover
      ? `${t(hover.name)} · ${hoveredAllocated ? '已分配' : routeNodes.has(hover.id) ? `预览路线 · ${visibleRoute?.cost ?? 0} 点` : '未分配'}`
      : '');
  return (
    <div className="pob-tree" ref={container}>
      <canvas
        ref={canvas}
        className={art && layout && active ? 'data-reveal' : undefined}
        style={{
          cursor: hover ? 'pointer' : undefined,
          position: 'absolute',
          left: -margin,
          top: -margin,
          width: `calc(100% + ${2 * margin}px)`,
          height: `calc(100% + ${2 * margin}px)`,
          visibility: art && layout ? 'visible' : 'hidden',
        }}
        tabIndex={0}
        aria-label="可拖动缩放的天赋树；搜索名称后可定位节点"
        onWheel={(e) => {
          e.preventDefault();
          const r = container.current!.getBoundingClientRect(),
            c = camera.current,
            next = Math.min(1.8, Math.max(0.008, c.scale * Math.exp(-e.deltaY * 0.0015))),
            px = e.clientX - r.left - r.width / 2,
            py = e.clientY - r.top - r.height / 2;
          c.x += px / c.scale - px / next;
          c.y += py / c.scale - py / next;
          c.scale = next;
          setFrame((f) => f + 1);
        }}
        onKeyDown={(e) => {
          const c = camera.current;
          if (e.key === '+' || e.key === '=') c.scale = Math.min(1.8, c.scale * 1.2);
          else if (e.key === '-') c.scale = Math.max(0.008, c.scale / 1.2);
          else if (e.key === 'ArrowLeft') c.x -= 100 / c.scale;
          else if (e.key === 'ArrowRight') c.x += 100 / c.scale;
          else if (e.key === 'ArrowUp') c.y -= 100 / c.scale;
          else if (e.key === 'ArrowDown') c.y += 100 / c.scale;
          else if (e.key === 'Enter' && hover) {
            if (editing && !e.shiftKey) {
              editNode(hover);
            } else {
              const r = container.current!.getBoundingClientRect();
              togglePin(hover, {
                x: r.left + r.width / 2 + (hover.x - c.x) * c.scale,
                y: r.top + r.height / 2 + (hover.y - c.y) * c.scale,
              });
            }
          } else return;
          e.preventDefault();
          setFrame((f) => f + 1);
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            cameraX: camera.current.x,
            cameraY: camera.current.y,
            moved: false,
            dismissed: dismissGesture.current === e.nativeEvent,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) {
            if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) d.moved = true;
            if (d.moved) {
              camera.current.x = d.cameraX - (e.clientX - d.x) / camera.current.scale;
              camera.current.y = d.cameraY - (e.clientY - d.y) / camera.current.scale;
              schedulePan();
              if (hover) setHover(undefined);
              setHoverTip(undefined);
            }
          } else if (e.pointerType !== 'touch') hoverNode(e.clientX, e.clientY);
        }}
        onPointerLeave={() => {
          suppressed.current = undefined;
          setHover(undefined);
          setHoverTip(undefined);
        }}
        onPointerCancel={() => {
          drag.current = undefined;
          setHover(undefined);
          setHoverTip(undefined);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = undefined;
          if (!d || d.moved || d.dismissed) return;
          const n = nearest(e.clientX, e.clientY);
          setHover(n);
          if (
            n &&
            editing &&
            !e.shiftKey &&
            !busy &&
            n.type !== 'ClassStart' &&
            n.type !== 'AscendClassStart'
          )
            editNode(n);
          else if (n && (!editing || e.shiftKey)) togglePin(n, { x: e.clientX, y: e.clientY });
        }}
      />
      <canvas
        ref={heatCanvas}
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: -margin,
          top: -margin,
          width: `calc(100% + ${2 * margin}px)`,
          height: `calc(100% + ${2 * margin}px)`,
          pointerEvents: 'none',
          visibility: planning && art && layout ? 'visible' : 'hidden',
        }}
      />
      <div className="pob-tree-toolbar">
        <Button
          className="pob-tree-edit-toggle"
          size="sm"
          variant={editing ? 'secondary' : 'outline'}
          aria-pressed={editing}
          onClick={() => {
            setEditing(!editing);
            setRoute(undefined);
            setCommittingRoute(undefined);
            setHoverTip(undefined);
          }}
        >
          {editing ? '完成编辑' : '编辑天赋'}
        </Button>
        <Input
          aria-label="搜索天赋节点"
          placeholder="搜索天赋"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button size="sm" variant="ghost" onClick={() => focus()}>
          全树
        </Button>
        <span className="pob-tree-planning-control">
          <Button
            size="sm"
            variant={planning ? 'secondary' : 'ghost'}
            aria-pressed={planning}
            aria-describedby={planningTipId}
            onClick={() => {
              setPlanning(!planning);
              setQuery('');
            }}
          >
            {planning ? '关闭热力图' : '热力图与路线'}
          </Button>
          <span role="tooltip" id={planningTipId} className="pob-tree-planning-tip">
            用颜色显示当前构筑的天赋收益，并按每点收益推荐加点路线。
          </span>
        </span>
        {editing && game === 'poe2' && (
          <Select
            aria-label="新属性节点选择"
            value={attribute}
            onChange={(e) => setAttribute(Number(e.target.value))}
          >
            <option value={1}>力量</option>
            <option value={2}>敏捷</option>
            <option value={3}>智慧</option>
          </Select>
        )}
      </div>
      {planning && active && !query && (
        <Routes
          game={game}
          state={state}
          paint={setHeat}
          names={names}
          t={t}
          locate={(r) => {
            const target = nodes.find((n) => n.id === r.id);
            if (!target) return;
            camera.current = { x: target.x, y: target.y, scale: 0.32 };
            setHighlight(r.path);
            setFrame((f) => f + 1);
          }}
        />
      )}
      {results.length > 0 && (
        <div className="pob-tree-search">
          <span>{results.length} 个匹配</span>
          {results.slice(0, 40).map((n) => (
            <button
              key={n.id}
              onClick={() => {
                camera.current = { x: n.x, y: n.y, scale: 0.6 };
                setHover(n);
                setFrame((f) => f + 1);
                canvas.current?.focus({ preventScroll: true });
              }}
            >
              {t(n.name)}
            </button>
          ))}
        </div>
      )}
      {active && nodeTip && (
        <GameTip
          title={jewels[String(nodeTip.node.id)]?.name || t(nodeTip.node.name)}
          point={nodeTip.point}
          nodePinned={Boolean(pinnedTip)}
          nodePinHint={editing ? 'Shift + 点击节点钉住提示' : undefined}
          onClose={() => {
            suppressed.current = hover?.id;
            setPinnedTip(undefined);
            setHoverTip(undefined);
          }}
        >
          {jewels[String(nodeTip.node.id)] && <ItemTipContent item={jewels[String(nodeTip.node.id)]} />}
          <div className="pob-gem-tip">
            {nodeTip.node.stats.map((s, i) => (
              <p key={i}>{t(s)}</p>
            ))}
          </div>
        </GameTip>
      )}
      {choice?.effects && (
        <div className="pob-tree-masteries">
          <h3>选择专精效果</h3>
          {choice.effects.map((e, i) => (
            <Button
              key={i}
              variant="outline"
              disabled={busy}
              onClick={() => void act('mastery', { id: choice.id, effect: e.id || e.effect })}
            >
              {e.stats?.map(t).join('；') || t(e.text || '')}
            </Button>
          ))}
        </div>
      )}
      {choice?.needsOption && choice.options && (
        <div className="pob-tree-masteries">
          <h3>选择节点效果</h3>
          {choice.options.map((option) => (
            <Button
              key={option.effect}
              variant="outline"
              disabled={busy}
              onClick={() => void act('node_option', { id: choice.id, option: option.effect })}
            >
              {t(option.name || '')} {option.stats?.map(t).join('；')}
            </Button>
          ))}
        </div>
      )}
      <div className="pob-tree-caption">
        {game.toUpperCase()} · {state.build.treeVersion} · 拖动平移 / 滚轮缩放 ·
        {state.simulation ? '模拟角色 · 按等级与任务预算分配' : '天赋点以导入角色为上限'}
      </div>
      <TreeFeedback text={feedback} />
      {(!art || !layout) && (
        <div className="pob-tree-art-status" role="status">
          {error ||
            (artError
              ? `天赋贴图加载失败：${artError}`
              : !layout
                ? '正在准备天赋节点…'
                : '正在加载天赋贴图…')}
        </div>
      )}
    </div>
  );
}
