'use client';

import Link from 'next/link';

import { useState, type FormEvent } from 'react';
import { routes, type PublicBookingReceipt } from '@boramarca/shared';
import { callApi, toE164 } from '@/lib/api';
import { useLoad } from '@/components/painel/ui';
import { btn, container, input } from './ui';

const money = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Não foi possível concluir. Tente novamente.';

export function PublicBookingPage({ slug }: { slug: string }) {
  const r = routes.publicBooking;
  const path = (p: string) => p.replace(':slug', encodeURIComponent(slug));
  const profile = useLoad(() => callApi({ ...r.profile, path: path(r.profile.path) }), [slug]);
  const [professionalId, setProfessional] = useState('');
  const [serviceId, setService] = useState('');
  const [date, setDate] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [token, setToken] = useState('');
  const [code, setCode] = useState('');
  const [receipt, setReceipt] = useState<PublicBookingReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const slots = useLoad(async () => {
    if (!professionalId || !serviceId || !date) return null;
    const query = new URLSearchParams({ professionalId, serviceId, date });
    return callApi({ ...r.slots, path: `${path(r.slots.path)}?${query}` });
  }, [professionalId, serviceId, date]);
  const p = profile.data;
  const formatTime = (at: string) =>
    new Date(at).toLocaleString('pt-BR', {
      timeZone: p?.timezone,
      dateStyle: 'short',
      timeStyle: 'short',
    });
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (token) {
        const result = await callApi(
          { ...r.confirm, path: path(r.confirm.path) },
          { body: { token, code } },
        );
        setReceipt(result);
      } else {
        const result = await callApi(
          { ...r.request, path: path(r.request.path) },
          { body: { professionalId, serviceId, startsAt, name, phone: toE164(phone) } },
        );
        setToken(result.token);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (profile.loading)
    return (
      <main className={`${container} py-xxl`} aria-busy="true">
        Carregando agenda…
      </main>
    );
  if (profile.error || !p)
    return (
      <main className={`${container} py-xxl`}>
        <h1 className="text-heading font-bold">Agenda indisponível</h1>
        <p role="alert">{profile.error}</p>
        <button className={`${btn.base} ${btn.primary}`} onClick={() => void profile.reload()}>
          Tentar novamente
        </button>
      </main>
    );
  return (
    <main className={`${container} py-xxl`}>
      <div className="mx-auto max-w-xl rounded-lg border border-border bg-surface p-xl">
        <p className="text-body-small text-primary">Agendamento online</p>
        <h1 className="text-heading font-bold text-text">{p.name}</h1>
        <p className="mt-sm text-body-small text-text-muted">
          Horários no fuso {p.timezone}. Confirme seu telefone por SMS para reservar.
        </p>
        {receipt ? (
          <div role="status" className="mt-xl rounded-md bg-surface-alt p-lg">
            <h2 className="text-title font-bold">Horário agendado!</h2>
            <p>{formatTime(receipt.startsAt)}</p>
            <p>{money(receipt.priceCents)}</p>
            <p>Guarde esta confirmação. Para alterar ou cancelar, fale com o profissional.</p>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-xl grid gap-lg">
            {token ? (
              <>
                <p>
                  Enviamos um código SMS para {phone}. Ele vale por 10 minutos. O horário só fica
                  reservado após a confirmação.
                </p>
                <label>
                  Código de confirmação
                  <input
                    className={input}
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className={`${btn.base} ${btn.outline}`}
                  disabled={busy}
                  onClick={() => {
                    setToken('');
                    setCode('');
                    setStartsAt('');
                    setError('');
                    void slots.reload();
                  }}
                >
                  Escolher outro horário ou reenviar código
                </button>
              </>
            ) : (
              <>
                <label>
                  Profissional
                  <select
                    className={input}
                    required
                    value={professionalId}
                    onChange={(e) => {
                      setProfessional(e.target.value);
                      setService('');
                      setStartsAt('');
                    }}
                  >
                    <option value="">Escolha</option>
                    {p.professionals.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Serviço
                  <select
                    className={input}
                    required
                    disabled={!professionalId}
                    value={serviceId}
                    onChange={(e) => {
                      setService(e.target.value);
                      setStartsAt('');
                    }}
                  >
                    <option value="">Escolha</option>
                    {p.services
                      .filter((s) => s.professionalId === professionalId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {s.durationMin} min · {money(s.priceCents)}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Data
                  <input
                    className={input}
                    type="date"
                    required
                    value={date}
                    onChange={(e) => {
                      setDate(e.target.value);
                      setStartsAt('');
                    }}
                  />
                </label>
                {slots.loading && <p role="status">Buscando horários…</p>}
                {slots.error && <p role="alert">{slots.error}</p>}
                {slots.data && (
                  <label>
                    Horário
                    <select
                      className={input}
                      required
                      value={startsAt}
                      onChange={(e) => setStartsAt(e.target.value)}
                    >
                      <option value="">
                        {slots.data.slots.length ? 'Escolha' : 'Sem vagas nesta data'}
                      </option>
                      {slots.data.slots.map((s) => (
                        <option key={s.startsAt} value={s.startsAt}>
                          {formatTime(s.startsAt)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Seu nome
                  <input
                    className={input}
                    autoComplete="name"
                    maxLength={120}
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  Celular com DDD
                  <input
                    className={input}
                    type="tel"
                    autoComplete="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </label>
                <p className="text-body-small text-text-muted">
                  Usaremos seu nome e telefone para este agendamento.{' '}
                  <Link className="underline" href="/privacidade">
                    Política de privacidade
                  </Link>
                  .
                </p>
              </>
            )}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
            <button
              className={`${btn.base} ${btn.primary}`}
              disabled={busy || (!token && (!startsAt || slots.loading))}
            >
              {busy ? 'Aguarde…' : token ? 'Confirmar agendamento' : 'Receber código por SMS'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
