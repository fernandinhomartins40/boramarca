// Push notifications behind an interface: straight to FCM (Android) and APNs (iPhone) in
// production, a fake that records in tests and in development. No Expo account involved.
// Payloads follow the format expo-notifications reads on the phone (the same Expo's own push
// service sends): Android = FCM data message with title/message/body(JSON)/categoryId/channelId;
// iOS = aps.alert + aps.category, app data under "body".
import { connect } from 'node:http2';
import { createSign } from 'node:crypto';

export interface PushMessage {
  title: string;
  body: string;
  /** Delivered to the app (decision id, options for the Sim/Não actions...). Max 4 KiB total. */
  data?: Record<string, unknown>;
  /** iOS category / Android action set (DECISION_NOTIFICATION_CATEGORY_ID). */
  categoryId?: string;
  /** Android channel (DECISION_NOTIFICATION_CHANNEL_ID). */
  channelId?: string;
}

export interface PushTarget {
  token: string;
  platform: 'android' | 'ios';
}

export interface PushSender {
  /** Returns the tokens the provider says are no longer valid (to delete). */
  send(targets: PushTarget[], message: PushMessage): Promise<{ invalidTokens: string[] }>;
}

export class FakePush implements PushSender {
  readonly sent: { tokens: string[]; message: PushMessage }[] = [];
  async send(targets: PushTarget[], message: PushMessage) {
    this.sent.push({ tokens: targets.map((t) => t.token), message });
    return { invalidTokens: [] };
  }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** Compact JWS (RS256 for Google, ES256 for Apple) with node:crypto. */
function signJwt(alg: 'RS256' | 'ES256', header: object, claims: object, keyPem: string) {
  const input = `${b64url(JSON.stringify({ alg, typ: 'JWT', ...header }))}.${b64url(JSON.stringify(claims))}`;
  const sig = createSign('SHA256')
    .update(input)
    .sign(alg === 'ES256' ? { key: keyPem, dsaEncoding: 'ieee-p1363' } : keyPem);
  return `${input}.${b64url(sig)}`;
}

export interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/** FCM HTTP v1 (one request per token), OAuth token from the service account, cached ~55 min. */
export class FcmSender {
  private token?: { value: string; until: number };
  constructor(
    private readonly sa: FcmServiceAccount,
    private readonly doFetch: typeof fetch = fetch,
  ) {}

  private async accessToken() {
    if (this.token && Date.now() < this.token.until) return this.token.value;
    const now = Math.floor(Date.now() / 1000);
    const assertion = signJwt(
      'RS256',
      {},
      {
        iss: this.sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      },
      this.sa.private_key,
    );
    const res = await this.doFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`FCM OAuth HTTP ${res.status}`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: j.access_token, until: Date.now() + (j.expires_in - 300) * 1000 };
    return j.access_token;
  }

  /** true = delivered; false = the token is gone (uninstalled, expired). */
  async send(token: string, m: PushMessage): Promise<boolean> {
    // FCM data values must be strings.
    const data: Record<string, string> = {
      title: m.title,
      message: m.body,
      body: JSON.stringify(m.data ?? {}),
      ...(m.categoryId && { categoryId: m.categoryId }),
      ...(m.channelId && { channelId: m.channelId }),
      sound: 'default',
    };
    const res = await this.doFetch(
      `https://fcm.googleapis.com/v1/projects/${this.sa.project_id}/messages:send`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await this.accessToken()}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ message: { token, data, android: { priority: 'HIGH' } } }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (res.ok) return true;
    const err = (await res.json().catch(() => ({}))) as {
      error?: { status?: string; details?: { errorCode?: string }[] };
    };
    const code = err.error?.details?.find((d) => d.errorCode)?.errorCode ?? err.error?.status;
    if (res.status === 404 || code === 'UNREGISTERED') return false;
    throw new Error(`FCM HTTP ${res.status} ${code ?? ''}`);
  }
}

export interface ApnsConfig {
  /** Contents of the AuthKey_XXXX.p8 file. */
  keyP8: string;
  keyId: string;
  teamId: string;
  bundleId: string;
  production: boolean;
}

/** APNs over HTTP/2 with a token (.p8) key; the JWT is reused for 50 min (Apple: 20–60). */
export class ApnsSender {
  private jwt?: { value: string; until: number };
  constructor(private readonly c: ApnsConfig) {}

  private auth() {
    if (this.jwt && Date.now() < this.jwt.until) return this.jwt.value;
    const value = signJwt(
      'ES256',
      { kid: this.c.keyId },
      { iss: this.c.teamId, iat: Math.floor(Date.now() / 1000) },
      this.c.keyP8,
    );
    this.jwt = { value, until: Date.now() + 50 * 60_000 };
    return value;
  }

  async sendAll(tokens: string[], m: PushMessage): Promise<{ gone: string[] }> {
    const host = this.c.production ? 'api.push.apple.com' : 'api.sandbox.push.apple.com';
    const session = connect(`https://${host}`);
    const payload = JSON.stringify({
      aps: {
        alert: { title: m.title, body: m.body },
        sound: 'default',
        ...(m.categoryId && { category: m.categoryId }),
      },
      body: m.data ?? {},
    });
    const gone: string[] = [];
    try {
      await Promise.all(
        tokens.map(
          (token) =>
            new Promise<void>((resolve, reject) => {
              const req = session.request({
                ':method': 'POST',
                ':path': `/3/device/${token}`,
                authorization: `bearer ${this.auth()}`,
                'apns-topic': this.c.bundleId,
                'apns-push-type': 'alert',
                'apns-priority': '10',
                'content-type': 'application/json',
              });
              let status = 0;
              let body = '';
              req.setTimeout(10_000, () => req.close());
              req.on('response', (h) => (status = Number(h[':status'])));
              req.on('data', (d) => (body += d));
              req.on('end', () => {
                if (status === 200) return resolve();
                const reason = (JSON.parse(body || '{}') as { reason?: string }).reason;
                if (status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered') {
                  gone.push(token);
                  return resolve();
                }
                reject(new Error(`APNs HTTP ${status} ${reason ?? ''}`));
              });
              req.on('error', reject);
              req.end(payload);
            }),
        ),
      );
    } finally {
      session.close();
    }
    return { gone };
  }
}

/** Android → FCM, iPhone → APNs. A platform without credentials is skipped (logged by the caller). */
export class NativePush implements PushSender {
  constructor(
    private readonly fcm: FcmSender | null,
    private readonly apns: ApnsSender | null,
    private readonly onSkip: (platform: string, n: number) => void = () => undefined,
  ) {}

  async send(targets: PushTarget[], message: PushMessage) {
    const invalidTokens: string[] = [];
    const android = targets.filter((t) => t.platform === 'android').map((t) => t.token);
    const ios = targets.filter((t) => t.platform === 'ios').map((t) => t.token);
    if (android.length && !this.fcm) this.onSkip('android', android.length);
    if (ios.length && !this.apns) this.onSkip('ios', ios.length);
    if (this.fcm)
      for (const t of android) if (!(await this.fcm.send(t, message))) invalidTokens.push(t);
    if (this.apns && ios.length)
      invalidTokens.push(...(await this.apns.sendAll(ios, message)).gone);
    return { invalidTokens };
  }
}
