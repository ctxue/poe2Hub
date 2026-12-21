import { command, desktop } from './desktop';

export type Appearance = 'solid' | 'mica-alt';

const storageKey = 'poehub-appearance';
let nativeUpdate = Promise.resolve();

export function readAppearance(): Appearance {
  try {
    return localStorage.getItem(storageKey) === 'solid' ? 'solid' : 'mica-alt';
  } catch {
    return 'mica-alt';
  }
}

export function applyAppearance(appearance: Appearance, remember = false) {
  const root = document.documentElement;
  root.dataset.appearance = appearance;
  if (remember) {
    try {
      localStorage.setItem(storageKey, appearance);
    } catch {
      // The current window can still switch appearance if storage is unavailable.
    }
  }
  if (!desktop) return;

  const enabled = appearance === 'mica-alt';
  nativeUpdate = nativeUpdate.then(async () => {
    if (root.dataset.appearance !== appearance) return;
    const active = await command<boolean>('set_mica_alt', { enabled }).catch(() => false);
    if (root.dataset.appearance === appearance) {
      root.toggleAttribute('data-native-mica', enabled && active === true);
    }
  });
}
