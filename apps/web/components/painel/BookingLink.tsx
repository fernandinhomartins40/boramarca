'use client';
import { useState, type FormEvent } from 'react';
import { routes } from '@boramarca/shared';
import { useSession } from './PanelShell';
import { btnPrimary, card, errorText, useLoad } from './ui';
import { input } from '@/components/site/ui';

export function BookingLink() {
  const { api } = useSession();
  const settings = useLoad(() => api.call(routes.publicBooking.settings), []);
  const [slug, setSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const value = slug ?? settings.data?.slug ?? '';
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatus('');
    try {
      await api.call(routes.publicBooking.updateSettings, { body: { slug: value || null } });
      await settings.reload();
      setStatus(value ? 'Link salvo. Copie o endereço abaixo.' : 'Link público desativado.');
    } catch (e) {
      setStatus(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={`${card} mb-xl`}>
      <h2 className="text-title font-bold">Seu link de agendamento</h2>
      <p className="mt-sm text-text-muted">
        Escolha o endereço para seus clientes agendarem. Deixe vazio para desativar.
      </p>
      <form onSubmit={save} className="mt-lg flex flex-wrap items-end gap-lg">
        <label className="min-w-0 flex-1">
          Endereço
          <input
            className={input}
            value={value}
            disabled={settings.loading || busy}
            minLength={3}
            maxLength={80}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            placeholder="nome-do-seu-espaco"
            onChange={(e) => setSlug(e.target.value)}
          />
        </label>
        <button className={btnPrimary} disabled={settings.loading || busy}>
          Salvar link
        </button>
      </form>
      {settings.data?.slug && (
        <p className="mt-lg break-all">
          <a
            className="text-primary underline"
            href={`/${settings.data.slug}`}
            target="_blank"
            rel="noreferrer"
          >
            https://boramarca.com.br/{settings.data.slug}
          </a>
        </p>
      )}
      {(status || settings.error) && (
        <p className="mt-sm" role="status">
          {status || settings.error}
        </p>
      )}
    </section>
  );
}
