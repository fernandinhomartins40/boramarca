import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, professionals, salons } from './db/schema';
import { signFuse } from './modules/fuse-admin';
import { randomPhone, seedProfessional, testApp } from './test/helpers';

const KEY = 'k'.repeat(64);

describe('Fuse Admin v1 connector', () => {
  let app: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => {
    app = await testApp({ FUSE_ADMIN_KEY: KEY });
  });
  afterAll(() => app.close());

  const call = (
    method: 'GET' | 'POST',
    path: string,
    body?: object,
    key = KEY,
    ts = Date.now(),
  ) => {
    const payload = body ? JSON.stringify(body) : '';
    return app.inject({
      method,
      url: `/v1${path}`,
      ...(body && { payload }),
      headers: {
        ...(body && { 'content-type': 'application/json' }),
        'x-fuse-timestamp': String(ts),
        'x-fuse-signature': signFuse(key, String(ts), method, path, payload),
      },
    });
  };

  it('does not exist without a 32+ character key', async () => {
    const off = await testApp({ FUSE_ADMIN_KEY: 'short' });
    expect((await off.inject('/v1/fuse-admin/v1/health')).statusCode).toBe(404);
    await off.close();
  });

  it('requires a valid, fresh signature', async () => {
    const path = '/fuse-admin/v1/health';
    expect((await app.inject(`/v1${path}`)).statusCode).toBe(401);
    expect((await call('GET', path, undefined, 'x'.repeat(64))).statusCode).toBe(401);
    const old = await call('GET', path, undefined, KEY, Date.now() - 301_000);
    expect(old.statusCode).toBe(401);
    expect(old.json()).toEqual({ error: expect.any(String) });
    expect((await call('GET', path)).json()).toMatchObject({ ok: true, checks: { db: 'ok' } });
  });

  it('lists owners only, without sensitive fields', async () => {
    const pro = await seedProfessional(app.db);
    const name = `Dona ${randomUUID()}`;
    await app.db
      .update(professionals)
      .set({ name, passwordHash: 'x' })
      .where(eq(professionals.id, pro.professionalId));
    await app.db
      .insert(professionals)
      .values({ salonId: pro.salonId, role: 'professional', name, phone: randomPhone() });
    const r = (
      await call('GET', `/fuse-admin/v1/users?q=${encodeURIComponent(name)}&per_page=999`)
    ).json();
    expect(r.total).toBe(1);
    expect(r.users).toEqual([
      {
        id: pro.professionalId,
        name,
        email: null,
        phone: pro.phone,
        plan: 'essencial',
        status: 'active',
        created_at: expect.any(String),
      },
    ]);
    expect(
      (await call('GET', `/fuse-admin/v1/users/${pro.professionalId}`)).json().extra.team,
    ).toBe(2);
    expect((await call('GET', '/fuse-admin/v1/users/nope')).statusCode).toBe(404);
    const metrics = (await call('GET', '/fuse-admin/v1/metrics/summary')).json();
    expect(metrics.signups).toBeGreaterThan(0);
  });

  it('changes the plan with audit, unless the Asaas charges for it', async () => {
    const pro = await seedProfessional(app.db);
    const path = `/fuse-admin/v1/users/${pro.professionalId}/actions`;
    const who = { reason: 'suporte', actor: 'fuse' };
    const ok = await call('POST', path, { action: 'set_plan', plan: 'salao', ...who });
    expect(ok.json()).toMatchObject({ ok: true, user: { plan: 'salao' } });
    const [log] = await app.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.professionalId, pro.professionalId));
    expect(log).toMatchObject({ action: 'fuse-control.set_plan' });
    expect((await call('POST', path, { action: 'block', ...who })).statusCode).toBe(400);
    expect((await call('POST', path, { action: 'set_plan', plan: 'salao' })).statusCode).toBe(400);

    await app.db
      .update(salons)
      .set({
        asaasSubscriptionId: `sub_${randomUUID()}`,
        billingValueCents: 9900,
        billingCycle: 'monthly',
      })
      .where(eq(salons.id, pro.salonId));
    expect(
      (await call('POST', path, { action: 'set_plan', plan: 'essencial', ...who })).statusCode,
    ).toBe(400);
    const subs = (await call('GET', '/fuse-admin/v1/billing/subscriptions?status=active')).json()
      .subscriptions;
    expect(subs).toContainEqual(
      expect.objectContaining({
        user_id: pro.professionalId,
        amount_cents: 9900,
        interval: 'month',
      }),
    );
  });
});
