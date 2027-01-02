import fs from 'node:fs/promises';
import path from 'node:path';

/** Same header the API checks (packages/shared WHATSAPP_WEBHOOK_SECRET_HEADER). */
const SECRET_HEADER = 'x-boramarca-webhook-secret';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_BACKOFF_MS = 30_000;

export interface WebhookTarget {
  /** e.g. `http://api:3333`. */
  baseUrl: string;
  secret: string;
}

/**
 * Webhooks of one number, in order, kept on disk until the API answers: WhatsApp considers a
 * message delivered as soon as the engine gets it, so one lost here (API deploying) is lost for good.
 */
export class Outbox {
  private readonly dir: string;
  private readonly url: string;
  private readonly secret: string;
  private seq = 0;
  private running: Promise<void> | null = null;
  private closed = false;
  private wake: (() => void) | null = null;

  constructor(dir: string, instance: string, target: WebhookTarget) {
    this.dir = dir;
    this.url = `${target.baseUrl.replace(/\/+$/, '')}/v1/webhooks/whatsapp/${instance}`;
    this.secret = target.secret;
  }

  async push(event: string, instance: string, data: unknown) {
    if (this.closed) return;
    const name = `${Date.now()}-${String(this.seq++).padStart(8, '0')}.json`;
    await fs.mkdir(this.dir, { recursive: true });
    const tmp = path.join(this.dir, `${name}.tmp`);
    const body = { event, instance, data, date_time: new Date().toISOString() };
    await fs.writeFile(tmp, JSON.stringify(body), { mode: 0o600 });
    await fs.rename(tmp, path.join(this.dir, name));
    this.flush();
  }

  /** Delivers what is waiting, including files left by a previous run. */
  flush() {
    if (this.closed) return;
    this.running ??= this.drain().finally(() => {
      this.running = null;
    });
  }

  async close() {
    this.closed = true;
    this.wake?.();
    await this.running;
  }

  private async next(): Promise<string | undefined> {
    const names = await fs.readdir(this.dir).catch(() => [] as string[]);
    return names.filter((n) => n.endsWith('.json')).sort()[0];
  }

  private async drain() {
    let failures = 0;
    for (let name = await this.next(); name && !this.closed; name = await this.next()) {
      const file = path.join(this.dir, name);
      const body = await fs.readFile(file).catch(() => null);
      const expired = Date.now() - Number(name.split('-')[0]) > MAX_AGE_MS;
      if (!body || expired || (await this.deliver(body))) {
        if (expired) console.error('[webhook] descartado depois de 24 h sem resposta da API');
        await fs.rm(file, { force: true });
        failures = 0;
        continue;
      }
      await this.sleep(Math.min(MAX_BACKOFF_MS, 500 * 2 ** failures++));
    }
  }

  /** True when the file is done: delivered, or refused in a way a retry cannot fix. */
  private async deliver(body: Buffer): Promise<boolean> {
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [SECRET_HEADER]: this.secret },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(30_000),
      });
      await res.body?.cancel();
      if (res.ok) return true;
      console.error(`[webhook] a API respondeu ${res.status}`);
      return res.status === 400 || res.status === 413 || res.status === 422;
    } catch {
      return false;
    }
  }

  private sleep(ms: number) {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      timer.unref();
      this.wake = done;
    });
  }
}
