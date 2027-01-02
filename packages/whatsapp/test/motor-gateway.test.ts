import { expect, it } from 'vitest';
import { MotorGateway } from '../src';

interface Call {
  method: string;
  url: string;
  auth: string;
  body: unknown;
}

function setup(...answers: (Error | [number, unknown])[]) {
  const calls: Call[] = [];
  const gw = new MotorGateway({
    baseUrl: 'http://motor:8086/',
    apiKey: 'k',
    fetch: async (url, init) => {
      calls.push({
        method: init!.method!,
        url: String(url),
        auth: (init!.headers as Record<string, string>).authorization!,
        body: init!.body ? JSON.parse(String(init!.body)) : undefined,
      });
      const a = answers.shift()!;
      if (a instanceof Error) throw a;
      return new Response(JSON.stringify(a[1]), { status: a[0] });
    },
  });
  return { gw, calls };
}

it('calls the engine service with digits-only phones and the key', async () => {
  const expiresAt = '2027-01-01T00:00:00.000Z';
  const { gw, calls } = setup(
    [200, { ok: true }],
    [200, { qr: '2@x', expiresAt }],
    [200, { code: 'ABCD1234', expiresAt }],
    [200, { id: 'M1' }],
    [200, { ok: true }],
    [200, { ok: true }],
    [200, { ok: true }],
  );
  await gw.createSession('bm-1');
  expect(await gw.getQrCode('bm-1')).toEqual({ qr: '2@x', expiresAt });
  expect(await gw.getPairingCode('bm-1', '+5511912345678')).toEqual({
    code: 'ABCD1234',
    expiresAt,
  });
  expect(await gw.sendText('bm-1', '+5511912345678', 'oi')).toEqual({ providerMessageId: 'M1' });
  await gw.sendPresence('bm-1', '+5511912345678', 2000.4);
  await gw.disconnect('bm-1');
  await gw.deleteInstance('bm-1');
  const base = 'http://motor:8086/sessions/bm-1';
  const to = '5511912345678';
  expect(calls.every((c) => c.auth === 'Bearer k')).toBe(true);
  expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
    ['POST', base, undefined],
    ['GET', `${base}/qr`, undefined],
    ['POST', `${base}/pairing`, { phone: to }],
    ['POST', `${base}/text`, { to, text: 'oi' }],
    ['POST', `${base}/typing`, { to, ms: 2000 }],
    ['POST', `${base}/logout`, undefined],
    ['DELETE', base, undefined],
  ]);
});

it('normalizes the status, adding the 9 of old Brazilian mobiles', async () => {
  const { gw } = setup([
    200,
    { status: 'connected', phone: '551187654321', profileName: 'Ana', profilePictureUrl: null },
  ]);
  expect(await gw.getStatus('bm-1')).toEqual({
    status: 'connected',
    phone: '+5511987654321',
    profileName: 'Ana',
    profilePictureUrl: null,
  });
});

it('turns failures into typed errors, without phone or instance in the message', async () => {
  const { gw } = setup(
    [404, { error: 'not_found' }],
    [409, { error: 'pairing_unavailable' }],
    [409, { error: 'not_connected' }],
    [422, { error: 'no_whatsapp' }],
    new Error('ECONNREFUSED'),
    [200, {}],
  );
  await expect(gw.getStatus('bm-1')).rejects.toMatchObject({ code: 'not_found', httpStatus: 404 });
  const pairing = gw.getPairingCode('bm-1', '+5511912345678');
  await expect(pairing).rejects.toMatchObject({ code: 'pairing_unavailable' });
  await expect(gw.sendText('bm-1', '+551', 'a')).rejects.toMatchObject({ code: 'not_connected' });
  const refused = (await gw.sendText('bm-1', '+5511912345678', 'a').catch((e) => e)) as Error;
  expect(refused).toMatchObject({ code: 'provider_error', httpStatus: 422 });
  expect(refused.message).not.toMatch(/bm-1|5511/);
  await expect(gw.getStatus('bm-1')).rejects.toMatchObject({ code: 'network_error' });
  await expect(gw.sendText('bm-1', '+551', 'a')).rejects.toMatchObject({ code: 'provider_error' });
});
