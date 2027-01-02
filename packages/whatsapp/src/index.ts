// The only door in and out of WhatsApp (plan section 7). See README.md.
export { SEND_GUARD_DEFAULTS, WHATSAPP_WEBHOOK_SECRET_HEADER } from '@boramarca/shared';
export * from './types';
export { jidToE164, toProviderNumber } from './phone';
export { parseWebhookBody, mapConnectionState } from './webhook';
export { MotorGateway, type MotorGatewayOptions } from './motor-gateway';
export {
  FakeGateway,
  FakeClock,
  type Clock,
  type FakeInbound,
  type SentRecord,
  type PresenceRecord,
} from './fake-gateway';
export * from './guard';
export * from './outbox';
export * from './sender';
export const PACKAGE_NAME = '@boramarca/whatsapp';
