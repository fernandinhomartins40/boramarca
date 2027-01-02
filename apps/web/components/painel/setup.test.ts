import { expect, it } from 'vitest';
import { routes } from '@boramarca/shared';
import type { PanelClient } from './client';
import { DEFAULT_WEEK, initialServices, parsePrice, readSetup, saveSetup } from './setup';

it('suggests the services of the profession, without repeated names', () => {
  const s = initialServices([], ['barbeiro', 'barbeiro']);
  expect(s[0]).toEqual({ name: 'Corte', minutes: '30', price: '40' });
  expect(new Set(s.map((x) => x.name)).size).toBe(s.length);
});

it('reads prices as people type them', () => {
  expect(['40', '40,5', 'R$ 1.200,00', '', 'dez'].map(parsePrice)).toEqual([
    4000,
    4050,
    120_000,
    null,
    null,
  ]);
});

it('says in pt-BR what is missing', () => {
  const ok = { name: 'Corte', minutes: '30', price: '40' };
  const error = (s: (typeof ok)[], w = DEFAULT_WEEK) => {
    const r = readSetup(s, w);
    return 'error' in r ? r.error : undefined;
  };
  expect(error([ok])).toBeUndefined();
  expect(error([])).toMatch(/pelo menos um serviço/);
  expect(error([{ ...ok, name: ' ' }])).toMatch(/nome/);
  expect(error([{ ...ok, minutes: '1' }])).toMatch(/duração/);
  expect(error([{ ...ok, price: 'x' }])).toMatch(/preço/);
  expect(error([ok], { ...DEFAULT_WEEK, days: [] })).toMatch(/dia/);
  expect(error([ok], { ...DEFAULT_WEEK, end: '08:00' })).toBeTruthy();
  expect(error([ok], { ...DEFAULT_WEEK, lunchStart: '', lunchEnd: '' })).toBeUndefined();
});

it('a retry after a failure updates what was saved instead of creating it again', async () => {
  const calls: string[] = [];
  let failAt = 3;
  const api = {
    call: async (route: { method: string; path: string }) => {
      calls.push(`${route.method} ${route.path}`);
      if (calls.length === failAt) throw new Error('down');
      return { id: `id-${calls.length}` };
    },
  } as unknown as PanelClient;
  const drafts: { id?: string; name: string; minutes: string; price: string }[] = [
    { name: 'A', minutes: '30', price: '10' },
    { name: 'B', minutes: '30', price: '10' },
  ];
  const save = () => {
    const r = readSetup(drafts, DEFAULT_WEEK);
    if ('error' in r) throw new Error(r.error);
    return saveSetup(api, r, [], (i, id) => (drafts[i]!.id = id));
  };
  await expect(save()).rejects.toThrow('down');
  failAt = 0;
  calls.length = 0;
  await save();
  expect(calls).toEqual([
    `PUT ${routes.workingHours.replace.path}`,
    `${routes.services.update.method} ${routes.services.update.path}`,
    `POST ${routes.services.create.path}`,
  ]);
});
