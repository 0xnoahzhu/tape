// The root element's skin (data-sk, styles/tokens.css): "a" for the solid style, "g" for glass.
// The last one applied is remembered on this device, so the next start paints it before the
// settings arrive (a glass window on macOS is see-through, and the solid --bg would flash).

import type { UiStyle } from '@shared/types';

export type Skin = 'a' | 'g';

const KEY = 'tape.skin';

export function skinFor(style: UiStyle): Skin {
  return style === 'glass' ? 'g' : 'a';
}

/** The skin to paint before the settings arrive: the last one applied, else solid. */
export function skinHint(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Skin {
  try {
    return storage?.getItem(KEY) === 'g' ? 'g' : 'a';
  } catch {
    return 'a';
  }
}

/** The skin for `style`, remembered for the next start. */
export function applySkin(style: UiStyle, storage: Pick<Storage, 'setItem'> | null = safeStorage()): Skin {
  const skin = skinFor(style);
  try {
    storage?.setItem(KEY, skin);
  } catch {
    // Storage full or unavailable: the next start paints solid first.
  }
  return skin;
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
