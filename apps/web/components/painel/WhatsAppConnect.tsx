'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { routes, type WhatsAppStatusResponse } from '@boramarca/shared';
import { Field, describe } from '@/components/site/Field';
import { input } from '@/components/site/ui';
import { toE164 } from '@/lib/api';
import type { PanelClient } from './client';
import { formatPhone } from './format';
import {
  btnOutline,
  btnPrimary,
  card,
  ErrorBox,
  errorText,
  Icon,
  Loading,
  type IconName,
} from './ui';

const POLL_MS = 2000;
type Method = 'code' | 'qr';
interface Code {
  value: string;
  expiresAt: number;
}

/** Seconds until `at`, updated every second. */
function useSecondsLeft(at: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!at) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [at]);
  return at ? Math.max(0, Math.ceil((at - now) / 1000)) : 0;
}
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** A phone browser can only use the code (nobody scans their own screen); a computer, the QR. */
const defaultMethod = (): Method =>
  typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches ? 'code' : 'qr';

/**
 * Connects the professional's WhatsApp: risk notice → code (same phone) or QR (computer) → ready.
 * The engine and the AI run on our server, so this page can be closed afterwards.
 */
export function WhatsAppConnect({
  api,
  phone: accountPhone,
  onConnected,
  done,
}: {
  api: PanelClient;
  phone: string;
  onConnected?: () => void;
  /** Shown under "Pronto!" (e.g. the way back to the app). */
  done?: ReactNode;
}) {
  const [status, setStatus] = useState<WhatsAppStatusResponse>();
  const [loadError, setLoadError] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [method, setMethod] = useState<Method>(defaultMethod);
  const [phone, setPhone] = useState(() => formatPhone(accountPhone));
  const [code, setCode] = useState<Code>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const left = useSecondsLeft(code?.expiresAt);
  const told = useRef(false);

  const seen = (s: WhatsAppStatusResponse) => {
    setStatus(s);
    if (s.status !== 'connected') return;
    setCode(undefined);
    if (!told.current) onConnected?.();
    told.current = true;
  };

  async function load() {
    setLoadError('');
    try {
      seen(await api.call(routes.whatsapp.status));
    } catch (e) {
      setLoadError(errorText(e));
    }
  }
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** `renew`: a new QR for the connection already open. */
  async function generate(renew = false) {
    const number = toE164(phone);
    if (method === 'code' && !/^\+55[1-9]\d9?\d{8}$/.test(number))
      return setError('Confira o número, com DDD.');
    setBusy(true);
    setError('');
    try {
      if (!renew)
        await api.call(routes.whatsapp.createSession, {
          body: { riskAccepted: true, ...(method === 'code' && { phone: number }) },
        });
      if (method === 'code') {
        const r = await api.call(routes.whatsapp.pairingCode, { query: { phone: number } });
        setCode({ value: r.code, expiresAt: Date.parse(r.expiresAt) });
      } else {
        const r = await api.call(routes.whatsapp.qr);
        setCode({ value: r.qr, expiresAt: Date.parse(r.expiresAt) });
      }
    } catch (e) {
      // It may have connected between two looks at the status.
      const s = await api.call(routes.whatsapp.status).catch(() => undefined);
      if (s?.status === 'connected') return seen(s);
      setCode(undefined);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  // The QR renews itself; the code waits for a tap (the person may be typing it).
  const qrDue = method === 'qr' && !!code && left === 0 && !busy;
  useEffect(() => {
    if (!qrDue) return;
    const t = setTimeout(() => void generate(true), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrDue]);

  // While a code is on screen, looks at the status until the phone pairs.
  const waiting = !!code;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(async () => {
      const s = await api.call(routes.whatsapp.status).catch(() => undefined);
      if (s) seen(s);
    }, POLL_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  async function disconnect() {
    if (!window.confirm('Desconectar? A IA para de responder até você conectar de novo.')) return;
    setBusy(true);
    try {
      await api.call(routes.whatsapp.deleteSession);
      told.current = false;
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const change = (m: Method) => {
    setMethod(m);
    setCode(undefined);
    setError('');
  };

  if (!status)
    return loadError ? (
      <ErrorBox message={loadError} onRetry={() => void load()} />
    ) : (
      <Loading label="Vendo a conexão…" />
    );

  if (status.status === 'connected')
    return (
      <section className={`${card} p-xl text-center md:p-xxl`} aria-live="polite">
        <span className="mx-auto flex size-14 items-center justify-center rounded-pill bg-accent text-on-accent">
          <Icon name="check" className="size-7" />
        </span>
        <h2 className="mt-lg text-title text-text">Pronto! WhatsApp conectado.</h2>
        <p className="mt-sm text-body text-text">
          {status.phone ? formatPhone(status.phone) : status.profileName}
        </p>
        <p className="mt-sm text-body-small text-text-muted">
          Funciona sozinho daqui para a frente, mesmo com esta página e o app fechados.
        </p>
        <div className="mt-xl flex flex-wrap justify-center gap-md">
          {done}
          <button
            type="button"
            className={btnOutline}
            disabled={busy}
            onClick={() => void disconnect()}
          >
            Desconectar
          </button>
        </div>
        {error && (
          <p role="alert" className="mt-md text-body-small text-danger">
            {error}
          </p>
        )}
      </section>
    );

  if (code && status.status === 'connecting')
    return (
      <section className={card}>
        <Loading label="Conectando… Deixe o WhatsApp aberto por alguns segundos." />
      </section>
    );

  if (code)
    return (
      <section className={`${card} space-y-xl p-xl md:p-xxl`}>
        {method === 'code' ? (
          <div className="text-center">
            <h2 className="text-heading text-text">Seu código</h2>
            <p
              aria-label={`Código ${code.value.split('').join(' ')}`}
              className={`mt-md rounded-lg bg-surface-alt px-md py-xl font-mono text-display font-bold tracking-[0.2em] text-text select-all ${left ? '' : 'opacity-40'}`}
            >
              {code.value.slice(0, 4)}-{code.value.slice(4)}
            </p>
            <p role="status" className="mt-md text-body-small text-text-muted">
              {left ? `Vale por mais ${clock(left)}` : 'O código venceu.'}
            </p>
            <div className="mt-lg flex flex-wrap justify-center gap-md">
              {left ? (
                <>
                  <CopyButton text={code.value} />
                  <a href="whatsapp://" className={btnPrimary}>
                    <Icon name="chat" /> Abrir o WhatsApp
                  </a>
                </>
              ) : (
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={busy}
                  onClick={() => void generate()}
                >
                  {busy ? 'Gerando…' : 'Gerar outro código'}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="text-center">
            <h2 className="text-heading text-text">Aponte a câmera do WhatsApp</h2>
            {/* Scanners need dark on light, in the dark theme too. */}
            <div className="mx-auto mt-lg w-fit rounded-lg border border-border bg-brand-branco p-lg">
              <QRCodeSVG
                value={code.value}
                size={240}
                title="QR Code para conectar o WhatsApp"
                className={left ? '' : 'opacity-20'}
              />
            </div>
          </div>
        )}
        <Steps
          items={[
            'Abra o WhatsApp no celular e toque em ⋮ (Android) ou Configurações (iPhone).',
            'Toque em Aparelhos conectados e em Conectar um aparelho.',
            method === 'code'
              ? 'Toque em Conectar com número de telefone e digite o código.'
              : 'Aponte a câmera para o QR Code desta tela.',
          ]}
        />
        <button
          type="button"
          className="w-full text-body-small font-semibold text-primary-text hover:underline"
          onClick={() => setCode(undefined)}
        >
          Voltar
        </button>
      </section>
    );

  return (
    <form
      className={`${card} space-y-xl p-xl md:p-xxl`}
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void generate();
      }}
    >
      <ul className="space-y-md text-body text-text">
        <Point icon="chat">A IA só responde quem te mandou mensagem.</Point>
        <Point icon="check">Nunca mandamos mensagem em massa.</Point>
        <Point icon="clock">Você pausa ou desconecta quando quiser.</Point>
      </ul>

      <fieldset>
        <legend className="text-body-small font-semibold text-text">Como conectar</legend>
        <div className="mt-sm grid gap-sm sm:grid-cols-2">
          <MethodButton
            active={method === 'code'}
            icon="phone"
            title="Com um código"
            hint="O WhatsApp está neste celular"
            onClick={() => change('code')}
          />
          <MethodButton
            active={method === 'qr'}
            icon="more"
            title="Com QR Code"
            hint="O WhatsApp está em outro celular"
            onClick={() => change('qr')}
          />
        </div>
      </fieldset>

      {method === 'code' && (
        <Field id="wa-phone" label="Número do WhatsApp que seus clientes usam">
          <input
            {...describe('wa-phone')}
            className={input}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="(11) 91234-5678"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
      )}

      <div className="rounded-md bg-surface-alt p-lg text-body-small text-text">
        <p>
          Esta conexão funciona como o WhatsApp Web e não é a API oficial do WhatsApp. Usamos
          limites para proteger seu número, mas existe um risco pequeno de o WhatsApp bloqueá-lo.
        </p>
        <label className="mt-md flex min-h-11 cursor-pointer items-center gap-md font-semibold">
          <input
            type="checkbox"
            className="size-5 accent-primary"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
          />
          Entendi e quero conectar
        </label>
      </div>

      {error && (
        <p role="alert" className="text-body-small text-danger">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={!accepted || busy}
        className={`${btnPrimary} min-h-12 w-full`}
      >
        {busy ? 'Preparando…' : method === 'code' ? 'Gerar código' : 'Mostrar QR Code'}
      </button>
    </form>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={btnOutline}
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => undefined, // blocked: the code can still be selected
        )
      }
    >
      {copied ? 'Copiado' : 'Copiar'}
    </button>
  );
}

function Point({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <li className="flex items-center gap-md">
      <Icon name={icon} className="size-5 text-primary-text" /> {children}
    </li>
  );
}

function MethodButton({
  active,
  icon,
  title,
  hint,
  onClick,
}: {
  active: boolean;
  icon: IconName;
  title: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex min-h-16 items-center gap-md rounded-md border px-lg py-md text-left focus-visible:outline-2 focus-visible:outline-primary ${
        active ? 'border-primary bg-surface-alt' : 'border-border bg-surface'
      }`}
    >
      <Icon name={icon} className="size-6 text-primary-text" />
      <span>
        <span className="block text-body font-semibold text-text">{title}</span>
        <span className="block text-body-small text-text-muted">{hint}</span>
      </span>
    </button>
  );
}

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="space-y-md">
      {items.map((text, i) => (
        <li key={text} className="flex items-center gap-md text-body text-text">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-pill bg-surface-alt text-body-small font-bold text-primary-text">
            {i + 1}
          </span>
          {text}
        </li>
      ))}
    </ol>
  );
}
