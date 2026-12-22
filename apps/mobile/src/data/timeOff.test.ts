import { mockAgenda } from './agenda';
import { mockProfile } from './profile';
import { ids } from './mock/fixtures';
import { uid } from './mock/util';
import { atMinute } from '@/utils/agenda';

const DATE = '2030-03-11'; // Monday, separate from the demonstration's current day.
const at = (minute: number) => atMinute(DATE, minute);
const createdIds: string[] = [];

afterEach(async () => {
  for (const id of createdIds.splice(0)) await mockProfile.deleteTimeOff(id);
});

it('a day off saved in settings blocks slots, booking and the agenda summary; removal frees it', async () => {
  const before = await mockAgenda.getDay(DATE);
  const off = await mockProfile.createTimeOff({
    startsAt: at(0),
    endsAt: at(1440),
    reason: 'Feriado',
  });
  createdIds.push(off.id);
  expect((await mockAgenda.getDay(DATE)).timeOff).toEqual([off]);
  expect((await mockAgenda.getDay(DATE)).summary.freeSlotsCount).toBe(0);
  expect((await mockAgenda.getSlots(DATE, [ids.service.sessao])).slots).toEqual([]);
  await expect(
    mockAgenda.create({
      clientId: ids.client.beatriz,
      serviceIds: [ids.service.sessao],
      startsAt: at(600),
      isFitIn: false,
      notifyClient: false,
    }),
  ).rejects.toMatchObject({ code: 'SLOT_TAKEN' });
  await expect(
    mockAgenda.reschedule(uid(0x207), {
      startsAt: at(600),
      notifyClient: false,
    }),
  ).rejects.toMatchObject({ code: 'SLOT_TAKEN' });
  await mockProfile.deleteTimeOff(createdIds.pop()!);
  expect((await mockAgenda.getDay(DATE)).summary).toEqual(before.summary);
  expect((await mockAgenda.getSlots(DATE, [ids.service.sessao])).slots.length).toBeGreaterThan(0);
});

it('partial time off excludes overlapping services while keeping a start at its end', async () => {
  const off = await mockProfile.createTimeOff({ startsAt: at(600), endsAt: at(660), reason: null });
  createdIds.push(off.id);
  const { slots } = await mockAgenda.getSlots(DATE, [ids.service.sessao]);
  expect(slots.some((s) => s.startsAt === at(660))).toBe(true);
  expect(slots.some((s) => s.startsAt < at(660) && s.endsAt > at(600))).toBe(false);
});
