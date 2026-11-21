// Voice assistant device (ESP32, firmware/assistente; contracts in packages/shared/src/assistant.ts).
// Pairing by a 6-digit code typed in the app; the device then long-polls GET /assistant/next for
// what to say (pending Decisions, appointments about to start) and posts what it hears to
// POST /assistant/voice, which goes through the same voice command as the app (modules/voice).
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { firstName } from '@boramarca/ia';
import {
  ASSISTANT_PAIR_POLL_SECONDS,
  ASSISTANT_PAIR_TTL_SECONDS,
  ASSISTANT_REMINDER_MINUTES,
  ASSISTANT_VOICE_MAX_BYTES,
  AssistantSpeechBody,
  AssistantVoiceQuery,
  routes,
  type AssistantAnnouncement,
} from '@boramarca/shared';
import { assistantDevices } from '../../db/schema';
import { loadPro } from '../../lib/core';
import { AppError, notFound } from '../../lib/errors';
import { route } from '../../lib/route';
import { wire } from '../../lib/serialize';
import { todayIn } from '../../lib/time';
import { createVoice } from '../voice/service';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const TOKEN_PREFIX = 'bmd_';
const SAID_TTL_SECONDS = 2 * 86_400;
const LAST_SEEN_EVERY_MS = 60_000;
const unauthorized = () => new AppError(401, 'UNAUTHORIZED', 'Aparelho não vinculado');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Device = typeof assistantDevices.$inferSelect;

/** "Sim", "Não", "10h" → "Sim, Não ou 10h". */
export function spokenOptions(labels: string[]) {
  if (labels.length <= 1) return labels.join('');
  return `${labels.slice(0, -1).join(', ')} ou ${labels.at(-1)}`;
}

/** WAV bytes of `text` from the OpenAI-compatible /audio/speech (speaches + piper on the VPS). */
async function speak(app: FastifyInstance, text: string): Promise<Buffer> {
  const c = app.config;
  if (!c.TTS_BASE_URL || !c.TTS_MODEL)
    throw new AppError(503, 'TTS_UNAVAILABLE', 'Voz do assistente indisponível');
  const res = await fetch(`${c.TTS_BASE_URL.replace(/\/$/, '')}/audio/speech`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(c.TTS_API_KEY && { authorization: `Bearer ${c.TTS_API_KEY}` }),
    },
    body: JSON.stringify({
      model: c.TTS_MODEL,
      voice: c.TTS_VOICE ?? 'faber',
      input: text,
      response_format: 'wav',
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new AppError(503, 'TTS_UNAVAILABLE', 'Voz do assistente indisponível');
  return Buffer.from(await res.arrayBuffer());
}

const assistant: FastifyPluginAsync = async (app) => {
  const a = routes.assistant;
  const { db, redis } = app;
  const voice = createVoice(app);
  const pairKey = (secretHash: string) => `assistant:pair:${secretHash}`;
  const codeKey = (code: string) => `assistant:code:${code}`;
  const limit = (max: number) => ({
    config: { rateLimit: { max, timeWindow: '10 minutes' } },
  });

  /** The device behind `Authorization: Bearer bmd_…`. */
  async function device(req: FastifyRequest): Promise<Device> {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token?.startsWith(TOKEN_PREFIX)) throw unauthorized();
    const [d] = await db
      .select()
      .from(assistantDevices)
      .where(eq(assistantDevices.tokenHash, sha(token)));
    if (!d) throw unauthorized();
    if (!d.lastSeenAt || app.now().getTime() - d.lastSeenAt.getTime() > LAST_SEEN_EVERY_MS)
      await db
        .update(assistantDevices)
        .set({ lastSeenAt: app.now() })
        .where(eq(assistantDevices.id, d.id));
    return d;
  }

  // ---- Pairing: device asks for a code, the app claims it, the device polls for its token.
  route(
    app,
    a.pair,
    async (req) => {
      const secret = randomBytes(32).toString('base64url');
      const h = sha(secret);
      let code = '';
      for (let i = 0; i < 5 && !code; i++) {
        const c = String(randomInt(0, 1_000_000)).padStart(6, '0');
        if (await redis.set(codeKey(c), h, 'EX', ASSISTANT_PAIR_TTL_SECONDS, 'NX')) code = c;
      }
      if (!code) throw new AppError(503, 'TRY_AGAIN', 'Tente de novo em instantes');
      await redis
        .multi()
        .hset(pairKey(h), { status: 'pending', hardwareId: req.body.hardwareId })
        .expire(pairKey(h), ASSISTANT_PAIR_TTL_SECONDS)
        .exec();
      return {
        code,
        pairingSecret: secret,
        expiresInSeconds: ASSISTANT_PAIR_TTL_SECONDS,
        pollEverySeconds: ASSISTANT_PAIR_POLL_SECONDS,
      };
    },
    limit(20),
  );

  route(
    app,
    a.claim,
    async (req) => {
      const pid = req.scope.professionalId;
      const h = await redis.getdel(codeKey(req.body.code));
      const pending = h ? await redis.hgetall(pairKey(h)) : {};
      if (!h || pending.status !== 'pending')
        throw new AppError(
          404,
          'NOT_FOUND',
          'Código não encontrado. Confira o número que o aparelho mostra.',
        );
      // The token is made here but only its hash is kept; the device gets it on its next poll.
      const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
      const [d] = await db
        .insert(assistantDevices)
        .values({
          professionalId: pid,
          name: req.body.name,
          hardwareId: pending.hardwareId ?? null,
          tokenHash: sha(token),
        })
        .returning();
      await redis
        .multi()
        .hset(pairKey(h), { status: 'paired', token, name: d!.name })
        .expire(pairKey(h), ASSISTANT_PAIR_TTL_SECONDS)
        .exec();
      return wire(d!);
    },
    limit(30),
  );

  route(
    app,
    a.pairPoll,
    async (req) => {
      const k = pairKey(sha(req.body.pairingSecret));
      const p = await redis.hgetall(k);
      if (!p.status)
        throw new AppError(410, 'PAIRING_EXPIRED', 'Código expirado. Peça um novo no aparelho.');
      if (p.status !== 'paired' || !p.token) return { status: 'pending' as const };
      // Handed out once.
      if (!(await redis.del(k))) return { status: 'pending' as const };
      return { status: 'paired' as const, deviceToken: p.token, deviceName: p.name ?? '' };
    },
    limit(400),
  );

  route(app, a.devices, async (req) => {
    const rows = await db
      .select()
      .from(assistantDevices)
      .where(eq(assistantDevices.professionalId, req.scope.professionalId))
      .orderBy(desc(assistantDevices.createdAt));
    return { items: rows.map(wire) };
  });

  route(app, a.remove, async (req) => {
    const [d] = await db
      .delete(assistantDevices)
      .where(
        and(
          eq(assistantDevices.id, req.params.id),
          eq(assistantDevices.professionalId, req.scope.professionalId),
        ),
      )
      .returning({ id: assistantDevices.id });
    if (!d) throw notFound('Aparelho');
    return { ok: true as const };
  });

  // ---- What to say next: a pending Decision, else an appointment about to start.
  /** Marks `what` as said on this device; false when it already was. */
  const firstTime = async (d: Device, what: string) =>
    !!(await redis.set(`assistant:said:${d.id}:${what}`, '1', 'EX', SAID_TTL_SECONDS, 'NX'));

  async function nextFor(d: Device): Promise<AssistantAnnouncement> {
    const pid = d.professionalId;
    for (const dec of await app.messaging.decisions.list(pid, 'pending', 20)) {
      if (!(await firstTime(d, `d:${dec.id}`))) continue;
      const options = spokenOptions(dec.options.map((o) => o.label));
      return {
        kind: 'decision',
        id: `d:${dec.id}`,
        text: `Nova decisão. ${dec.question} Responda: ${options}.`,
        decisionId: dec.id,
      };
    }
    const pro = await loadPro(db, pid);
    const now = app.now().getTime();
    const day = await app.agenda.getDay(pid, todayIn(pro.salon.timezone, app.now()));
    for (const ap of day.appointments) {
      if (!['scheduled', 'confirmed'].includes(ap.status)) continue;
      const min = Math.round((new Date(ap.startsAt).getTime() - now) / 60_000);
      if (min < 0 || min > ASSISTANT_REMINDER_MINUTES) continue;
      if (!(await firstTime(d, `r:${ap.id}`))) continue;
      const what = ap.services.map((s) => s.name).join(' e ');
      const when = min <= 1 ? 'Agora' : `Em ${min} minutos`;
      return {
        kind: 'reminder',
        id: `r:${ap.id}`,
        text: `${when}: ${firstName(ap.clientName)}${what ? `, ${what}` : ''}.`,
      };
    }
    return { kind: 'none' };
  }

  route(app, a.next, async (req) => {
    const d = await device(req);
    const until = Date.now() + req.query.wait * 1000;
    for (;;) {
      const n = await nextFor(d);
      if (n.kind !== 'none' || Date.now() >= until || req.raw.destroyed) return n;
      await sleep(Math.min(2000, Math.max(0, until - Date.now())));
    }
  });

  // ---- Audio routes (raw WAV in and out; outside `routes`, see assistant.ts).
  const sendWav = (reply: FastifyReply, wav: Buffer) =>
    reply.header('content-type', 'audio/wav').header('cache-control', 'no-store').send(wav);

  app.post(
    '/assistant/speech',
    { ...limit(300), schema: { body: AssistantSpeechBody } },
    async (req, reply) => {
      // Before it has a token, the device may speak its pairing code (x-pairing-secret).
      const secret = req.headers['x-pairing-secret'];
      if (typeof secret === 'string' && secret.length >= 20) {
        if (!(await redis.exists(pairKey(sha(secret))))) throw unauthorized();
      } else await device(req);
      return sendWav(reply, await speak(app, (req.body as AssistantSpeechBody).text));
    },
  );

  app.register(async (raw) => {
    raw.addContentTypeParser(
      ['audio/wav', 'audio/x-wav', 'application/octet-stream'],
      { parseAs: 'buffer', bodyLimit: ASSISTANT_VOICE_MAX_BYTES },
      (_req, body, done) => done(null, body),
    );
    raw.post(
      '/assistant/voice',
      { ...limit(300), schema: { querystring: AssistantVoiceQuery } },
      async (req, reply) => {
        const d = await device(req);
        const audio = req.body;
        if (!Buffer.isBuffer(audio) || audio.length < 1000)
          throw new AppError(400, 'VALIDATION', 'Áudio vazio');
        const transcriber = app.messaging.core.transcriber;
        if (!transcriber)
          throw new AppError(503, 'TRANSCRIBE_UNAVAILABLE', 'Transcrição indisponível');
        const { decisionId } = req.query as AssistantVoiceQuery;
        const text = (
          await transcriber.transcribe({ data: audio, filename: 'fala.wav', mimeType: 'audio/wav' })
        ).text.trim();
        let intent = 'unknown';
        let speech = 'Não entendi. Pode repetir?';
        if (text) {
          try {
            const r = await voice.command(
              d.professionalId,
              { text: text.slice(0, 500), ...(decisionId && { decisionId }) },
              AbortSignal.timeout(15_000),
              'assistant',
            );
            intent = r.intent;
            speech = r.speech;
          } catch (e) {
            // Already answered elsewhere, expired...: the message is pt-BR and safe to speak.
            if (!(e instanceof AppError) || e.statusCode >= 500) throw e;
            speech = e.message;
          }
        }
        reply
          .header('x-bora-intent', intent)
          .header('x-bora-transcript', encodeURIComponent(text.slice(0, 300)));
        return sendWav(reply, await speak(app, speech));
      },
    );
  });
};

export default assistant;
