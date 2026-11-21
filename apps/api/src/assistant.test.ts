// Voice assistant device (modules/assistant): pairing by code, announcements by long poll, voice
// answer to a Decision. TTS is a fake HTTP endpoint; transcription is the FakeTranscriber.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { FakeTranscriber } from '@boramarca/ia';
import { buildApp } from './app';
import { loadPro } from './lib/core';
import { seedProfessional, testConfig, testGateway } from './test/helpers';

const WAV = Buffer.from('RIFF....WAVEfmt fake-tts-audio');
const transcriber = new FakeTranscriber('sim');
let app: Awaited<ReturnType<typeof buildApp>>;
const realFetch = globalThis.fetch;
const spoken: string[] = [];

beforeAll(async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).startsWith('http://tts.test/')) {
      spoken.push(JSON.parse(String(init?.body)).input);
      return new Response(WAV, { headers: { 'content-type': 'audio/wav' } });
    }
    return realFetch(url, init);
  });
  app = await buildApp(
    testConfig({ TTS_BASE_URL: 'http://tts.test/v1', TTS_MODEL: 'piper', TTS_API_KEY: 'k' }),
    { gateway: testGateway(), transcriber },
  );
  await app.ready();
});
afterAll(async () => {
  await app.close();
  vi.restoreAllMocks();
});

const jwt = (p: { professionalId: string; salonId: string }) => ({
  authorization: `Bearer ${app.issueTokens({ ...p, role: 'owner' }).accessToken}`,
});
const post = (url: string, payload: object, headers = {}) =>
  app.inject({ method: 'POST', url: `/v1${url}`, payload, headers });

async function pairedDevice() {
  const pro = await seedProfessional(app.db);
  const start = await post('/assistant/pair', { hardwareId: 'AA:BB:CC:DD:EE:FF' });
  expect(start.statusCode, start.body).toBe(200);
  const { code, pairingSecret } = start.json();
  expect(code).toMatch(/^\d{6}$/);
  // It can speak its code before having a token.
  const sayCode = await post(
    '/assistant/speech',
    { text: `Código ${code}` },
    {
      'x-pairing-secret': pairingSecret,
    },
  );
  expect(sayCode.statusCode, sayCode.body).toBe(200);
  expect((await post('/assistant/pair/poll', { pairingSecret })).json()).toEqual({
    status: 'pending',
  });
  const claim = await post('/assistant/devices', { code, name: 'Balcão' }, jwt(pro));
  expect(claim.statusCode, claim.body).toBe(200);
  // The same code works once.
  expect((await post('/assistant/devices', { code }, jwt(pro))).statusCode).toBe(404);
  const paired = (await post('/assistant/pair/poll', { pairingSecret })).json();
  expect(paired).toMatchObject({ status: 'paired', deviceName: 'Balcão' });
  expect(paired.deviceToken).toMatch(/^bmd_/);
  // The token is handed out once.
  expect((await post('/assistant/pair/poll', { pairingSecret })).statusCode).toBe(410);
  return { pro, device: { authorization: `Bearer ${paired.deviceToken}` } };
}

it('pairs by code, announces a pending Decision once and takes the answer by voice', async () => {
  const { pro, device } = await pairedDevice();
  const next = () =>
    app.inject({ method: 'GET', url: '/v1/assistant/next?wait=0', headers: device });
  expect((await next()).json()).toEqual({ kind: 'none' });

  const d = await app.messaging.decisions.create({
    pro: await loadPro(app.db, pro.professionalId),
    conversationId: null,
    clientId: null,
    type: 'duvida',
    question: 'Pode abrir mais cedo amanhã?',
    options: [
      { id: 'sim', label: 'Sim', action: null },
      { id: 'nao', label: 'Não', action: null },
    ],
    proposedAction: null,
  });
  expect((await next()).json()).toEqual({
    kind: 'decision',
    id: `d:${d.id}`,
    decisionId: d.id,
    text: 'Nova decisão. Pode abrir mais cedo amanhã? Responda: Sim ou Não.',
  });
  expect((await next()).json()).toEqual({ kind: 'none' });

  const voice = await app.inject({
    method: 'POST',
    url: `/v1/assistant/voice?decisionId=${d.id}`,
    headers: { ...device, 'content-type': 'audio/wav' },
    payload: Buffer.alloc(4000, 1),
  });
  expect(voice.statusCode, voice.body).toBe(200);
  expect(voice.headers['content-type']).toBe('audio/wav');
  expect(voice.headers['x-bora-intent']).toBe('answer_decision');
  expect(decodeURIComponent(String(voice.headers['x-bora-transcript']))).toBe('sim');
  expect(voice.rawPayload.equals(WAV)).toBe(true);
  const view = await app.messaging.decisions.view(pro.professionalId, d.id);
  expect(view).toMatchObject({ status: 'resolved', resolvedVia: 'assistant' });
});

it('speaks text, and a removed device stops working at once', async () => {
  const { pro, device } = await pairedDevice();
  const say = await post('/assistant/speech', { text: 'Olá' }, device);
  expect(say.statusCode, say.body).toBe(200);
  expect(spoken.at(-1)).toBe('Olá');
  const [d] = (
    await app.inject({ method: 'GET', url: '/v1/assistant/devices', headers: jwt(pro) })
  ).json().items;
  expect(d).toMatchObject({ name: 'Balcão', hardwareId: 'AA:BB:CC:DD:EE:FF' });
  expect(d.lastSeenAt).toBeTruthy();
  const del = await app.inject({
    method: 'DELETE',
    url: `/v1/assistant/devices/${d.id}`,
    headers: jwt(pro),
  });
  expect(del.statusCode).toBe(200);
  expect((await post('/assistant/speech', { text: 'Olá' }, device)).statusCode).toBe(401);
  expect(
    (await post('/assistant/speech', { text: 'Olá' }, { authorization: 'Bearer outro' }))
      .statusCode,
  ).toBe(401);
});
