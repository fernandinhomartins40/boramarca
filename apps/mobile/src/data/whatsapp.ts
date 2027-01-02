import type { WebLinkResponse, WhatsAppStatus, WhatsAppStatusResponse } from '@boramarca/shared';
import { DEMO_PHONE, professional } from './mock/fixtures';
import { minutesFromNow, nowIso, reply } from './mock/util';

/**
 * WhatsApp connection (prompt 02). The pairing (code or QR) happens on the web panel; the app opens
 * it with a one-time, already logged-in address and follows the status.
 * Status flow: waiting_qr → connecting → connected | error; `disconnected` after a drop.
 */
export interface WhatsAppData {
  /** One-time address of the web page that connects the WhatsApp (valid for a few minutes). */
  createWebLink(): Promise<WebLinkResponse>;
  getStatus(): Promise<WhatsAppStatusResponse>;
  disconnect(): Promise<void>;
}

/** Mock connection state. Starts connected (demo account); dev menu can drop it. */
export const mockWhatsAppState = {
  status: 'connected' as WhatsAppStatus,
  /** When the web page was opened: the mock walks waiting_qr → connecting → connected by time. */
  startedAt: 0,
  /** Force the next pairing to end in `error` ("Tentar de novo" path). */
  failNextPairing: false,
  errorMessage: null as string | null,
};

const WAIT_MS = 6000;
const CONNECT_MS = 3000;

function current(): WhatsAppStatusResponse {
  const s = mockWhatsAppState;
  if (s.startedAt && (s.status === 'waiting_qr' || s.status === 'connecting')) {
    const elapsed = Date.now() - s.startedAt;
    if (elapsed > WAIT_MS + CONNECT_MS) {
      s.status = s.failNextPairing ? 'error' : 'connected';
      s.errorMessage = s.failNextPairing ? 'Não conseguimos conectar. Tente de novo.' : null;
      s.failNextPairing = false;
    } else if (elapsed > WAIT_MS) s.status = 'connecting';
  }
  const connected = s.status === 'connected';
  return {
    status: s.status,
    phone: connected ? DEMO_PHONE : null,
    profileName: connected ? professional.name : null,
    profilePictureUrl: null,
    errorMessage: s.status === 'error' ? s.errorMessage : null,
    updatedAt: nowIso(),
  };
}

export const mockWhatsApp: WhatsAppData = {
  async createWebLink() {
    Object.assign(mockWhatsAppState, {
      status: 'waiting_qr',
      startedAt: Date.now(),
      errorMessage: null,
    });
    return reply({
      url: 'https://boramarca.com.br/conectar#c=demo',
      expiresAt: minutesFromNow(5),
    });
  },
  async getStatus() {
    return reply(current());
  },
  async disconnect() {
    Object.assign(mockWhatsAppState, { status: 'disconnected', startedAt: 0 });
    return reply(undefined);
  },
};
