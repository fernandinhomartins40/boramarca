import { z } from 'zod';
import { Id, IsoDateTime } from './common';

/**
 * Voice assistant device (ESP32, firmware/assistente): announces Decisions and appointments out
 * loud, answers agenda questions and takes "sim/não" by voice. Pairing works like a TV: the device
 * shows/speaks a 6-digit code, the professional types it in the app (Ajustes › Assistente).
 *
 * Device routes authenticate with `Authorization: Bearer bmd_…` (the device token, not a JWT).
 * Besides the JSON routes below, the device uses two audio routes (not in `routes`):
 * - `POST /assistant/speech` `{ text }` → `audio/wav` (text to speech). Before pairing, header
 *   `x-pairing-secret` instead of the token (to speak the code)
 * - `POST /assistant/voice[?decisionId=]` body `audio/wav` (16 kHz, mono, 16-bit, ≤ 15 s) →
 *   `audio/wav` with the spoken answer; headers `x-bora-intent` and `x-bora-transcript`
 *   (URI-encoded).
 */
export const ASSISTANT_PAIR_TTL_SECONDS = 10 * 60;
export const ASSISTANT_PAIR_POLL_SECONDS = 3;
/** Appointments are announced this many minutes before they start. */
export const ASSISTANT_REMINDER_MINUTES = 10;
/** Longest wait of `GET /assistant/next` (long poll). */
export const ASSISTANT_NEXT_MAX_WAIT_SECONDS = 25;
export const ASSISTANT_VOICE_MAX_BYTES = 600_000;

export const PairingCode = z.string().regex(/^\d{6}$/, 'O código tem 6 dígitos');

// ---- POST /assistant/pair (device, public)
export const AssistantPairBody = z.object({
  /** Chip id (MAC), only for the list in the app. */
  hardwareId: z
    .string()
    .min(4)
    .max(64)
    .regex(/^[A-Za-z0-9:_-]+$/),
  firmware: z.string().max(40).optional(),
});
export type AssistantPairBody = z.infer<typeof AssistantPairBody>;
export const AssistantPairResponse = z.object({
  code: PairingCode,
  /** Kept by the device to poll; never shown. */
  pairingSecret: z.string(),
  expiresInSeconds: z.number().int(),
  pollEverySeconds: z.number().int(),
});
export type AssistantPairResponse = z.infer<typeof AssistantPairResponse>;

// ---- POST /assistant/pair/poll (device, public): `paired` comes once, with the device token.
export const AssistantPairPollBody = z.object({ pairingSecret: z.string().min(20).max(200) });
export type AssistantPairPollBody = z.infer<typeof AssistantPairPollBody>;
export const AssistantPairPollResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('paired'), deviceToken: z.string(), deviceName: z.string() }),
]);
export type AssistantPairPollResponse = z.infer<typeof AssistantPairPollResponse>;

// ---- Devices of the professional (app, JWT)
export const AssistantDevice = z.object({
  id: Id,
  name: z.string(),
  hardwareId: z.string().nullable(),
  createdAt: IsoDateTime,
  lastSeenAt: IsoDateTime.nullable(),
});
export type AssistantDevice = z.infer<typeof AssistantDevice>;
export const AssistantDeviceList = z.object({ items: z.array(AssistantDevice) });
export type AssistantDeviceList = z.infer<typeof AssistantDeviceList>;
/** POST /assistant/devices: the code the device is showing. */
export const AssistantClaimBody = z.object({
  code: PairingCode,
  name: z.string().trim().min(1).max(60).default('Assistente'),
});
export type AssistantClaimBody = z.infer<typeof AssistantClaimBody>;

// ---- GET /assistant/next?wait= (device): the next thing to say out loud, or `none` after the wait.
export const AssistantNextQuery = z.object({
  wait: z.coerce.number().int().min(0).max(ASSISTANT_NEXT_MAX_WAIT_SECONDS).default(20),
});
export type AssistantNextQuery = z.infer<typeof AssistantNextQuery>;
export const AssistantAnnouncement = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({
    kind: z.literal('decision'),
    id: z.string(),
    text: z.string(),
    /** The device listens right after speaking and posts the answer with `?decisionId=`. */
    decisionId: Id,
  }),
  z.object({ kind: z.literal('reminder'), id: z.string(), text: z.string() }),
]);
export type AssistantAnnouncement = z.infer<typeof AssistantAnnouncement>;

export const AssistantSpeechBody = z.object({ text: z.string().trim().min(1).max(600) });
export type AssistantSpeechBody = z.infer<typeof AssistantSpeechBody>;
export const AssistantVoiceQuery = z.object({ decisionId: Id.optional() });
export type AssistantVoiceQuery = z.infer<typeof AssistantVoiceQuery>;
