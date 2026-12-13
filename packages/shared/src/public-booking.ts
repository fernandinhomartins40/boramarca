import { z } from 'zod';
import { Cents, DateOnly, Id, IsoDateTime, PhoneE164, Timezone } from './common';

export const BookingSlug = z
  .string()
  .min(3)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const PublicBookingParams = z.object({ slug: BookingSlug });
export const PublicBookingProfile = z.object({
  name: z.string(),
  timezone: Timezone,
  professionals: z.array(z.object({ id: Id, name: z.string() })),
  services: z.array(
    z.object({
      id: Id,
      professionalId: Id,
      name: z.string(),
      durationMin: z.number().int(),
      priceCents: Cents,
    }),
  ),
});
export const PublicSlotsQuery = z.object({ professionalId: Id, serviceId: Id, date: DateOnly });
export const PublicBookingRequest = z.object({
  professionalId: Id,
  serviceId: Id,
  startsAt: IsoDateTime,
  name: z.string().trim().min(1).max(120),
  phone: PhoneE164,
});
export const PublicBookingChallenge = z.object({ token: Id, expiresInSeconds: z.number().int() });
export const PublicBookingConfirm = z.object({ token: Id, code: z.string().regex(/^\d{6}$/) });
export const PublicBookingReceipt = z.object({
  id: Id,
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  priceCents: Cents,
});
export type PublicBookingReceipt = z.infer<typeof PublicBookingReceipt>;
export type PublicBookingRequest = z.infer<typeof PublicBookingRequest>;

export const PublicBookingSettings = z.object({ slug: BookingSlug.nullable() });
