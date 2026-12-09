'use client';

import { useEffect, useState } from 'react';

/**
 * lib/uplink-hours-client.tsx — written by the Uplink installer. The browser
 * half of <UplinkOpenNow /> (lib/uplink-hours.tsx), which reads the hours on
 * the server and hands them here.
 *
 * It works out whether the business is open from the visitor's clock and the
 * business's time zone, so a cached page is never wrong about now, and checks
 * again every minute. Special hours (a holiday closure) win over the week. It
 * also marks today's row of <UplinkHours /> on the same page (data-today).
 * Until it knows, it keeps its line's height, so nothing below it moves.
 */

interface Period {
  opens: string;
  closes: string;
}

export interface UplinkOpenNowHours {
  kind: string;
  time_zone: string | null;
  weekly: { day: string; periods: Period[] }[] | null;
  special: { starts_on: string; ends_on: string; closed: boolean; periods: Period[] }[];
  clock: '12h' | '24h';
}

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const DAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function minutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function formatTime(time: string, clock: '12h' | '24h'): string {
  if (clock === '24h') return time === '24:00' ? '00:00' : time;
  const [h, m] = time.split(':').map(Number);
  if ((h === 0 || h === 24) && m === 0) return 'midnight';
  if (h === 12 && m === 0) return 'noon';
  const hour = h % 12 === 0 ? 12 : h % 12;
  const suffix = h < 12 || h === 24 ? 'am' : 'pm';
  return (m === 0 ? String(hour) : hour + ':' + String(m).padStart(2, '0')) + ' ' + suffix;
}

/** The business's date (YYYY-MM-DD), weekday (0 = Monday) and minute of the day at `now`. */
function localNow(timeZone: string, now: Date): { date: string; weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    date: get('year') + '-' + get('month') + '-' + get('day'),
    weekday: DAY_LABELS.indexOf(get('weekday')),
    minute: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
  };
}

function addDays(date: string, days: number): string {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The periods on a date: a special entry covering it wins over the weekly table. */
function periodsOn(hours: UplinkOpenNowHours, date: string, weekday: number): Period[] {
  const special = hours.special.find((s) => s.starts_on <= date && date <= s.ends_on);
  if (special) return special.closed ? [] : special.periods;
  return hours.weekly?.[weekday]?.periods ?? [];
}

/** When a period ends, in minutes from the start of its own day (past midnight runs over 1440). */
function endOf(p: Period): number {
  const opens = minutes(p.opens);
  const closes = minutes(p.closes);
  return closes <= opens ? closes + 1440 : closes;
}

export type OpenState =
  | { open: true; closes: string | null }
  | { open: false; opens: string | null; day: 'today' | 'tomorrow' | string | null };

/** Open or closed at `now`, with when that changes. Exported for tests. */
export function openState(hours: UplinkOpenNowHours, now: Date = new Date()): OpenState | null {
  if (hours.kind === 'always_open') return { open: true, closes: null };
  if (hours.kind !== 'set' || !hours.time_zone || !hours.weekly) return null;
  const today = localNow(hours.time_zone, now);
  const yesterday = addDays(today.date, -1);
  const lastNight = periodsOn(hours, yesterday, (today.weekday + 6) % 7).find(
    (p) => endOf(p) > 1440 && today.minute < endOf(p) - 1440,
  );
  if (lastNight) return { open: true, closes: lastNight.closes };
  const current = periodsOn(hours, today.date, today.weekday).find(
    (p) => minutes(p.opens) <= today.minute && today.minute < endOf(p),
  );
  if (current) {
    const allDay = current.opens === '00:00' && current.closes === '24:00';
    const tomorrow = periodsOn(hours, addDays(today.date, 1), (today.weekday + 1) % 7);
    const runsOn = allDay && tomorrow.some((p) => p.opens === '00:00');
    return { open: true, closes: runsOn ? null : current.closes };
  }
  for (let ahead = 0; ahead < 8; ahead += 1) {
    const date = addDays(today.date, ahead);
    const weekday = (today.weekday + ahead) % 7;
    const next = periodsOn(hours, date, weekday)
      .filter((p) => ahead > 0 || minutes(p.opens) > today.minute)
      .sort((a, b) => minutes(a.opens) - minutes(b.opens))[0];
    if (next) {
      const day = ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : DAY_LABELS[weekday];
      return { open: false, opens: next.opens, day };
    }
  }
  return { open: false, opens: null, day: null };
}

function describe(state: OpenState, clock: '12h' | '24h'): string {
  // "=== true" so the union narrows on sites that build with strict off.
  if (state.open === true) return state.closes ? 'Open now · closes ' + formatTime(state.closes, clock) : 'Open now';
  if (!state.opens) return 'Closed';
  const when = state.day === 'today' ? '' : ' ' + state.day;
  return 'Closed · opens ' + formatTime(state.opens, clock) + when;
}

const STYLE =
  ':where(.uplink-open-now){display:inline-flex;align-items:center;gap:.5em;min-height:1lh;font:inherit;color:var(--uplink-color-text,inherit)}' +
  ':where(.uplink-open-now)::before{content:"";width:.5em;height:.5em;border-radius:9999px;background:currentColor;opacity:.5}' +
  ':where(.uplink-open-now[data-open="true"])::before{background:var(--uplink-color-success,#16a34a);opacity:1}' +
  ':where(.uplink-open-now:empty)::before{content:none}';

export function UplinkOpenNowBadge({
  hours,
  className,
  unstyled = false,
}: {
  hours: UplinkOpenNowHours;
  className?: string;
  unstyled?: boolean;
}) {
  const [state, setState] = useState<OpenState | null>(null);

  useEffect(() => {
    const update = () => {
      setState(openState(hours));
      if (hours.time_zone) {
        const weekday = localNow(hours.time_zone, new Date()).weekday;
        document.querySelectorAll('[data-uplink-hours] [data-day]').forEach((row) => {
          if (row.getAttribute('data-day') === DAYS[weekday]) row.setAttribute('data-today', '');
          else row.removeAttribute('data-today');
        });
      }
    };
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, [hours]);

  if (hours.kind === 'by_appointment') {
    return <span className={['uplink-open-now', className].filter(Boolean).join(' ')}>By appointment</span>;
  }
  return (
    <>
      {unstyled ? null : (
        <style href="uplink-open-now" precedence="low">
          {STYLE}
        </style>
      )}
      <span
        className={['uplink-open-now', className].filter(Boolean).join(' ')}
        data-uplink-open-now=""
        data-open={state ? String(state.open) : undefined}
        aria-live="polite"
        style={{ minHeight: '1lh' }}
      >
        {state ? describe(state, hours.clock) : null}
      </span>
    </>
  );
}
