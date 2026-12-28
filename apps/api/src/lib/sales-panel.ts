// Tells the Fuse Agência campaigns panel about sign-ups and first payments made through the SITE;
// the panel forwards them to Meta (Conversions API), hashed. docs/COBRANCA.md, "Origem do anúncio".
// Only accounts with `salons.ad_source` (web sign-up) are ever sent: never app sign-ups, never the
// professional's clients. Best effort: a failure is logged and never blocks sign-up or payment.
import type { Config } from '../config';
import type { Log } from './core';

export interface SalesEvent {
  event: 'cadastro' | 'compra';
  salonId: string;
  email: string | null;
  phone: string;
  valueCents?: number;
  adSource: { fbc?: string; campaign?: string };
}

export function createSalesPanel(
  config: Pick<Config, 'SALES_PANEL_URL' | 'SALES_PANEL_KEY' | 'PUBLIC_SITE_URL'>,
  log: Log,
  fetchImpl: typeof fetch = fetch,
  pauseMs = 5000,
) {
  return {
    async notify(e: SalesEvent): Promise<boolean> {
      if (!config.SALES_PANEL_KEY) return false;
      const body = JSON.stringify({
        origem: 'boramarca',
        evento: e.event,
        // One of each per salon: the panel drops repeats, so renewals do not count as new sales.
        event_id: `boramarca-${e.event}-${e.salonId}`,
        cliente_id: e.salonId,
        email: e.email ?? undefined,
        telefone: e.phone,
        valor: e.valueCents === undefined ? undefined : e.valueCents / 100,
        moeda: 'BRL',
        url: `${config.PUBLIC_SITE_URL}/cadastro`,
        fbc: e.adSource.fbc,
        campanha: e.adSource.campaign,
      });
      let error = '';
      for (let i = 0; i < 3; i++) {
        if (i) await new Promise((r) => setTimeout(r, pauseMs * i));
        try {
          const r = await fetchImpl(config.SALES_PANEL_URL, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${config.SALES_PANEL_KEY}`,
            },
            body,
            signal: AbortSignal.timeout(15_000),
          });
          if (r.ok) return true;
          error = `HTTP ${r.status}`;
          if (r.status < 500) break; // wrong data or key: trying again does not help
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
        }
      }
      log.warn(
        { event: e.event, salonId: e.salonId, error },
        'painel de vendas: evento não entregue',
      );
      return false;
    },
  };
}
export type SalesPanel = ReturnType<typeof createSalesPanel>;
