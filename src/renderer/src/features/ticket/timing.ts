// Time in force and trading session in the order ticket: the GTD expiry (a New York wall time,
// typed or defaulting to the next session close) and the input of the shared rules
// (shared/orderTiming.ts) the chips are checked against. Pure, so it can be unit tested.

import { NEW_YORK, zonedParts, zonedToUtc, type TimingInput } from '@shared/orderTiming';
import { parseTypedTime, type Clock, type TimeFormat } from '@shared/timeFormat';
import type { ContractRef, TradingSession } from '@shared/types';
import type { TicketState } from '../../state/store';

/** A New York wall time: "20261009", "16:00". */
export interface EasternTime {
  ymd: string;
  hhmm: string;
}

/** Trading hours from contract details, for the default expiry. */
export interface SessionHours {
  /** IB's liquidHours: "20261005:0930-20261005:1600;20261006:CLOSED", in `timeZoneId`. */
  liquidHours?: string;
  timeZoneId?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

function addDays(ymd: string, days: number): string {
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) + days));
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

/** Longer than any regular session: since the 23x5 hours IB sometimes lists a whole 21:00–20:00 day as liquid hours. */
const MAX_LIQUID_MS = 12 * 3_600_000;

/**
 * The end of the first trading day in IB's liquidHours whose regular session has not ended at
 * `now` (unix ms), if any. A day may have several ranges ("0930-1200;1300-1610" on exchanges with
 * a lunch break): the day closes at its last one. A range longer than MAX_LIQUID_MS is no regular
 * session ("20261213:2100-20261214:2000"): that day counts as closing at 16:00 on its last date.
 */
function closeFromLiquidHours(now: number, liquidHours: string, timeZone: string): number | undefined {
  /** Last range end per trading date (yyyyMMdd sorts as a string). */
  const closes = new Map<string, number>();
  for (const item of liquidHours.split(';')) {
    const date = item.slice(0, 8);
    // Older servers send "20261005:0930-1600", without the date on the end time.
    for (const range of item.split(',')) {
      const m = /^(?:\d{8}:)?(\d{2})(\d{2})-(?:(\d{8}):)?(\d{2})(\d{2})$/.exec(range.trim());
      if (!m) continue;
      const start = zonedToUtc(date, `${m[1]}:${m[2]}`, timeZone);
      let end = zonedToUtc(m[3] ?? date, `${m[4]}:${m[5]}`, timeZone);
      if (end - start > MAX_LIQUID_MS) end = zonedToUtc(m[3] ?? date, '16:00', timeZone);
      closes.set(date, Math.max(closes.get(date) ?? end, end));
    }
  }
  const date = [...closes.keys()].sort().find((d) => closes.get(d)! > now);
  return date == null ? undefined : closes.get(date);
}

/**
 * Default GTD expiry: the close of the current regular session, or of the next one once it has
 * closed. IB's liquidHours make holidays and early closes count; without them (or with a time
 * zone Intl does not know) weekdays close at 16:00 ET.
 */
export function nextSessionClose(now: number, hours: SessionHours = {}): EasternTime {
  if (hours.liquidHours) {
    try {
      const end = closeFromLiquidHours(now, hours.liquidHours, hours.timeZoneId || NEW_YORK);
      if (end != null) {
        const { ymd, hhmm } = zonedParts(end, NEW_YORK);
        return { ymd, hhmm };
      }
    } catch {
      // unknown time zone name: fall back to weekdays
    }
  }
  const ny = zonedParts(now, NEW_YORK);
  let { ymd, weekday } = ny;
  const weekdayOpen = weekday >= 1 && weekday <= 5 && ny.hhmm < '16:00';
  if (!weekdayOpen) {
    do {
      ymd = addDays(ymd, 1);
      weekday = (weekday + 1) % 7;
    } while (weekday === 0 || weekday === 6);
  }
  return { ymd, hhmm: '16:00' };
}

/** { ymd: '20261009', hhmm: '16:00' } -> "2026-10-09T16:00" (a datetime-local value). */
export function toLocalInput(t: EasternTime): string {
  return `${t.ymd.slice(0, 4)}-${t.ymd.slice(4, 6)}-${t.ymd.slice(6, 8)}T${t.hhmm}`;
}

/** "2026-10-09T16:00" -> { ymd: '20261009', hhmm: '16:00' }; null when not a valid date-time. */
export function fromLocalInput(s: string): EasternTime | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(s.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || h > 23 || mi > 59) return null;
  return { ymd: `${m[1]}${m[2]}${m[3]}`, hhmm: `${m[4]}:${m[5]}` };
}

/** The ticket's GTD expiry: the typed one, or the default while nothing was typed (null). */
export function goodTillTime(goodTill: string | null, now: number, hours?: SessionHours): EasternTime | null {
  return goodTill == null ? nextSessionClose(now, hours) : fromLocalInput(goodTill);
}

export const easternToUtc = (t: EasternTime): number => zonedToUtc(t.ymd, t.hhmm, NEW_YORK);

/** The ticket as the shared TIF / session rules see it. */
export function ticketTiming(t: TicketState, contract: ContractRef, session: TradingSession, goodTill: EasternTime | null): TimingInput {
  return {
    contract,
    orderType: t.orderType,
    tif: t.tif,
    session,
    // Brackets cannot be attached when modifying (buildOrderRequest drops them).
    bracket: t.bracket && t.modifyingOrderId == null,
    iceberg: t.iceberg,
    condition: t.condition,
    goodAfter: t.goodAfter,
    goodTill: goodTill ? easternToUtc(goodTill) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Good-after time (a New York wall time the user types)

/**
 * The good-after field when it does not have the focus: a time it can read ("09:35", "9:35 pm")
 * in the user's format ("09:35 AM", "上午 09:35", "09:35"); anything else as typed, so the mistake
 * stays visible next to the error. In the 12-hour format "3:55" is not a time it can read (AM or
 * PM?), so it stays "3:55" rather than turning into "03:55 AM"; "03:55" is the stored 24-hour time
 * (a typed one is kept as "3:55", see goodAfterCommit).
 */
export function goodAfterDisplay(value: string, clock: Clock): string {
  const time = parseTypedTime(value, clock.format);
  return time ? clock.wall(time) : value;
}

/** What the field keeps of a keystroke or paste: digits, separators and the AM / PM / 上午 / 下午 markers. */
export function goodAfterInput(v: string): string {
  return v.replace(/[^\d:：\s.aApPmM上下午]/g, '').slice(0, 12);
}

/**
 * The field's text after an input event. While an IME composes (pinyin "shangwu" on its way to
 * 上午) the text is kept as the IME wrote it: filtering it would replace the marked text and end
 * the composition. The filter applies again once the composition ends.
 */
export function goodAfterTyping(v: string, composing: boolean): string {
  return composing ? v : goodAfterInput(v);
}

/**
 * What the ticket keeps of the field's text, as it is typed and when the field is left: a time it
 * can read as 24-hour "HH:MM" (what IB gets), else the text as typed (an ambiguous "3:55" in the
 * 12-hour format stays as typed and fails on submit). The 12-hour clock writes "03:55 PM" too, so
 * there a typed "03:55" without AM / PM is just as ambiguous; kept as typed it would read as the
 * stored 24-hour 03:55, so it is kept as "3:55", which parseTypedTime turns down in that format.
 */
export function goodAfterCommit(value: string, format: TimeFormat): string {
  const zeroHour = format === '12h' ? /^0([1-9][:：]\d{2})$/.exec(value.trim()) : null;
  if (zeroHour) return zeroHour[1];
  return parseTypedTime(value, format) ?? value;
}
