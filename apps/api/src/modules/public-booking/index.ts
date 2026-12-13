import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { routes, type PublicBookingRequest } from '@boramarca/shared';
import { professionals, salons, services } from '../../db/schema';
import { AppError, notFound, pgCode, PG_UNIQUE } from '../../lib/errors';
import { route } from '../../lib/route';
import { addDays, todayIn, utcToZoned } from '../../lib/time';

const TTL = 600;
// Static site routes must never be claimed as a salon URL.
const RESERVED = new Set([
  'painel',
  'cadastro',
  'email-confirmado',
  'contato',
  'privacidade',
  'termos',
  'excluir-conta',
  'api',
  'entrar',
  'marca',
  'planos',
]);

const publicBooking: FastifyPluginAsync = async (app) => {
  const r = routes.publicBooking;
  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });
  const digest = (value: string) =>
    createHmac('sha256', app.config.JWT_ACCESS_SECRET).update(value).digest('hex');
  const key = (slug: string, token: string) => `public-booking:${slug}:${token}`;
  const invalid = () =>
    new AppError(400, 'INVALID_BOOKING_CODE', 'Código inválido ou vencido. Peça outro código.');

  async function salon(slug: string) {
    const [s] = await app.db.select().from(salons).where(eq(salons.bookingSlug, slug));
    if (!s) throw notFound('Agenda pública');
    return s;
  }
  async function professional(slug: string, id: string) {
    const s = await salon(slug);
    const [p] = await app.db
      .select()
      .from(professionals)
      .where(and(eq(professionals.id, id), eq(professionals.salonId, s.id)));
    if (!p || !p.joinedAt) throw notFound('Profissional');
    return { s, p };
  }
  async function duration(slug: string, professionalId: string, serviceId: string) {
    const { s } = await professional(slug, professionalId);
    const durationMin = await app.agenda.servicesDuration(professionalId, [serviceId]);
    return { s, durationMin };
  }
  function checkDate(date: string, timezone: string) {
    const today = todayIn(timezone, app.now());
    if (date < today || date > addDays(today, 90))
      throw new AppError(400, 'BOOKING_DATE_RANGE', 'Escolha uma data nos próximos 90 dias.');
  }

  route(app, r.settings, async (req) => {
    const [s] = await app.db
      .select({ slug: salons.bookingSlug })
      .from(salons)
      .where(eq(salons.id, req.scope.salonId));
    return s!;
  });
  route(app, r.updateSettings, async (req) => {
    if (req.body.slug && RESERVED.has(req.body.slug))
      throw new AppError(400, 'RESERVED_SLUG', 'Esse endereço está reservado. Escolha outro.');
    try {
      const [s] = await app.db
        .update(salons)
        .set({ bookingSlug: req.body.slug })
        .where(eq(salons.id, req.scope.salonId))
        .returning({ slug: salons.bookingSlug });
      return s!;
    } catch (err) {
      if (pgCode(err) === PG_UNIQUE)
        throw new AppError(409, 'SLUG_TAKEN', 'Esse endereço já está em uso.');
      throw err;
    }
  });
  route(
    app,
    r.profile,
    async (req) => {
      const s = await salon(req.params.slug);
      const team = await app.db
        .select({
          id: professionals.id,
          name: professionals.name,
          joinedAt: professionals.joinedAt,
        })
        .from(professionals)
        .where(eq(professionals.salonId, s.id))
        .orderBy(asc(professionals.name));
      const items = await app.db
        .select({
          id: services.id,
          professionalId: services.professionalId,
          name: services.name,
          durationMin: services.durationMin,
          priceCents: services.priceCents,
        })
        .from(services)
        .innerJoin(professionals, eq(professionals.id, services.professionalId))
        .where(and(eq(professionals.salonId, s.id), eq(services.active, true)))
        .orderBy(asc(services.position));
      const active = team.filter((p) => p.joinedAt);
      return {
        name: s.name,
        timezone: s.timezone,
        professionals: active.map(({ id, name }) => ({ id, name })),
        services: items.filter((s) => active.some((p) => p.id === s.professionalId)),
      };
    },
    limit(60),
  );
  route(
    app,
    r.slots,
    async (req) => {
      const { professionalId, serviceId, date } = req.query;
      const { s, durationMin } = await duration(req.params.slug, professionalId, serviceId);
      checkDate(date, s.timezone);
      return {
        date,
        durationMin,
        slots: await app.agenda.findFreeSlots(professionalId, date, durationMin),
      };
    },
    limit(60),
  );
  route(
    app,
    r.request,
    async (req) => {
      const input = req.body;
      const { s, durationMin } = await duration(
        req.params.slug,
        input.professionalId,
        input.serviceId,
      );
      const date = utcToZoned(new Date(input.startsAt), s.timezone).date;
      checkDate(date, s.timezone);
      const slots = await app.agenda.findFreeSlots(input.professionalId, date, durationMin);
      if (
        !slots.some(
          (slot) => new Date(slot.startsAt).getTime() === new Date(input.startsAt).getTime(),
        )
      )
        throw new AppError(409, 'CONFLICT', 'Esse horário não está disponível. Escolha outro.');
      // Global per-phone cooldown also bounds distributed requests across IPs and salons.
      const phoneKey = `public-booking:phone:${digest(input.phone)}`;
      if (!(await app.redis.set(phoneKey, '1', 'EX', 60, 'NX')))
        throw new AppError(429, 'BOOKING_SMS_LIMIT', 'Espere um minuto para pedir outro código.');
      const token = randomUUID();
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const challengeKey = key(req.params.slug, token);
      await app.redis.set(
        challengeKey,
        JSON.stringify({ input, hash: digest(`${token}:${code}`) }),
        'EX',
        TTL,
      );
      try {
        // Separate challenge storage: this code cannot log in or delete a professional account.
        await app.otpSender.send(input.phone, code, 'login');
      } catch (err) {
        await app.redis.del(challengeKey);
        throw err;
      }
      return { token, expiresInSeconds: TTL };
    },
    limit(5),
  );
  route(
    app,
    r.confirm,
    async (req) => {
      const { token, code } = req.body;
      const k = key(req.params.slug, token);
      const raw = await app.redis.get(k);
      if (!raw) throw invalid();
      const stored = JSON.parse(raw) as { input: PublicBookingRequest; hash: string };
      const attempts = await app.redis.incr(`${k}:attempts`);
      if (attempts === 1) await app.redis.expire(`${k}:attempts`, TTL);
      if (
        attempts > 5 ||
        !timingSafeEqual(
          Buffer.from(stored.hash, 'hex'),
          Buffer.from(digest(`${token}:${code}`), 'hex'),
        )
      )
        throw invalid();
      // Single consumer: repeated or concurrent code submissions cannot create two bookings.
      if (!(await app.redis.set(`${k}:lock`, '1', 'EX', 120, 'NX')))
        throw new AppError(
          409,
          'BOOKING_IN_PROGRESS',
          'Confirmação em andamento. Confira sua agenda antes de tentar novamente.',
        );
      try {
        if (!(await app.redis.exists(k))) throw invalid();
        await professional(req.params.slug, stored.input.professionalId);
        if (new Date(stored.input.startsAt) <= app.now()) throw invalid();
        const a = await app.agenda.book(
          { professionalId: stored.input.professionalId, actor: 'client' },
          {
            newClient: { name: stored.input.name, phone: stored.input.phone },
            serviceIds: [stored.input.serviceId],
            startsAt: stored.input.startsAt,
            notice: { notifyClient: true },
          },
        );
        await app.redis.del(k);
        return { id: a.id, startsAt: a.startsAt, endsAt: a.endsAt, priceCents: a.priceCents };
      } finally {
        await app.redis.del(`${k}:lock`);
      }
    },
    limit(10),
  );
};
export default publicBooking;
