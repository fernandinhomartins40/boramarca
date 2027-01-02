'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { routes } from '@boramarca/shared';
import { input } from '@/components/site/ui';
import { ApiCallError } from '@/lib/api';
import { WEEK_ORDER, WEEKDAY_LONG, WEEKDAY_SHORT } from './format';
import { useSession } from './PanelShell';
import {
  initialServices,
  initialWeek,
  readSetup,
  saveSetup,
  type ServiceDraft,
  type WeekDraft,
} from './setup';
import { Async, btnOutline, btnPrimary, card, errorText, Icon, PageHeader, useLoad } from './ui';

/** Services and hours: second step of the web sign-up, before the WhatsApp. */
export function SetupPage() {
  const { api, me } = useSession();
  const state = useLoad(async () => {
    const [services, hours] = await Promise.all([
      api.call(routes.services.list),
      api.call(routes.workingHours.list),
    ]);
    return {
      services: initialServices(services.items, me.professional.professions),
      week: initialWeek(hours.items),
    };
  }, []);
  return (
    <>
      <PageHeader
        title="Seus serviços e horários"
        subtitle="Já deixamos uma sugestão pronta. Ajuste o que precisar; dá para mudar depois."
      />
      <Async state={state}>{(d) => <SetupForm services={d.services} week={d.week} />}</Async>
    </>
  );
}

function SetupForm(initial: { services: ServiceDraft[]; week: WeekDraft }) {
  const { api } = useSession();
  const router = useRouter();
  const [services, setServices] = useState(initial.services);
  const [week, setWeek] = useState(initial.week);
  const [removed, setRemoved] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const edit = (i: number, p: Partial<ServiceDraft>) =>
    setServices((list) => list.map((s, j) => (j === i ? { ...s, ...p } : s)));
  const remove = (i: number) => {
    const id = services[i]?.id;
    if (id) setRemoved((r) => [...r, id]);
    setServices((list) => list.filter((_, j) => j !== i));
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    const setup = readSetup(services, week);
    if ('error' in setup) return setError(setup.error ?? '');
    setBusy(true);
    setError('');
    try {
      await saveSetup(api, setup, removed, (i, id) => edit(i, { id }));
      router.push('/painel/whatsapp');
    } catch (err) {
      // Gone already (a retry after a partial save): nothing left to remove.
      if (err instanceof ApiCallError && err.status === 404) setRemoved([]);
      setError(errorText(err));
      setBusy(false);
    }
  }

  const time = (key: 'start' | 'end' | 'lunchStart' | 'lunchEnd', label: string) => (
    <label className="text-body-small font-semibold text-text">
      {label}
      <input
        type="time"
        className={input}
        value={week[key]}
        onChange={(e) => setWeek({ ...week, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <form onSubmit={save} noValidate className="max-w-3xl space-y-xl">
      <section className={`${card} p-lg md:p-xl`}>
        <h2 className="text-heading text-text">Serviços</h2>
        <ul className="mt-lg space-y-lg">
          {services.map((s, i) => (
            <li
              key={i}
              className="grid grid-cols-[1fr_1fr_auto] items-end gap-sm border-b border-border pb-lg last:border-0 last:pb-0 sm:grid-cols-[2fr_1fr_1fr_auto]"
            >
              <label className="col-span-3 text-body-small font-semibold text-text sm:col-span-1">
                Nome
                <input
                  className={input}
                  maxLength={80}
                  value={s.name}
                  onChange={(e) => edit(i, { name: e.target.value })}
                />
              </label>
              <label className="text-body-small font-semibold text-text">
                Minutos
                <input
                  className={input}
                  inputMode="numeric"
                  value={s.minutes}
                  onChange={(e) => edit(i, { minutes: e.target.value.replace(/\D/g, '') })}
                />
              </label>
              <label className="text-body-small font-semibold text-text">
                Preço (R$)
                <input
                  className={input}
                  inputMode="decimal"
                  value={s.price}
                  onChange={(e) => edit(i, { price: e.target.value })}
                />
              </label>
              <button
                type="button"
                aria-label={`Tirar ${s.name || 'serviço'}`}
                className="flex size-11 items-center justify-center rounded-md border border-border text-text-muted hover:text-danger focus-visible:outline-2 focus-visible:outline-primary"
                onClick={() => remove(i)}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={`${btnOutline} mt-lg`}
          onClick={() => setServices([...services, { name: '', minutes: '30', price: '' }])}
        >
          <Icon name="plus" /> Adicionar serviço
        </button>
      </section>

      <section className={`${card} space-y-lg p-lg md:p-xl`}>
        <h2 className="text-heading text-text">Quando você atende</h2>
        <div className="flex flex-wrap gap-sm" role="group" aria-label="Dias de atendimento">
          {WEEK_ORDER.map((d) => {
            const on = week.days.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={WEEKDAY_LONG[d]}
                onClick={() =>
                  setWeek({
                    ...week,
                    days: on ? week.days.filter((x) => x !== d) : [...week.days, d],
                  })
                }
                className={`min-h-11 min-w-14 rounded-pill border px-md text-body-small font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                  on
                    ? 'border-primary bg-primary text-on-primary'
                    : 'border-border bg-surface text-text'
                }`}
              >
                {WEEKDAY_SHORT[d]}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-md sm:grid-cols-4">
          {time('start', 'Começa')}
          {time('end', 'Termina')}
          {time('lunchStart', 'Almoço, das')}
          {time('lunchEnd', 'até')}
        </div>
        <p className="text-caption text-text-muted">Não para para almoçar? Deixe os dois vazios.</p>
      </section>

      {error && (
        <p role="alert" className="text-body text-danger">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className={`${btnPrimary} min-h-12 w-full sm:w-auto`}>
        {busy ? 'Salvando…' : 'Salvar e conectar o WhatsApp'}
      </button>
    </form>
  );
}
