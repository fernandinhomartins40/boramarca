import type { AssistantClaimBody, AssistantDevice, Id } from '@boramarca/shared';
import { newId, reply } from './mock/util';

/**
 * Voice assistant devices (Ajustes › Assistente): the ESP32 shows a 6-digit code, the professional
 * types it here (POST /assistant/devices); remove = the device stops working at once.
 */
export interface AssistantData {
  list(): Promise<AssistantDevice[]>;
  claim(body: AssistantClaimBody): Promise<AssistantDevice>;
  remove(id: Id): Promise<void>;
}

let devices: AssistantDevice[] = [];

export const mockAssistant: AssistantData = {
  async list() {
    return reply(devices);
  },
  async claim({ name }) {
    const d: AssistantDevice = {
      id: newId(),
      name,
      hardwareId: null,
      createdAt: new Date().toISOString(),
      lastSeenAt: null,
    };
    devices = [d, ...devices];
    return reply(d);
  },
  async remove(id) {
    devices = devices.filter((d) => d.id !== id);
    return reply(undefined);
  },
};
