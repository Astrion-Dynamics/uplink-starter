import 'server-only';
import type { ReactNode } from 'react';
import { getUplinkJson } from './uplink';
import { UplinkOpenNowBadge } from './uplink-hours-client';

/**
 * lib/uplink-hours.tsx — written by the Uplink installer.
 *
 * The business's opening hours, from Uplink → Your business → Business info → Hours:
 *
 *   import UplinkHours, { UplinkOpenNow } from '@/lib/uplink-hours';
 *   <UplinkHours compact />   // footer: "Monday to Friday  9 am to 5 pm" lines
 *   <UplinkHours />           // contact page: every day, the note, upcoming holiday hours
 *   <UplinkOpenNow />         // "Open now · closes 5 pm", worked out in the visitor's browser
 *
 * Never write hours into site code: the person changes them in Uplink (or an
 * agent with the connector's set_business_hours) and they reach the site
 * without a deploy (the fetch is tagged uplink:business-info, which Uplink's
 * webhook revalidates, also when a holiday closure starts or ends). The
 * search-engine data for hours (schema.org openingHoursSpecification) is
 * already in Business info's json_ld, so render that once in the layout and
 * nothing more here.
 *
 * Renders nothing until hours are entered in Uplink (or if Uplink can't be
 * reached: `fallback` renders instead), so it is safe to add now. It matches
 * the site's Uplink theme through the --uplink-* variables <UplinkTheme />
 * renders; pass className to place it, or unstyled to style .uplink-hours
 * yourself. With repository backups, pass load={getUplinkJson} from
 * lib/uplink-backup. For a layout of your own, read getUplinkHours().
 */

type Loader = <T>(pathname: string) => Promise<T>;

export interface UplinkHoursPeriod {
  opens: string;
  closes: string;
}

export interface UplinkSpecialHours {
  starts_on: string;
  ends_on: string;
  label: string | null;
  closed: boolean;
  periods: UplinkHoursPeriod[];
  /** "December 24 to 26". */
  dates: string;
  /** "Closed" or "10 am to 2 pm". */
  hours: string;
}

export interface UplinkHoursData {
  kind: 'set' | 'always_open' | 'by_appointment' | 'none';
  time_zone: string | null;
  time_zone_label: string | null;
  weekly: { day: string; periods: UplinkHoursPeriod[] }[] | null;
  note: string | null;
  special: UplinkSpecialHours[];
  lines: { days: string; hours: string | null }[];
  summary: string | null;
  clock: '12h' | '24h';
}

const KINDS = ['set', 'always_open', 'by_appointment', 'none'];
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const TIME = /^([01][0-9]|2[0-4]):[0-5][0-9]$/;
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;
}

function periods(value: unknown): UplinkHoursPeriod[] {
  if (!Array.isArray(value)) return [];
  const out: UplinkHoursPeriod[] = [];
  for (const item of value.slice(0, 3)) {
    const p = (item ?? {}) as Record<string, unknown>;
    if (typeof p.opens === 'string' && typeof p.closes === 'string' && TIME.test(p.opens) && TIME.test(p.closes)) {
      out.push({ opens: p.opens, closes: p.closes });
    }
  }
  return out;
}

/** Reads `hours` from a GET /api/v1/business-info body; null when none are entered. */
export function readUplinkHours(raw: unknown): UplinkHoursData | null {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as Record<string, unknown>;
  if (typeof h.kind !== 'string' || !KINDS.includes(h.kind)) return null;
  const weekly = Array.isArray(h.weekly)
    ? h.weekly
        .map((row) => (row ?? {}) as Record<string, unknown>)
        .filter((row) => typeof row.day === 'string' && DAYS.includes(row.day))
        .map((row) => ({ day: row.day as string, periods: periods(row.periods) }))
    : null;
  const special: UplinkSpecialHours[] = [];
  for (const item of Array.isArray(h.special) ? h.special : []) {
    const s = (item ?? {}) as Record<string, unknown>;
    if (typeof s.starts_on !== 'string' || !DATE.test(s.starts_on)) continue;
    if (typeof s.ends_on !== 'string' || !DATE.test(s.ends_on)) continue;
    special.push({
      starts_on: s.starts_on,
      ends_on: s.ends_on,
      label: text(s.label, 80),
      closed: s.closed === true,
      periods: s.closed === true ? [] : periods(s.periods),
      dates: text(s.dates, 80) ?? s.starts_on,
      hours: text(s.hours, 120) ?? '',
    });
  }
  const lines: { days: string; hours: string | null }[] = [];
  for (const item of Array.isArray(h.lines) ? h.lines : []) {
    const l = (item ?? {}) as Record<string, unknown>;
    const days = text(l.days, 80);
    if (days) lines.push({ days, hours: text(l.hours, 120) });
  }
  return {
    kind: h.kind as UplinkHoursData['kind'],
    time_zone: text(h.time_zone, 64),
    time_zone_label: text(h.time_zone_label, 80),
    weekly: weekly && weekly.length === 7 ? weekly : null,
    note: text(h.note, 200),
    special,
    lines,
    summary: text(h.summary, 600),
    clock: h.clock === '24h' ? '24h' : '12h',
  };
}

/** The hours from GET /api/v1/business-info: null when none are entered or Uplink can't be reached. */
export async function getUplinkHours({ load = getUplinkJson }: { load?: Loader } = {}): Promise<UplinkHoursData | null> {
  try {
    const body = await load<{ data?: { hours?: unknown } }>('/api/v1/business-info');
    return readUplinkHours(body?.data?.hours);
  } catch {
    return null;
  }
}

const DAY_LABELS: Record<string, string> = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
};

/** "09:00" as the business writes it: "9 am", "1:30 pm", "noon", "midnight" (12-hour) or "09:00" (24-hour). */
export function formatUplinkTime(time: string, clock: '12h' | '24h'): string {
  if (clock === '24h') return time === '24:00' ? '00:00' : time;
  const [h, m] = time.split(':').map(Number);
  if ((h === 0 || h === 24) && m === 0) return 'midnight';
  if (h === 12 && m === 0) return 'noon';
  const hour = h % 12 === 0 ? 12 : h % 12;
  const suffix = h < 12 || h === 24 ? 'am' : 'pm';
  return (m === 0 ? String(hour) : hour + ':' + String(m).padStart(2, '0')) + ' ' + suffix;
}

function Periods({ list, clock }: { list: UplinkHoursPeriod[]; clock: '12h' | '24h' }) {
  if (list.length === 0) return <>Closed</>;
  if (list.length === 1 && list[0].opens === '00:00' && list[0].closes === '24:00') return <>Open 24 hours</>;
  return (
    <>
      {list.map((p, i) => (
        <span key={i} className="uplink-hours-period">
          {i > 0 ? ', ' : null}
          <time dateTime={p.opens}>{formatUplinkTime(p.opens, clock)}</time>
          {' to '}
          <time dateTime={p.closes === '24:00' ? '00:00' : p.closes}>{formatUplinkTime(p.closes, clock)}</time>
        </span>
      ))}
    </>
  );
}

const CSS =
  ':where(.uplink-hours){color:var(--uplink-color-text,inherit);font:inherit}' +
  ':where(.uplink-hours table,.uplink-hours dl){border-collapse:collapse;margin:0}' +
  ':where(.uplink-hours th,.uplink-hours td,.uplink-hours dt,.uplink-hours dd){padding:.125rem 1.25rem .125rem 0;margin:0;text-align:start;vertical-align:top;font-weight:inherit}' +
  ':where(.uplink-hours dl){display:grid;grid-template-columns:auto 1fr;column-gap:1.25rem}' +
  ':where(.uplink-hours [data-today]){font-weight:600}' +
  ':where(.uplink-hours-note,.uplink-hours-zone){margin:.5rem 0 0;color:var(--uplink-color-text-muted,currentColor)}' +
  ':where(.uplink-hours-special){margin:.75rem 0 0;padding:0;list-style:none}';

/** @component UplinkHours */
export default async function UplinkHours({
  compact = false,
  load = getUplinkJson,
  className,
  unstyled = false,
  fallback = null,
}: {
  /** Only the grouped lines, for a footer. */
  compact?: boolean;
  load?: Loader;
  className?: string;
  unstyled?: boolean;
  fallback?: ReactNode;
}) {
  const hours = await getUplinkHours({ load });
  if (!hours || hours.kind === 'none' || hours.lines.length === 0) return <>{fallback}</>;
  const classes = ['uplink-hours', className].filter(Boolean).join(' ');
  const style = unstyled ? null : (
    <style href="uplink-hours" precedence="low">
      {CSS}
    </style>
  );

  if (compact || hours.kind !== 'set' || !hours.weekly) {
    return (
      <>
        {style}
        <div className={classes} data-uplink-hours="1">
          <dl>
            {hours.lines.map((line) => (
              <div key={line.days} style={{ display: 'contents' }}>
                <dt>{line.days}</dt>
                <dd>{line.hours}</dd>
              </div>
            ))}
          </dl>
          {!compact && hours.note ? <p className="uplink-hours-note">{hours.note}</p> : null}
          {!compact ? <Special hours={hours} /> : null}
        </div>
      </>
    );
  }

  return (
    <>
      {style}
      <div className={classes} data-uplink-hours="1" data-uplink-time-zone={hours.time_zone ?? undefined}>
        <table>
          <tbody>
            {hours.weekly.map((row) => (
              <tr key={row.day} data-day={row.day}>
                <th scope="row">{DAY_LABELS[row.day]}</th>
                <td>
                  <Periods list={row.periods} clock={hours.clock} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {hours.time_zone_label ? <p className="uplink-hours-zone">Times are {hours.time_zone_label}.</p> : null}
        {hours.note ? <p className="uplink-hours-note">{hours.note}</p> : null}
        <Special hours={hours} />
      </div>
    </>
  );
}

function Special({ hours }: { hours: UplinkHoursData }) {
  if (hours.special.length === 0) return null;
  return (
    <ul className="uplink-hours-special">
      {hours.special.slice(0, 5).map((s) => (
        <li key={s.starts_on + s.ends_on}>
          <time dateTime={s.starts_on}>{s.dates}</time>
          {s.label ? ', ' + s.label : ''}: {s.hours}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Open now · closes 5 pm" or "Closed · opens 9 am Monday", worked out in the
 * visitor's browser from the business's time zone, so a cached page is never
 * wrong about now. Renders nothing until hours are entered.
 *
 * @component UplinkOpenNow
 */
export async function UplinkOpenNow({
  load = getUplinkJson,
  className,
  unstyled = false,
}: {
  load?: Loader;
  className?: string;
  unstyled?: boolean;
}) {
  const hours = await getUplinkHours({ load });
  if (!hours || hours.kind === 'none') return null;
  return <UplinkOpenNowBadge hours={hours} className={className} unstyled={unstyled} />;
}

export { UplinkHours };
