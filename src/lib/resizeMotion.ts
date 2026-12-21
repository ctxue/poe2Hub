export const resizeMotionTargets =
  '[data-resize-motion], .passive-controls, .passive-bottom, .tree-attributes, ' +
  '.app-card, .login-box, .account-popover, .character-sections, .equipment-stats, .notice';

export function resizeScale(previous: number, current: number) {
  if (previous <= 0 || current <= 0 || Math.abs(previous - current) < 1) return null;
  return previous / current;
}

export function observeResizeMotion(root: HTMLElement) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const widths = new Map<Element, number>();
  const animations = new Map<Element, Animation>();
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const width = entry.borderBoxSize[0]?.inlineSize || entry.contentRect.width;
      const scale = resizeScale(widths.get(entry.target) || 0, width);
      widths.set(entry.target, width);
      if (scale === null || reduced.matches) continue;
      animations.get(entry.target)?.cancel();
      animations.set(
        entry.target,
        entry.target.animate([{ transform: `scaleX(${scale})` }, { transform: 'scaleX(1)' }], {
          duration: 300,
          easing: 'cubic-bezier(.22, 1.25, .36, 1)',
        }),
      );
    }
  });
  function register(element: Element) {
    if (widths.has(element)) return;
    widths.set(element, 0);
    observer.observe(element);
  }
  function scan(element: Element) {
    if (element.matches(resizeMotionTargets)) register(element);
    element.querySelectorAll(resizeMotionTargets).forEach(register);
  }
  scan(root);
  const mutations = new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) if (node instanceof Element) scan(node);
    for (const element of widths.keys()) {
      if (root.contains(element)) continue;
      observer.unobserve(element);
      animations.get(element)?.cancel();
      animations.delete(element);
      widths.delete(element);
    }
  });
  mutations.observe(root, { childList: true, subtree: true });
  const cancelAnimations = () => animations.forEach((animation) => animation.cancel());
  reduced.addEventListener('change', cancelAnimations);
  return () => {
    observer.disconnect();
    mutations.disconnect();
    cancelAnimations();
    reduced.removeEventListener('change', cancelAnimations);
  };
}
