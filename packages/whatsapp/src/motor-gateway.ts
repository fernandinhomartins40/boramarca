import { WhatsAppStatus } from '@boramarca/shared';
import { jidToE164, toProviderNumber } from './phone';
import {
  WhatsAppGatewayError,
  type GatewayStatus,
  type WebhookEvent,
  type WhatsAppGateway,
} from './types';
import { parseWebhookBody } from './webhook';

export interface MotorGatewayOptions {
  /** e.g. `http://motor:8086` (env `MOTOR_BASE_URL`). */
  baseUrl: string;
  /** Env `MOTOR_API_KEY`, sent as `Authorization: Bearer`. */
  apiKey: string;
  fetch?: typeof fetch;
}

type Json = Record<string, unknown>;

/** Opening the engine plus WhatsApp's answer; a text also waits for WhatsApp's confirmation. */
const TIMEOUT_MS = 60_000;

/** Adapter for our own WhatsApp engine service (apps/motor). */
export class MotorGateway implements WhatsAppGateway {
  private readonly fetch: typeof fetch;

  constructor(private readonly opts: MotorGatewayOptions) {
    this.fetch = opts.fetch ?? ((...args) => globalThis.fetch(...args));
  }

  private async request(
    method: 'GET' | 'POST' | 'DELETE',
    instance: string,
    action = '',
    body?: Json,
  ): Promise<Json> {
    const route = `${method} /sessions${action}`; // no instance or phone in errors
    let res: Response;
    let data: Json | null;
    try {
      res = await this.fetch(
        `${this.opts.baseUrl.replace(/\/+$/, '')}/sessions/${encodeURIComponent(instance)}${action}`,
        {
          method,
          headers: {
            authorization: `Bearer ${this.opts.apiKey}`,
            'content-type': 'application/json',
          },
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      data = (await res.json().catch(() => null)) as Json | null;
    } catch {
      throw new WhatsAppGatewayError(`Motor indisponível (${route})`, 'network_error');
    }
    if (res.ok && data) return data;
    const code = data?.error;
    throw new WhatsAppGatewayError(
      `Motor respondeu ${res.status} em ${route}${typeof code === 'string' ? ` (${code})` : ''}`,
      code === 'not_found' || code === 'not_connected' || code === 'pairing_unavailable'
        ? code
        : 'provider_error',
      res.status,
    );
  }

  private text(data: Json, field: string, route: string): string {
    const v = data[field];
    if (typeof v === 'string' && v) return v;
    throw new WhatsAppGatewayError(`Motor respondeu sem "${field}" em ${route}`, 'provider_error');
  }

  async createSession(instance: string) {
    await this.request('POST', instance);
  }

  async getQrCode(instance: string) {
    const d = await this.request('GET', instance, '/qr');
    return { qr: this.text(d, 'qr', '/qr'), expiresAt: this.text(d, 'expiresAt', '/qr') };
  }

  async getPairingCode(instance: string, phone: string) {
    const d = await this.request('POST', instance, '/pairing', { phone: toProviderNumber(phone) });
    return {
      code: this.text(d, 'code', '/pairing'),
      expiresAt: this.text(d, 'expiresAt', '/pairing'),
    };
  }

  async getStatus(instance: string): Promise<GatewayStatus> {
    const d = await this.request('GET', instance);
    const status = WhatsAppStatus.safeParse(d.status);
    return {
      status: status.success ? status.data : 'error',
      phone: d.phone ? jidToE164(`${String(d.phone)}@s.whatsapp.net`) : null,
      profileName: (d.profileName as string | null) ?? null,
      profilePictureUrl: (d.profilePictureUrl as string | null) ?? null,
    };
  }

  async disconnect(instance: string) {
    await this.request('POST', instance, '/logout');
  }

  async deleteInstance(instance: string) {
    await this.request('DELETE', instance);
  }

  async sendText(instance: string, toPhone: string, text: string) {
    const d = await this.request('POST', instance, '/text', {
      to: toProviderNumber(toPhone),
      text,
    });
    return { providerMessageId: this.text(d, 'id', '/text') };
  }

  async sendPresence(instance: string, toPhone: string, durationMs: number) {
    await this.request('POST', instance, '/typing', {
      to: toProviderNumber(toPhone),
      ms: Math.round(durationMs),
    });
  }

  parseWebhook(body: unknown): WebhookEvent {
    return parseWebhookBody(body);
  }
}
