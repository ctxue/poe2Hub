// Isolated controls: do not patch the trade site's router, forms, links or requests.
(() => {
  if (window.top !== window || location.hostname !== 'poe.game.qq.com') return;
  const HOME = 'https://poe.game.qq.com/trade2/';
  const KEY = 'poe2hub:market-history:v1';
  let input, back, forward, address, addressToggle, editing = false, dirty = false, navigating = false;
  let entries = [], index = -1, lastGood = HOME;
  function allowed(value) {
    try {
      const url = new URL(value);
      const raw = url.pathname.toLowerCase();
      if (['%2f', '%5c', '%25'].some(part => raw.includes(part))) return false;
      const path = decodeURIComponent(url.pathname);
      if (!['', 'search', 'exchange', 'history', 'settings'].includes(path.split('/')[2] || '')) return false;
      if (url.protocol !== 'https:' || url.hostname !== 'poe.game.qq.com' || url.port || url.username || url.password
        || !(path === '/trade2' || path.startsWith('/trade2/')) || /[\\\u0000-\u001f\u007f]/.test(path)
        || path.split('/').some(part => part === '.' || part === '..')) return false;
      if (url.searchParams.has('q')) {
        const data = JSON.parse(url.searchParams.get('q'));
        if (!data || typeof data.query !== 'object' || !data.query || Array.isArray(data.query)) return false;
      }
      return true;
    } catch { return false; }
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (saved && Array.isArray(saved.entries)) {
      entries = saved.entries.filter(allowed).slice(-60);
      index = Math.min(Math.max(Number(saved.index) || 0, 0), entries.length - 1);
    }
  } catch { /* History storage is optional. */ }
  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify({ entries, index })); } catch { /* Optional. */ }
  }
  function controls() {
    if (back) back.disabled = index <= 0;
    if (forward) forward.disabled = index >= entries.length - 1;
  }
  function update() {
    if (navigating || !allowed(location.href)) return;
    const url = new URL(location.href);
    // Authorization codes and the temporary JSON deep link are not history entries.
    if (url.searchParams.has('code') || url.searchParams.has('state')) return;
    if (location.href !== lastGood) { dirty = false; lastGood = location.href; }
    if (input && !editing && !dirty) input.value = lastGood;
    if (!url.searchParams.has('q') && entries[index] !== lastGood) {
      entries = entries.slice(0, index + 1); entries.push(lastGood);
      if (entries.length > 60) entries.shift();
      index = entries.length - 1; save();
    }
    controls();
  }
  function restore() {
    editing = false; dirty = false;
    if (input) { input.setCustomValidity(''); input.value = lastGood; input.blur(); }
    if (address) { delete address.dataset.open; address.inert = true; }
    addressToggle?.setAttribute('aria-expanded', 'false');
  }
  function navigate(value) {
    let destination = value.trim();
    if (destination.startsWith('/trade2')) destination = new URL(destination, HOME).href;
    if (!allowed(destination)) {
      input?.setCustomValidity('请输入有效的官方市集网址');
      input?.reportValidity();
      return;
    }
    navigating = true;
    input?.blur();
    location.assign(destination);
  }
  function go(offset) {
    const next = index + offset;
    if (next < 0 || next >= entries.length) return;
    index = next; save(); navigate(entries[index]);
  }
  const mount = () => {
    if (document.getElementById('poe2hub-market-address')) return;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.body?.animate([{ opacity: 0.45 }, { opacity: 1 }], {
        duration: 180, easing: 'ease-out',
      });
    }
    const host = document.createElement('div'); host.id = 'poe2hub-market-address';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `:host{position:fixed;top:9px;left:50%;transform:translateX(-50%);z-index:2147483646;color:#fafafa;font:12px/1.5 'Segoe UI','Microsoft YaHei',sans-serif}form,.address{display:flex;gap:4px;align-items:center}form{padding:4px;border:1px solid #ffffff28;border-radius:8px;background:#18181bf5;box-shadow:0 4px 16px #0007;margin:0}.address[data-open]{width:min(500px,calc(100vw - 330px));opacity:1}@media(prefers-reduced-motion:reduce){.address{transition:none}}.address{width:0;opacity:0;overflow:hidden;transition:width 180ms ease,opacity 140ms ease}input{flex:1;min-width:0;border:1px solid #ffffff36;border-radius:4px;background:#111;color:#eee;padding:4px 6px;font:12px/1.5 Consolas,'Segoe UI',monospace}button{border:0;border-radius:4px;background:transparent;color:#ddd;cursor:pointer;padding:4px 7px;font:inherit;white-space:nowrap}button:hover{background:#ffffff14}button:disabled{opacity:.28;cursor:default}`;
    const form = document.createElement('form'); form.setAttribute('aria-label', '市集导航');
    function button(text, label, action, parent = form) {
      const element = document.createElement('button'); element.type = 'button';
      element.textContent = text; element.title = label; element.setAttribute('aria-label', label);
      if (action) element.addEventListener('click', action); parent.appendChild(element); return element;
    }
    back = button('‹', '返回', () => go(-1));
    forward = button('›', '前进', () => go(1));
    button('搜索首页', '返回市集搜索首页', () => navigate(HOME));
    button('刷新', '刷新当前市集页面', () => {
      if (allowed(location.href)) location.reload();
    });
    addressToggle = button('网址', '编辑市集网址', () => {
      if (!address.inert) {
        restore();
        return;
      }
      address.dataset.open = ''; address.inert = false;
      addressToggle.setAttribute('aria-expanded', 'true');
      input.focus();
      input.select();
    });
    addressToggle.setAttribute('aria-expanded', 'false');
    address = document.createElement('div');
    address.className = 'address';
    address.inert = true;
    form.appendChild(address);
    input = document.createElement('input'); input.type = 'text'; input.setAttribute('aria-label', '市集网址');
    input.autocomplete = 'off'; input.spellcheck = false; input.maxLength = 32768; address.appendChild(input);
    const submit = button('前往', '前往市集网址', null, address); submit.type = 'submit';
    input.addEventListener('focus', () => { editing = true; });
    input.addEventListener('input', () => { dirty = true; input.setCustomValidity(''); });
    input.addEventListener('blur', () => { editing = false; });
    form.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); restore(); addressToggle.focus(); }
    });
    form.addEventListener('submit', event => { event.preventDefault(); event.stopPropagation(); navigate(input.value); });
    root.append(style, form); document.documentElement.appendChild(host); update();
  };
  window.addEventListener('popstate', update);
  window.addEventListener('hashchange', update);
  window.addEventListener('poe2hub-market-recover', restore);
  setInterval(update, 400);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true }); else mount();
})();
