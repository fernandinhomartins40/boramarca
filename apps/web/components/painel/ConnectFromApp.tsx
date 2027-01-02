'use client';

import { useEffect, useMemo, useState } from 'react';
import { routes } from '@boramarca/shared';
import { Logo } from '@/components/site/Logo';
import { createClient, tabStore } from './client';
import { btnPrimary, ErrorBox, errorText, Loading } from './ui';
import { WhatsAppConnect } from './WhatsAppConnect';

type State =
  { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; phone: string };

const OPEN_FROM_APP = 'Abra esta página pelo app Bora Marca, no botão Conectar o WhatsApp.';

/** One-time code in `#c=…`; removed from the address bar (and the history) as soon as it is read. */
function takeCode(): string | null {
  const code = new URLSearchParams(window.location.hash.slice(1)).get('c');
  if (code) window.history.replaceState(null, '', window.location.pathname);
  return code;
}

/** `/conectar`: the page the app opens, already logged in, to connect the WhatsApp. */
export function ConnectFromApp() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const api = useMemo(
    () =>
      createClient(tabStore, {
        onExpired: () => setState({ kind: 'error', message: OPEN_FROM_APP }),
      }),
    [],
  );

  useEffect(() => {
    void (async () => {
      try {
        const code = takeCode();
        if (code) tabStore.set(await api.call(routes.auth.webLinkExchange, { body: { code } }));
        if (!tabStore.get()) return setState({ kind: 'error', message: OPEN_FROM_APP });
        const me = await api.call(routes.auth.me);
        setState({ kind: 'ready', phone: me.professional.phone });
      } catch (e) {
        setState({ kind: 'error', message: errorText(e) });
      }
    })();
  }, [api]);

  return (
    <main className="mx-auto min-h-dvh max-w-xl px-lg py-xl">
      <Logo className="h-8 w-auto" />
      <h1 className="mt-xl mb-lg text-title text-text">Conectar o WhatsApp</h1>
      {state.kind === 'loading' && <Loading label="Abrindo…" />}
      {state.kind === 'error' && <ErrorBox message={state.message} />}
      {state.kind === 'ready' && (
        <WhatsAppConnect
          api={api}
          phone={state.phone}
          done={
            <a href="boramarca://whatsapp" className={btnPrimary}>
              Voltar para o app
            </a>
          }
        />
      )}
    </main>
  );
}
