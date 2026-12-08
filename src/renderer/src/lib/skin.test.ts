import { describe, expect, it } from 'vitest';
import { applySkin, skinFor, skinHint } from './skin';

function memory(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) } as Storage;
}

describe('skin', () => {
  it('maps the style setting to the root skin', () => {
    expect(skinFor('solid')).toBe('a');
    expect(skinFor('glass')).toBe('g');
  });

  it('remembers the applied skin for the next start, solid by default', () => {
    const s = memory();
    expect(skinHint(s)).toBe('a');
    expect(applySkin('glass', s)).toBe('g');
    expect(skinHint(s)).toBe('g');
    applySkin('solid', s);
    expect(skinHint(s)).toBe('a');
  });

  it('falls back to solid when storage is unavailable or throws', () => {
    expect(skinHint(null)).toBe('a');
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } } as unknown as Storage;
    expect(skinHint(broken)).toBe('a');
    expect(applySkin('glass', broken)).toBe('g');
  });
});
