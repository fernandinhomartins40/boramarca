// Only web sign-ups (adSource) reach the campaigns panel: sign-up and first payment.
import { randomInt } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { FakeLlm } from '@boramarca/ia';
import { buildApp } from './app';
import { professionals, salons } from './db/schema';
import type { Mail } from './lib/mail/mailer';
import { createSalesPanel } from './lib/sales-panel';
import { FakePush } from './modules/devices/push';
import { waitFor } from './test/connected';
import { testConfig, testGateway } from './test/helpers';

vi.setConfig({ testTimeout: 120_000 });

const TOKEN = 'w'.repeat(40);
const KEY = 'chave-de-teste';
const mails: Mail[] = [];
const got: { auth?: string; body: Record<string, unknown> }[] = [];
const salesFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  got.push({
    auth: (init?.headers as Record<string, string>).authorization,
    body: JSON.parse(String(init?.body)) as Record<string, unknown>,
  });
  return new Response('{"ok":true}');
}) as typeof fetch;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  app = await buildApp(testConfig({ SALES_PANEL_KEY: KEY, ASAAS_WEBHOOK_TOKEN: TOKEN }), {
    gateway: testGateway(),
    llm: new FakeLlm(),
    push: new FakePush(),
    mailTransport: { deliver: async (m) => void mails.push(m) },
    salesFetch,
  });
});
afterAll(() => app.close());

async function signUp(over: object = {}) {
  const phone = `+55119${String(randomInt(0, 1e8)).padStart(8, '0')}`;
  const email = `nova${randomInt(1e9)}@exemplo.com`;
  const post = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url: `/v1${url}`,
      payload,
      remoteAddress: `10.8.${randomInt(255)}.${randomInt(255)}`,
    });
  const r = await post('/auth/signup/request', {
    name: 'Joana Lima',
    salonName: 'Studio Joana',
    profession: 'manicure',
    phone,
    email,
    ...over,
  });
  expect(r.statusCode, r.body).toBe(200);
  const v = await post('/auth/signup/verify', { email, code: '123456' });
  expect(v.statusCode, v.body).toBe(200);
  const [p] = await app.db.select().from(professionals).where(eq(professionals.phone, phone));
  return { phone, email, salonId: p!.salonId };
}

async function pay(salonId: string, event = 'PAYMENT_CONFIRMED') {
  const ids = { asaasCustomerId: `cus_${salonId}`, asaasSubscriptionId: `sub_${salonId}` };
  await app.db.update(salons).set(ids).where(eq(salons.id, salonId));
  const r = await app.inject({
    method: 'POST',
    url: '/v1/webhooks/asaas',
    headers: { 'asaas-access-token': TOKEN },
    payload: {
      id: `evt_${randomInt(1e12)}`,
      event,
      payment: {
        id: `pay_${salonId}`,
        customer: ids.asaasCustomerId,
        subscription: ids.asaasSubscriptionId,
        value: 49,
        dueDate: '2030-03-27',
        status: 'CONFIRMED',
      },
    },
  });
  expect(r.json()).toEqual({ received: true });
}
const of = (salonId: string) => got.filter((g) => g.body.cliente_id === salonId);

it('web sign-up and payment reach the panel, with the ad and nothing about the profession', async () => {
  const s = await signUp({ adSource: { fbc: 'fb.1.1.abc', campaign: '123' } });
  await waitFor(() => of(s.salonId)[0]);
  expect(of(s.salonId)).toEqual([
    {
      auth: `Bearer ${KEY}`,
      body: {
        origem: 'boramarca',
        evento: 'cadastro',
        event_id: `boramarca-cadastro-${s.salonId}`,
        cliente_id: s.salonId,
        email: s.email,
        telefone: s.phone,
        moeda: 'BRL',
        url: 'https://boramarca.com.br/cadastro',
        fbc: 'fb.1.1.abc',
        campanha: '123',
      },
    },
  ]);
  await pay(s.salonId);
  const buy = await waitFor(() => of(s.salonId)[1]);
  expect(buy.body).toMatchObject({
    evento: 'compra',
    event_id: `boramarca-compra-${s.salonId}`,
    valor: 49,
    campanha: '123',
  });
});

it('a web sign-up without an ad is sent too; an overdue charge is not a sale', async () => {
  const s = await signUp({ adSource: {} });
  await waitFor(() => of(s.salonId)[0]);
  await pay(s.salonId, 'PAYMENT_OVERDUE');
  await new Promise((r) => setTimeout(r, 200));
  expect(of(s.salonId)).toHaveLength(1);
});

it('an app sign-up (no adSource) is never sent, not even when it pays', async () => {
  const s = await signUp();
  await pay(s.salonId);
  await new Promise((r) => setTimeout(r, 300));
  expect(of(s.salonId)).toHaveLength(0);
});

it('retries a panel failure, gives up on a refusal, and is silent without the key', async () => {
  const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const cfg = {
    SALES_PANEL_URL: 'https://painel.test/evento',
    SALES_PANEL_KEY: KEY as string | undefined,
    PUBLIC_SITE_URL: 'https://boramarca.com.br',
  };
  const e = { event: 'cadastro', salonId: 's', email: null, phone: '+55', adSource: {} } as const;
  const answers = (...status: number[]) =>
    vi.fn(async () => new Response('', { status: status.shift() }));
  const flaky = answers(500, 200);
  expect(await createSalesPanel(cfg, log, flaky, 0).notify(e)).toBe(true);
  expect(flaky).toHaveBeenCalledTimes(2);
  const refused = answers(401);
  expect(await createSalesPanel(cfg, log, refused, 0).notify(e)).toBe(false);
  expect(refused).toHaveBeenCalledTimes(1);
  expect(log.warn).toHaveBeenCalledTimes(1);
  const never = answers();
  expect(await createSalesPanel({ ...cfg, SALES_PANEL_KEY: undefined }, log, never).notify(e)).toBe(
    false,
  );
  expect(never).not.toHaveBeenCalled();
});
