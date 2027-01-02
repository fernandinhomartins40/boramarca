import fs from 'node:fs/promises';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createService } from '../src/server.ts';

const KEY = 'test-key-test-key';
const SECRET = 'test-secret-test-secret';
const ID = 'bm-1';

interface Hook {
  event: string;
  instance: string;
  data: Record<string, unknown>;
}

let dataDir: string;
let service: ReturnType<typeof createService>;
let base: string;
let hooks: Hook[];
let apiStatus: number;
let api: http.Server;
let apiUrl: string;

async function startService() {
  service = createService({
    command: [process.execPath, path.join(import.meta.dirname, 'fake-engine.mjs')],
    dataDir,
    apiKey: KEY,
    webhook: { baseUrl: apiUrl, secret: SECRET },
    retryMs: 20,
  });
  await new Promise<void>((r) => service.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(service.server.address() as AddressInfo).port}`;
  await service.resume();
}

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bm-motor-'));
  hooks = [];
  apiStatus = 200;
  api = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      expect(req.headers['x-boramarca-webhook-secret']).toBe(SECRET);
      expect(req.url).toBe(`/v1/webhooks/whatsapp/${ID}`);
      if (apiStatus === 200) hooks.push(JSON.parse(body) as Hook);
      res.writeHead(apiStatus).end('{}');
    });
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  await startService();
});
afterEach(async () => {
  await service.close();
  api.closeAllConnections();
  await new Promise((r) => api.close(r));
  await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function call(method: string, route: string, body?: unknown, key = KEY) {
  const res = await fetch(base + route, {
    method,
    headers: { authorization: `Bearer ${key}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}
const session = (method: string, action = '', body?: unknown) =>
  call(method, `/sessions/${ID}${action}`, body);
const engine = (v: unknown) =>
  appendFileSync(path.join(dataDir, `${ID}.control`), JSON.stringify(v) + '\n');
const engineLog = () =>
  readFileSync(path.join(dataDir, `${ID}.log`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
const status = async () => (await session('GET')).data.status;
const inDir = (name: string) => existsSync(path.join(dataDir, ID, name));

async function connect() {
  await session('POST');
  await session('GET', '/qr');
  engine({ ev: 'lido' });
  engine({ ev: 'pronto', me: '5511988887777', name: 'Ana', picture: null });
  await vi.waitFor(() => expect(hooks.some((h) => h.data.state === 'open')).toBe(true));
}

it('refuses a wrong key and names that are not a plain folder', async () => {
  expect((await call('GET', `/sessions/${ID}`, undefined, 'nope')).status).toBe(401);
  expect((await call('POST', '/sessions/..%2Ffora')).status).toBe(404);
  expect((await call('GET', '/health', undefined, 'nope')).status).toBe(200);
  expect((await session('GET')).data.error).toBe('not_found');
});

it('pairs by QR, reports the connection once and serves the profile', async () => {
  await session('POST');
  expect((await session('GET', '/qr')).data.qr).toBe('qr-1');
  expect(await status()).toBe('waiting_qr');
  engine({ ev: 'lido' });
  engine({ ev: 'pronto', me: '5511988887777', name: 'Ana', picture: null });
  engine({ ev: 'pronto', me: '5511988887777', name: 'Ana', picture: 'https://pic/1' });
  await vi.waitFor(async () =>
    expect((await session('GET')).data).toEqual({
      status: 'connected',
      phone: '5511988887777',
      profileName: 'Ana',
      profilePictureUrl: 'https://pic/1',
    }),
  );
  await vi.waitFor(() => expect(hooks).toHaveLength(1));
  expect(hooks[0]).toMatchObject({
    event: 'connection.update',
    instance: ID,
    data: { state: 'open', wuid: '5511988887777@s.whatsapp.net' },
  });
  expect((await session('GET', '/qr')).data.error).toBe('already_connected');
});

it('gives a pairing code, and the same one again while it is valid', async () => {
  await session('POST');
  const phone = '5511988887777';
  const [a, b] = await Promise.all([
    session('POST', '/pairing', { phone }),
    session('POST', '/pairing', { phone }),
  ]);
  expect(a.data.code).toBe('ABCD1231');
  expect(b.data.code).toBe('ABCD1231');
  expect((await session('POST', '/pairing', { phone })).data.code).toBe('ABCD1231');
  const other = await session('POST', '/pairing', { phone: '5511977776666' });
  expect(other.data.code).toBe('ABCD1232');
  const refused = await session('POST', '/pairing', { phone: '5511900000400' });
  expect([refused.status, refused.data.error]).toEqual([409, 'pairing_unavailable']);
  expect((await session('POST', '/pairing', { phone: 'x' })).status).toBe(400);
});

it('a finished QR round opens a new one while somebody is asking', async () => {
  await session('POST');
  await session('GET', '/qr');
  engine({ ev: 'qr_fim' });
  await vi.waitFor(() => expect(engineLog().filter((l) => l.op === 'open')).toHaveLength(2));
  expect((await session('GET', '/qr')).data.qr).toBe('qr-1');
});

it('sends text to the address WhatsApp knows, asking only once', async () => {
  await session('POST');
  expect((await session('POST', '/text', { to: '5511912345678', text: 'oi' })).data.error).toBe(
    'not_connected',
  );
  await connect();
  expect((await session('POST', '/typing', { to: '5511912345678', ms: 5 })).status).toBe(200);
  expect((await session('POST', '/text', { to: '5511912345678', text: 'oi' })).data).toEqual({
    id: 'MSG1',
  });
  const log = engineLog();
  expect(log.filter((l) => l.op === 'check')).toHaveLength(1);
  expect(log.find((l) => l.op === 'send')).toMatchObject({ to: '551112345678', text: 'oi' });
  const no = await session('POST', '/text', { to: '5511900000404', text: 'oi' });
  expect([no.status, no.data.error]).toEqual([422, 'no_whatsapp']);
  const nack = await session('POST', '/text', { to: '5511912345678', text: 'recusar' });
  expect([nack.status, nack.data.error]).toEqual([502, 'whatsapp_refused']);
});

it('delivers text and audio in order, and deletes the audio file', async () => {
  await connect();
  const file = path.join(dataDir, 'audio1');
  await fs.writeFile(file, 'OggS');
  const base = { ev: 'msg', phone: '5511912345678', name: 'Bia', ts: 1_800_000_000 };
  engine({ ...base, id: 'A', type: 'audio', mime: 'audio/ogg', seconds: 3, file });
  engine({ ...base, id: 'B', type: 'text', body: 'oi' });
  engine({ ...base, id: 'C', type: 'other', phone: null });
  await vi.waitFor(() => expect(hooks).toHaveLength(4));
  const [, audio, text, other] = hooks.map((h) => h.data);
  expect(audio).toMatchObject({
    messageType: 'audioMessage',
    message: { base64: Buffer.from('OggS').toString('base64'), audioMessage: { seconds: 3 } },
  });
  expect(text).toMatchObject({
    key: { id: 'B', remoteJid: '5511912345678@s.whatsapp.net', fromMe: false },
    message: { conversation: 'oi' },
  });
  expect(other).toMatchObject({ key: { remoteJid: 'desconhecido@lid' } });
  expect(existsSync(file)).toBe(false);
});

it('keeps messages while the API is down, even across a restart of the service', async () => {
  await connect();
  apiStatus = 503;
  engine({ ev: 'msg', id: 'D', phone: '5511912345678', type: 'text', body: 'guardada', ts: 1 });
  await vi.waitFor(async () =>
    expect(await fs.readdir(path.join(dataDir, ID, 'fila'))).toHaveLength(1),
  );
  await service.close();
  hooks = [];
  apiStatus = 200;
  await startService();
  await vi.waitFor(() => expect(hooks.map((h) => h.event)).toContain('messages.upsert'));
  await vi.waitFor(async () => expect(await status()).toBe('connected')); // no new QR code
});

it('reopens the engine when it dies, without warning anybody', async () => {
  await connect();
  hooks = [];
  engine({ crash: true });
  await vi.waitFor(() => expect(hooks.some((h) => h.data.state === 'open')).toBe(true));
  expect(hooks.every((h) => h.data.state === 'open')).toBe(true);
});

it('unlinked on the phone: erases the session and warns the API', async () => {
  await connect();
  engine({ ev: 'saiu' });
  await vi.waitFor(() => expect(hooks.at(-1)?.data).toEqual({ state: 'close', statusReason: 401 }));
  expect(await status()).toBe('disconnected');
  expect([inDir('motor.db'), inDir('conectado')]).toEqual([false, false]);
});

it('opened elsewhere: stops instead of fighting for the number', async () => {
  await connect();
  engine({ ev: 'erro', code: 'replaced' });
  await vi.waitFor(async () => expect(await status()).toBe('error'));
  expect(engineLog().filter((l) => l.op === 'open')).toHaveLength(1);
});

it('logout is silent and allows pairing again; delete removes everything', async () => {
  await connect();
  hooks = [];
  expect((await session('POST', '/logout')).status).toBe(200);
  expect(await status()).toBe('disconnected');
  expect((await session('GET', '/qr')).data.qr).toBe('qr-1');
  expect((await session('DELETE')).status).toBe(200);
  expect(existsSync(path.join(dataDir, ID))).toBe(false);
  expect((await session('GET')).status).toBe(404);
  expect(hooks).toEqual([]);
});
