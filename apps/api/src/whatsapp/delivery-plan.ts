import { Link, NewsKind } from './links';
import { NewsData } from './news';

export type Pending = { id: string; kind: NewsKind; occurredAt: Date; data: NewsData };
export type Plan = { ids: string[]; drop: string[]; mode: 'SINGLE' | 'BUNDLE' | 'MISSED' | 'SUMMARY' } | { drop: string[]; waitUntil: Date | null };

const MINUTE = 60_000, DAY = 1440 * MINUTE;
/** Shift ends in WIB from field notes: morning 06-14, afternoon 14-22, night 22-06. One schedule until the partner confirms theirs. */
export const SHIFT_ENDS = [6, 14, 22].map(hour => hour * 60);
const BUNDLE_WINDOW = 10 * MINUTE;
const LATE = 30 * MINUTE;
const SUMMARY_NEAR = 60 * MINUTE;
/** The summary is recorded up to a minute after the shift ends. */
const SUMMARY_GRACE = 3 * MINUTE;

const WIB = 7 * 60 * MINUTE;
const dayStart = (at: Date) => Math.floor((at.getTime() + WIB) / DAY) * DAY - WIB;
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const minuteOf = (at: Date) => Math.floor((at.getTime() - dayStart(at)) / MINUTE);
/** The first moment after `at` with this WIB minute of the day. */
const next = (at: Date, minute: number) => {
  const today = dayStart(at) + minute * MINUTE;
  return new Date(today > at.getTime() ? today : today + DAY);
};

export function inQuiet(quiet: Link['quiet'], at: Date) {
  if (!quiet) return false;
  const now = minuteOf(at), start = minutes(quiet.start), end = minutes(quiet.end);
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** The end of the quiet hours `at` falls in, or `at` itself. */
export const afterQuiet = (quiet: Link['quiet'], at: Date) => quiet && inQuiet(quiet, at) ? next(at, minutes(quiet.end)) : at;

/** The moment when this much time outside quiet hours has passed. */
export function afterWaking(quiet: Link['quiet'], from: Date, duration: number) {
  for (let at = afterQuiet(quiet, from); ; at = afterQuiet(quiet, at)) {
    const night = quiet ? next(at, minutes(quiet.start)).getTime() : Infinity;
    if (night - at.getTime() >= duration) return new Date(at.getTime() + duration);
    duration -= night - at.getTime();
    at = new Date(night);
  }
}

/** The latest shift end at or before `at`. */
export function shiftEnd(at: Date) {
  const ends = [-1, 0].flatMap(day => SHIFT_ENDS.map(minute => dayStart(at) + day * DAY + minute * MINUTE));
  return new Date(Math.max(...ends.filter(end => end <= at.getTime())));
}

export const nextShiftEnd = (at: Date) => new Date(Math.min(...SHIFT_ENDS.map(minute => next(at, minute).getTime())));

/** The shift that ended at this moment. */
export const shiftName = (end: Date) => ({ 6: 'malam', 14: 'pagi', 22: 'siang' } as const)[minuteOf(end) / 60 as 6 | 14 | 22];

/** When this news may go out, apart from bundling. */
function due(item: Pending, link: Pick<Link, 'muted' | 'quiet'>) {
  const free = afterQuiet(link.quiet, item.occurredAt);
  if (free === item.occurredAt || item.kind === 'SUMMARY' || link.muted.includes('SUMMARY')) return free;
  const summary = shiftEnd(new Date(free.getTime() + SUMMARY_NEAR));
  return summary >= free ? new Date(summary.getTime() + SUMMARY_GRACE) : free;
}

export function planDelivery(pending: Pending[], link: Pick<Link, 'muted' | 'quiet' | 'lastNewsAt'>, now: Date): Plan {
  const wanted = pending.filter(item => !link.muted.includes(item.kind));
  const summaries = wanted.filter(item => item.kind === 'SUMMARY').sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
  const live = wanted.filter(item => item.kind !== 'SUMMARY' || item === summaries[0]);
  const drop = pending.filter(item => !live.includes(item)).map(item => item.id);
  if (!live.length) return { drop, waitUntil: null };
  if (inQuiet(link.quiet, now)) return { drop, waitUntil: afterQuiet(link.quiet, now) };
  if (summaries.length) return { ids: live.map(item => item.id), drop, mode: 'SUMMARY' };

  const ready = live.filter(item => due(item, link) <= now);
  if (!ready.length) return { drop, waitUntil: new Date(Math.min(...live.map(item => due(item, link).getTime()))) };
  const window = (link.lastNewsAt?.getTime() ?? 0) + BUNDLE_WINDOW;
  if (window > now.getTime()) return { drop, waitUntil: new Date(window) };
  const late = ready.some(item => now.getTime() - due(item, link).getTime() > LATE);
  return { ids: ready.map(item => item.id), drop, mode: late ? 'MISSED' : ready.length > 1 ? 'BUNDLE' : 'SINGLE' };
}
