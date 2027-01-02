import {
  routes,
  ServiceCreate,
  SUGGESTED_SERVICES,
  WorkingHoursReplaceBody,
  type Profession,
  type Service,
  type WorkingHours,
} from '@boramarca/shared';
import type { PanelClient } from './client';

/** Services and hours of the web sign-up (same questions and defaults as the app's). */

export interface ServiceDraft {
  /** Already saved: only changed, never created twice. */
  id?: string;
  name: string;
  minutes: string;
  /** Reais as typed: "40" or "40,50". */
  price: string;
}
export interface WeekDraft {
  days: number[];
  start: string;
  end: string;
  lunchStart: string;
  lunchEnd: string;
}
export const DEFAULT_WEEK: WeekDraft = {
  days: [1, 2, 3, 4, 5],
  start: '09:00',
  end: '19:00',
  lunchStart: '12:00',
  lunchEnd: '13:00',
};

/** "40", "40,5", "R$ 1.200,00" → cents; null when it is not a price. */
export function parsePrice(text: string): number | null {
  const clean = text.replace(/R\$|\s|\./g, '').replace(',', '.');
  return /^\d+(\.\d{0,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : null;
}
const reais = (cents: number) =>
  cents % 100 ? (cents / 100).toFixed(2).replace('.', ',') : String(cents / 100);

export function initialServices(saved: Service[], professions: Profession[]): ServiceDraft[] {
  const seen = new Set<string>();
  const from = saved.length
    ? saved
    : professions
        .flatMap((p) => SUGGESTED_SERVICES[p])
        .filter((s) => !seen.has(s.name) && seen.add(s.name));
  return from.map((s) => ({
    ...('id' in s && { id: s.id as string }),
    name: s.name,
    minutes: String(s.durationMin),
    price: reais(s.priceCents),
  }));
}

export function initialWeek(saved: WorkingHours[]): WeekDraft {
  const first = saved[0];
  if (!first) return DEFAULT_WEEK;
  return {
    days: saved.map((h) => h.weekday),
    start: first.start,
    end: first.end,
    lunchStart: first.lunchStart ?? '',
    lunchEnd: first.lunchEnd ?? '',
  };
}

/** What goes to the API, or the first problem in pt-BR. */
export function readSetup(services: ServiceDraft[], week: WeekDraft) {
  const rows: { id?: string; body: ServiceCreate }[] = [];
  for (const s of services) {
    const priceCents = parsePrice(s.price);
    if (priceCents === null) return { error: `Confira o preço de "${s.name || 'serviço'}".` };
    const body = ServiceCreate.safeParse({
      name: s.name,
      durationMin: Number(s.minutes),
      priceCents,
      position: rows.length,
    });
    if (!body.success)
      return {
        error: s.name.trim()
          ? `Confira a duração de "${s.name}" (de 5 a 720 minutos).`
          : 'Todo serviço precisa de um nome.',
      };
    rows.push({ id: s.id, body: body.data });
  }
  if (!rows.length) return { error: 'Coloque pelo menos um serviço.' };
  if (!week.days.length) return { error: 'Escolha pelo menos um dia de atendimento.' };
  const lunch = !!(week.lunchStart || week.lunchEnd);
  const hours = WorkingHoursReplaceBody.safeParse({
    items: [...week.days].sort().map((weekday) => ({
      weekday,
      start: week.start,
      end: week.end,
      lunchStart: lunch ? week.lunchStart : null,
      lunchEnd: lunch ? week.lunchEnd : null,
    })),
  });
  if (!hours.success) return { error: hours.error.issues[0]?.message ?? 'Confira os horários.' };
  return { services: rows, hours: hours.data };
}

/** Saves in steps; `onSaved` gives each new id back, so a retry never duplicates a service. */
export async function saveSetup(
  api: Pick<PanelClient, 'call'>,
  setup: { services: { id?: string; body: ServiceCreate }[]; hours: WorkingHoursReplaceBody },
  removedIds: string[],
  onSaved: (index: number, id: string) => void,
) {
  await api.call(routes.workingHours.replace, { body: setup.hours });
  for (const [i, s] of setup.services.entries()) {
    if (s.id) await api.call(routes.services.update, { params: { id: s.id }, body: s.body });
    else onSaved(i, (await api.call(routes.services.create, { body: s.body })).id);
  }
  for (const id of removedIds) await api.call(routes.services.remove, { params: { id } });
}
