// Native child WebViews are not clipped by the React container's border radius.
// Paint only the four outer corner pixels; keep the page full size and scrollable.
(() => {
  if (window.top !== window || location.hostname !== 'poe.game.qq.com') return;
  const mount = () => {
    if (document.getElementById('poe2hub-corners')) return;
    const overlay = document.createElement('div');
    overlay.id = 'poe2hub-corners';
    for (const [vertical, horizontal, center] of [
      ['top', 'left', '100% 100%'],
      ['top', 'right', '0% 100%'],
      ['bottom', 'left', '100% 0%'],
      ['bottom', 'right', '0% 0%'],
    ]) {
      const corner = document.createElement('div');
      Object.assign(corner.style, {
        position: 'fixed', width: '12px', height: '12px',
        [vertical]: '0', [horizontal]: '0', pointerEvents: 'none',
        zIndex: '2147483647',
        background: `radial-gradient(circle at ${center}, transparent 11.5px, #141416 12px)`,
      });
      overlay.appendChild(corner);
    }
    document.documentElement.appendChild(overlay);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
