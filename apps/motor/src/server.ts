import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { MotorError, Session, type SessionOptions } from './session.ts';

export interface ServiceOptions extends SessionOptions {
  dataDir: string;
  apiKey: string;
}

const MAX_BODY = 64 * 1024;
/** The instance becomes a folder name: nothing but letters, digits and hyphens. */
const INSTANCE = /^[A-Za-z0-9-]{1,80}$/;
const PHONE = /^\d{8,15}$/;

const digest = (s: string) => createHash('sha256').update(s).digest();

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > MAX_BODY) throw new MotorError(413, 'too_large', 'Pedido grande demais');
    chunks.push(c);
  }
  if (!size) return {};
  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (v && typeof v === 'object') return v as Record<string, unknown>;
  } catch {
    // falls through
  }
  throw new MotorError(400, 'bad_request', 'JSON inválido');
}

const phoneOf = (v: unknown) => {
  if (typeof v !== 'string' || !PHONE.test(v))
    throw new MotorError(400, 'bad_request', 'Telefone inválido');
  return v;
};

/** HTTP face of the engines: one per number, alive 24 h. Internal network only. */
export function createService(opts: ServiceOptions) {
  const sessions = new Map<string, Session>();
  const key = digest(`Bearer ${opts.apiKey}`);
  const dirOf = (instance: string) => path.join(opts.dataDir, instance);

  const open = (instance: string) => {
    let s = sessions.get(instance);
    if (!s) sessions.set(instance, (s = new Session(instance, dirOf(instance), opts)));
    return s;
  };
  const existing = (instance: string) => {
    const s = sessions.get(instance);
    if (!s) throw new MotorError(404, 'not_found', 'Sessão não existe');
    return s;
  };

  async function handle(req: http.IncomingMessage): Promise<unknown> {
    const route = new URL(req.url ?? '/', 'http://motor').pathname;
    if (req.method === 'GET' && route === '/health') return { status: 'ok' };
    if (!timingSafeEqual(digest(req.headers.authorization ?? ''), key))
      throw new MotorError(401, 'unauthorized', 'Chave inválida');
    const [, root, instance = '', action = '', extra] = route.split('/');
    if (root !== 'sessions' || extra !== undefined || !INSTANCE.test(instance))
      throw new MotorError(404, 'no_route', 'Rota não existe');

    switch (`${req.method} ${action}`) {
      case 'POST ':
        await open(instance).create();
        return { ok: true };
      case 'GET ':
        return existing(instance).status();
      case 'GET qr':
        return existing(instance).getQr();
      case 'POST pairing': {
        const body = await readJson(req);
        return existing(instance).getPairingCode(phoneOf(body.phone));
      }
      case 'POST text': {
        const body = await readJson(req);
        if (typeof body.text !== 'string' || !body.text.trim())
          throw new MotorError(400, 'bad_request', 'Texto vazio');
        return existing(instance).sendText(phoneOf(body.to), body.text);
      }
      case 'POST typing': {
        const body = await readJson(req);
        const ms = Math.min(15_000, Math.max(0, Number(body.ms) || 0));
        await existing(instance).typing(phoneOf(body.to), ms);
        return { ok: true };
      }
      case 'POST logout':
        await existing(instance).logout();
        return { ok: true };
      case 'DELETE ': {
        const s = existing(instance);
        await s.remove();
        sessions.delete(instance);
        return { ok: true };
      }
    }
    throw new MotorError(404, 'no_route', 'Rota não existe');
  }

  const server = http.createServer((req, res) => {
    handle(req).then(
      (body) => send(res, 200, body),
      (err: unknown) => {
        if (err instanceof MotorError)
          return send(res, err.status, { error: err.code, message: err.message });
        console.error('[motor]', err);
        send(res, 500, { error: 'internal', message: 'Falha interna' });
      },
    );
  });
  const send = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const timer = setInterval(() => {
    for (const s of sessions.values()) s.watch();
  }, 60_000);
  timer.unref();

  return {
    server,
    /** Reopens every number already linked, a few at a time. */
    async resume() {
      await fs.mkdir(opts.dataDir, { recursive: true });
      const entries = await fs.readdir(opts.dataDir, { withFileTypes: true });
      for (const e of entries) {
        if (!e.isDirectory() || !INSTANCE.test(e.name)) continue;
        const paired = existsSync(path.join(dirOf(e.name), 'conectado'));
        await open(e.name)
          .resume()
          .catch((err: Error) => console.error(`[${e.name}] não abriu: ${err.message}`));
        if (paired) await new Promise((r) => setTimeout(r, 300));
      }
    },
    async close() {
      clearInterval(timer);
      server.close();
      await Promise.all([...sessions.values()].map((s) => s.shutdown()));
      server.closeAllConnections();
    },
  };
}
