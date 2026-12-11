// Fuse Admin v1 connector (/v1/fuse-admin/v1), called by the Fuse Control panel. Every request is
// signed: X-Fuse-Signature = hex(HMAC-SHA256(FUSE_ADMIN_KEY, ts \n METHOD \n path from
// /fuse-admin/v1 with query \n raw body)). Without a 32+ character key the routes do not exist (404).
// "User" here is the owner of a salon (who pays); team members and their clients never go out.
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  lt,
  lte,
  or,
  sql,
  sum,
} from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { API_PREFIX, Plan } from '@boramarca/shared';
import { billingPayments, professionals, refreshFamilies, salons } from '../../db/schema';
import { audit } from '../../lib/audit';
import { AppError } from '../../lib/errors';

const MIN_KEY = 32;
const WINDOW_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const PAID = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'];
const SUB_STATUS = {
  trial: 'trialing',
  active: 'active',
  past_due: 'past_due',
  canceled: 'canceled',
  expired: 'canceled',
} as const;

const ListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.string().optional(),
  page: z.coerce.number().int().min(1).catch(1),
  per_page: z.coerce.number().int().min(1).catch(50),
});
const Period = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });
const Action = z.object({
  action: z.string(),
  plan: Plan.optional(),
  reason: z.string().trim().min(1).max(500),
  actor: z.string().trim().min(1).max(200),
});

export const signFuse = (key: string, ts: string, method: string, path: string, body: string) =>
  createHmac('sha256', key).update(`${ts}\n${method}\n${path}\n${body}`).digest('hex');

const fail = (status: number, message: string) => new AppError(status, 'FUSE_ADMIN', message);

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input ?? {});
  if (!r.success) throw fail(400, `Campo inválido: ${r.error.issues[0]?.path.join('.') ?? ''}`);
  return r.data;
}

const columns = {
  id: professionals.id,
  name: professionals.name,
  email: professionals.email,
  phone: professionals.phone,
  createdAt: professionals.createdAt,
  salonId: salons.id,
  salon: salons.name,
  plan: salons.plan,
  subscription: salons.subscriptionStatus,
  asaasSubscriptionId: salons.asaasSubscriptionId,
};

const fuseAdmin: FastifyPluginAsync = async (app) => {
  const key = app.config.FUSE_ADMIN_KEY ?? '';
  if (key.length < MIN_KEY) return;
  const { db } = app;

  const owners = () =>
    db.select(columns).from(professionals).innerJoin(salons, eq(salons.id, professionals.salonId));
  type Owner = Awaited<ReturnType<typeof owners>>[number];
  const toUser = (o: Owner) => ({
    id: o.id,
    name: o.name,
    email: o.email,
    phone: o.phone,
    plan: o.plan,
    status: 'active',
    created_at: o.createdAt.toISOString(),
  });
  async function find(id: string): Promise<Owner> {
    const [o] = z.uuid().safeParse(id).success
      ? await owners().where(and(eq(professionals.id, id), eq(professionals.role, 'owner')))
      : [];
    if (!o) throw fail(404, 'Usuário não encontrado');
    return o;
  }

  await app.register(
    async (inst) => {
      // The signature covers the body as it arrived: keep the text before parsing it.
      const raw = new WeakMap<FastifyRequest, string>();
      inst.removeContentTypeParser('application/json');
      inst.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
        raw.set(req, String(body));
        try {
          done(null, body ? JSON.parse(String(body)) : undefined);
        } catch {
          done(fail(400, 'Corpo não é JSON válido'), undefined);
        }
      });
      inst.setErrorHandler((err, req, reply) => {
        if (err instanceof AppError)
          return reply.status(err.statusCode).send({ error: err.message });
        req.log.error({ err }, 'fuse-admin');
        return reply.status(500).send({ error: 'Erro interno' });
      });
      inst.addHook('preHandler', async (req) => {
        const ts = String(req.headers['x-fuse-timestamp'] ?? '');
        if (!/^\d{13}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > WINDOW_MS)
          throw fail(401, 'Assinatura expirada ou ausente');
        const path = req.url.slice(API_PREFIX.length);
        const want = Buffer.from(signFuse(key, ts, req.method, path, raw.get(req) ?? ''));
        const got = Buffer.from(String(req.headers['x-fuse-signature'] ?? ''));
        if (got.length !== want.length || !timingSafeEqual(got, want))
          throw fail(401, 'Assinatura inválida');
      });

      inst.get('/capabilities', async () => ({
        version: '1',
        app: 'boramarca',
        features: ['health', 'metrics', 'users', 'actions', 'billing'],
      }));

      inst.get('/health', async () => {
        const ok = await db.execute(sql`select 1`).then(
          () => true,
          () => false,
        );
        return { ok, version: process.env.RELEASE ?? '', checks: { db: ok ? 'ok' : 'fail' } };
      });

      inst.get('/metrics/summary', async (req) => {
        const q = parse(Period, req.query);
        const to = q.to ?? new Date();
        const from = q.from ?? new Date(to.getTime() - 30 * DAY_MS);
        const day = (d: Date) => d.toISOString().slice(0, 10);
        // Access tokens last minutes: using the app refreshes the session's row.
        // shortcut: keeps only the last refresh, so past periods undercount.
        const active = async (days: number) =>
          (
            await db
              .select({ n: countDistinct(refreshFamilies.professionalId) })
              .from(refreshFamilies)
              .innerJoin(professionals, eq(professionals.id, refreshFamilies.professionalId))
              .where(
                and(
                  eq(professionals.role, 'owner'),
                  gte(refreshFamilies.updatedAt, new Date(to.getTime() - days * DAY_MS)),
                  lte(refreshFamilies.updatedAt, to),
                ),
              )
          )[0]!.n;
        const [signups] = await db
          .select({ n: count() })
          .from(professionals)
          .where(
            and(
              eq(professionals.role, 'owner'),
              gte(professionals.createdAt, from),
              lt(professionals.createdAt, to),
            ),
          );
        const [paying] = await db
          .select({ n: count() })
          .from(salons)
          .where(
            and(
              isNotNull(salons.asaasSubscriptionId),
              inArray(salons.subscriptionStatus, ['active', 'past_due']),
            ),
          );
        const [revenue] = await db
          .select({ cents: sum(billingPayments.valueCents) })
          .from(billingPayments)
          .where(
            and(
              inArray(billingPayments.status, PAID),
              gte(billingPayments.paidAt, day(from)),
              lte(billingPayments.paidAt, day(to)),
            ),
          );
        return {
          signups: signups!.n,
          active_daily: await active(1),
          active_monthly: await active(30),
          paying: paying!.n,
          revenue_cents: Number(revenue?.cents ?? 0),
          currency: 'BRL',
        };
      });

      inst.get('/users', async (req) => {
        const q = parse(ListQuery, req.query);
        // Accounts here are always active: there is no approval or blocking.
        if (q.status && q.status !== 'active') return { total: 0, page: q.page, users: [] };
        const like = `%${(q.q ?? '').replace(/[\\%_]/g, '\\$&')}%`;
        const where = and(
          eq(professionals.role, 'owner'),
          q.q
            ? or(
                ilike(professionals.name, like),
                ilike(professionals.email, like),
                ilike(professionals.phone, like),
                ilike(salons.name, like),
              )
            : undefined,
        );
        const [total] = await db
          .select({ n: count() })
          .from(professionals)
          .innerJoin(salons, eq(salons.id, professionals.salonId))
          .where(where);
        const limit = Math.min(q.per_page, 200);
        const rows = await owners()
          .where(where)
          .orderBy(desc(professionals.createdAt), professionals.id)
          .limit(limit)
          .offset((q.page - 1) * limit);
        return { total: total!.n, page: q.page, users: rows.map(toUser) };
      });

      inst.get<{ Params: { id: string } }>('/users/:id', async (req) => {
        const o = await find(req.params.id);
        const [team] = await db
          .select({ n: count() })
          .from(professionals)
          .where(eq(professionals.salonId, o.salonId));
        return {
          user: toUser(o),
          extra: { salon: o.salon, team: team!.n, subscription: o.subscription },
        };
      });

      inst.post<{ Params: { id: string } }>('/users/:id/actions', async (req) => {
        const body = parse(Action, req.body);
        const o = await find(req.params.id);
        if (body.action !== 'set_plan') throw fail(400, 'Ação não suportada neste app');
        if (!body.plan) throw fail(400, `Campo obrigatório: plan (${Plan.options.join(', ')})`);
        if (o.asaasSubscriptionId)
          throw fail(400, 'Este espaço tem assinatura no Asaas; troque o plano pela assinatura');
        await db.update(salons).set({ plan: body.plan }).where(eq(salons.id, o.salonId));
        await audit(db, o.id, 'system', 'fuse-control.set_plan', {
          from: o.plan,
          to: body.plan,
          reason: body.reason,
          by: body.actor,
        });
        return { ok: true, user: toUser(await find(o.id)) };
      });

      inst.get<{ Querystring: { status?: string } }>('/billing/subscriptions', async (req) => {
        // shortcut: the contract has no paging; the newest 1000 only.
        const rows = await db
          .select({ owner: professionals.id, s: salons })
          .from(salons)
          .innerJoin(
            professionals,
            and(eq(professionals.salonId, salons.id), eq(professionals.role, 'owner')),
          )
          .where(isNotNull(salons.asaasSubscriptionId))
          .orderBy(desc(salons.updatedAt))
          .limit(1000);
        const subscriptions = rows
          .map(({ owner, s }) => ({
            user_id: owner,
            plan: s.plan,
            status: SUB_STATUS[s.subscriptionStatus],
            amount_cents: s.billingValueCents ?? 0,
            currency: 'BRL',
            interval: s.billingCycle === 'yearly' ? 'year' : 'month',
            current_period_end: s.nextDueDate
              ? new Date(`${s.nextDueDate}T23:59:59-03:00`).toISOString()
              : null,
          }))
          .filter((s) => !req.query.status || s.status === req.query.status);
        return { subscriptions };
      });
    },
    { prefix: '/fuse-admin/v1' },
  );
};

export default fuseAdmin;
