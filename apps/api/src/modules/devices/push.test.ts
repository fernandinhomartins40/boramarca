import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FcmSender, NativePush } from './push';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const sa = {
  project_id: 'boramarca-app',
  client_email: 'push@boramarca-app.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
};

describe('FCM', () => {
  it('gets an OAuth token once, sends an expo-notifications data message, flags dead tokens', async () => {
    const calls: { url: string; body: string }[] = [];
    const fetchFake = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      if (url.includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 });
      if (String(init.body).includes('"token":"dead"'))
        return Response.json(
          { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } },
          { status: 404 },
        );
      return Response.json({ name: 'ok' });
    }) as unknown as typeof fetch;
    const push = new NativePush(new FcmSender(sa, fetchFake), null);
    const r = await push.send(
      [
        { token: 'live', platform: 'android' },
        { token: 'dead', platform: 'android' },
      ],
      {
        title: 'Nova decisão',
        body: 'Marco às 15h?',
        data: { decisionId: 'd1' },
        categoryId: 'decision',
      },
    );
    expect(r.invalidTokens).toEqual(['dead']);
    expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(1);
    const msg = JSON.parse(calls[1]!.body).message;
    expect(calls[1]!.url).toBe(
      'https://fcm.googleapis.com/v1/projects/boramarca-app/messages:send',
    );
    expect(msg).toEqual({
      token: 'live',
      android: { priority: 'HIGH' },
      data: {
        title: 'Nova decisão',
        message: 'Marco às 15h?',
        body: '{"decisionId":"d1"}',
        categoryId: 'decision',
        sound: 'default',
      },
    });
  });

  it('skips a platform without credentials', async () => {
    const skipped: string[] = [];
    const push = new NativePush(null, null, (p) => skipped.push(p));
    expect(await push.send([{ token: 'x', platform: 'ios' }], { title: 't', body: 'b' })).toEqual({
      invalidTokens: [],
    });
    expect(skipped).toEqual(['ios']);
  });
});
