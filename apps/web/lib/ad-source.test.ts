import { beforeEach, expect, it, vi } from 'vitest';
import { readAdSource, saveAdSource } from './ad-source';

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  });
});

it('keeps the ad for 28 days and ignores links without one', () => {
  saveAdSource('?fbclid=abc&utm_campaign=123', 1000);
  saveAdSource('?x=1', 2000);
  expect(readAdSource(3000)).toEqual({ fbc: 'fb.1.1000.abc', campaign: '123' });
  expect(readAdSource(1000 + 29 * 86_400_000)).toEqual({});
});

it('never breaks the sign-up when storage is blocked', () => {
  vi.stubGlobal('localStorage', undefined);
  expect(() => saveAdSource('?fbclid=abc')).not.toThrow();
  expect(readAdSource()).toEqual({});
});
