import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app';
import { appointments, salons } from '../../db/schema';
import { captureSender, randomPhone, seedProfessional, testConfig } from '../../test/helpers';

const sms = captureSender();
const app = await buildApp(testConfig(), {
  otpSender: sms.sender,
  now: () => new Date('2030-03-01T00:00:00Z'),
});
let pro: Awaited<ReturnType<typeof seedProfessional>>;
let other: Awaited<ReturnType<typeof seedProfessional>>;
const slug = `teste-${randomUUID()}`;
const base = `/v1/public/booking/${slug}`;
const at = (hour: string) => `2030-03-04T${hour}:00-03:00`;
let ip = 10;
const post = (path: string, payload: object) =>
  app.inject({ method: 'POST', url: `${base}/${path}`, payload, remoteAddress: `127.0.0.${ip++}` });
const input = (hour = '09:00') => ({
  professionalId: pro.professionalId,
  serviceId: pro.serviceId,
  startsAt: at(hour),
  name: 'Cliente do link',
  phone: randomPhone(),
});
async function challenge(hour: string) {
  const body = input(hour);
  const result = await post('request', body);
  expect(result.statusCode).toBe(200);
  return { ...result.json(), code: sms.codes.get(body.phone)!, body };
}
beforeAll(async () => {
  await app.ready();
  pro = await seedProfessional(app.db);
  other = await seedProfessional(app.db);
  await app.db.update(salons).set({ bookingSlug: slug }).where(eq(salons.id, pro.salonId));
});
afterAll(() => app.close());

describe('public booking', () => {
  it('limits public requests per IP and SMS resends per phone across IPs', async () => {
    const body = input('11:00');
    expect((await post('request', body)).statusCode).toBe(200);
    expect((await post('request', body)).statusCode).toBe(429);
    for (let i = 0; i < 6; i++) {
      const result = await app.inject({
        method: 'POST',
        url: `${base}/request`,
        payload: { ...input(), serviceId: other.serviceId },
        remoteAddress: '127.0.0.200',
      });
      expect(result.statusCode).toBe(i < 5 ? 400 : 429);
    }
  });
  it('lists only public catalog fields and uses agenda availability', async () => {
    const response = await app.inject(`${base}`);
    expect(response.statusCode).toBe(200);
    const data = response.json();
    expect(data.professionals).toEqual([{ id: pro.professionalId, name: 'Teste' }]);
    expect(JSON.stringify(data)).not.toContain(pro.phone);
    expect(data.services.map((s: { id: string }) => s.id)).toEqual([pro.serviceId]);
    const url = `${base}/slots?professionalId=${pro.professionalId}&serviceId=${pro.serviceId}&date=2030-03-04`;
    const slots = (await app.inject(url)).json().slots;
    expect(slots).toEqual(await app.agenda.findFreeSlots(pro.professionalId, '2030-03-04', 50));
  });
  it('rejects services and professionals from another salon, lunch and past dates', async () => {
    expect(
      (
        await post('request', {
          ...input(),
          professionalId: other.professionalId,
          serviceId: other.serviceId,
        })
      ).statusCode,
    ).toBe(404);
    expect((await post('request', { ...input(), serviceId: other.serviceId })).statusCode).toBe(
      400,
    );
    expect((await post('request', input('12:00'))).statusCode).toBe(409);
    expect(
      (await post('request', { ...input(), startsAt: '2029-01-01T09:00:00-03:00' })).statusCode,
    ).toBe(400);
  });
  it('requires a valid SMS code, creates a client booking in the regular agenda and consumes the code', async () => {
    const notify = vi.spyOn(app.messaging.outbox, 'enqueue');
    const c = await challenge('09:00');
    const wrong = c.code === '000000' ? '111111' : '000000';
    expect((await post('confirm', { token: c.token, code: wrong })).statusCode).toBe(400);
    const response = await post('confirm', { token: c.token, code: c.code });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ priceCents: 15000 });
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        professionalId: pro.professionalId,
        purpose: 'notice',
        author: 'professional',
      }),
    );
    notify.mockRestore();
    const day = await app.agenda.getDay(pro.professionalId, '2030-03-04');
    expect(
      day.appointments.some((a) => a.id === response.json().id && a.clientName === c.body.name),
    ).toBe(true);
    expect((await post('confirm', { token: c.token, code: c.code })).statusCode).toBe(400);
  });
  it('two public bookings cannot take the same slot (real Postgres exclusion constraint)', async () => {
    const [a, b] = await Promise.all([challenge('14:00'), challenge('14:00')]);
    const results = await Promise.all([
      post('confirm', { token: a.token, code: a.code }),
      post('confirm', { token: b.token, code: b.code }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const rows = await app.db
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.professionalId, pro.professionalId),
          eq(appointments.startsAt, new Date(at('14:00'))),
        ),
      );
    expect(rows).toHaveLength(1);
  });
  it('cannot reuse the same challenge concurrently', async () => {
    const c = await challenge('16:00');
    const responses = await Promise.all([
      post('confirm', { token: c.token, code: c.code }),
      post('confirm', { token: c.token, code: c.code }),
    ]);
    expect(responses.filter((r) => r.statusCode === 200)).toHaveLength(1);
  });
  it('limits code attempts and expires challenges', async () => {
    // New IP avoids consuming the previous tests\' request quota.
    const body = input('10:00');
    const response = await app.inject({
      method: 'POST',
      url: `${base}/request`,
      payload: body,
      remoteAddress: '127.0.0.2',
    });
    expect(response.statusCode).toBe(200);
    const { token } = response.json();
    const correct = sms.codes.get(body.phone)!;
    const wrong = correct === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({
        method: 'POST',
        url: `${base}/confirm`,
        payload: { token, code: wrong },
        remoteAddress: '127.0.0.3',
      });
      expect(r.statusCode).toBe(400);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${base}/confirm`,
          payload: { token, code: correct },
          remoteAddress: '127.0.0.4',
        })
      ).statusCode,
    ).toBe(400);
    await app.redis.del(`public-booking:${slug}:${token}`);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${base}/confirm`,
          payload: { token, code: correct },
          remoteAddress: '127.0.0.4',
        })
      ).statusCode,
    ).toBe(400);
  });
  it('requires owner authentication for link settings and rejects reserved/duplicate slugs', async () => {
    expect((await app.inject('/v1/salon/booking-link')).statusCode).toBe(401);
    const memberTokens = app.issueTokens({
      professionalId: other.professionalId,
      salonId: other.salonId,
      role: 'professional',
    });
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/v1/salon/booking-link',
          headers: { authorization: `Bearer ${memberTokens.accessToken}` },
          payload: { slug: 'nao-autorizado' },
        })
      ).statusCode,
    ).toBe(403);
    const tokens = app.issueTokens({
      professionalId: other.professionalId,
      salonId: other.salonId,
      role: 'owner',
    });
    const put = (value: string | null) =>
      app.inject({
        method: 'PUT',
        url: '/v1/salon/booking-link',
        headers: { authorization: `Bearer ${tokens.accessToken}` },
        payload: { slug: value },
      });
    expect((await put('cadastro')).statusCode).toBe(400);
    expect((await put(slug)).statusCode).toBe(409);
    expect((await put(`outro-${randomUUID()}`)).statusCode).toBe(200);
    expect((await put(null)).statusCode).toBe(200);
  });
  it('does not confirm a challenge after the owner disables the public link', async () => {
    const c = await challenge('17:00');
    await app.db.update(salons).set({ bookingSlug: null }).where(eq(salons.id, pro.salonId));
    try {
      expect((await post('confirm', { token: c.token, code: c.code })).statusCode).toBe(404);
      const day = await app.agenda.getDay(pro.professionalId, '2030-03-04');
      expect(
        day.appointments.some(
          (a) => a.clientName === c.body.name && a.startsAt === new Date(at('17:00')).toISOString(),
        ),
      ).toBe(false);
    } finally {
      await app.db.update(salons).set({ bookingSlug: slug }).where(eq(salons.id, pro.salonId));
    }
  });
});
