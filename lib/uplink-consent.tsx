'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import type { CookieConsentConfig } from 'vanilla-cookieconsent';
import 'vanilla-cookieconsent/dist/cookieconsent.css';

/**
 * lib/uplink-consent.tsx — written by the Uplink installer.
 *
 * The browser half of <UplinkIntegrations /> (lib/uplink-integrations.tsx).
 * It loads the analytics tags and cookie banner set up in Uplink →
 * Integrations, in the order Uplink gives, and holds every tag that needs
 * consent until the visitor allows its category.
 *
 *   • Uplink builds every script. This file never assembles one: it checks the
 *     shape, then injects exactly what /api/v1/integrations returned.
 *   • The Uplink cookie banner is the open-source CookieConsent library
 *     (vanilla-cookieconsent, MIT). Its settings arrive as data; every string
 *     is HTML-escaped here before the library sees it.
 *   • Every tag marked requires_consent loads only once its category is
 *     granted; while a banner asks, Uplink marks Google's tags so too. This
 *     file also sends Google the consent update. An unknown consent adapter
 *     means "not granted".
 *   • A visitor the banner does not ask (Uplink → Integrations → Who is asked)
 *     is told instead: a small notice names the purposes and companies, links
 *     Cookie settings, and its Close records nothing. It shows again when the
 *     purposes or companies change. Global Privacy Control (GPC) counts as
 *     "no" to analytics and marketing for such a visitor, with no notice.
 *   • Switching a category off takes effect at once: its cookies are erased
 *     and the page reloads without its tags.
 *   • Nothing loads on /uplink — the studio is not site traffic.
 *   • The Uplink credit, when Uplink sends one, is one console message for
 *     developers who open the browser's tools. Nothing a visitor sees.
 *
 * Put <CookieSettingsLink /> in the footer so visitors can change their mind.
 */

// ── Types (mirror GET /api/v1/integrations) ─────────────────────────────────

type ConsentCategory = 'necessary' | 'analytics' | 'marketing' | 'functional';
type Strategy = 'beforeInteractive' | 'afterInteractive' | 'lazyOnload';

interface IntegrationScript {
  id: string;
  strategy: Strategy;
  src?: string;
  inline?: string;
  attributes?: Record<string, string>;
}

interface BannerCategory {
  key: ConsentCategory;
  label: string;
  description: string;
  read_only: boolean;
  services: { provider: string; label: string; cookies: { name: string; purpose: string; duration: string }[] }[];
}

interface UplinkBanner {
  adapter: 'uplink';
  revision: number;
  position: 'bottom-bar' | 'bottom-left' | 'bottom-right' | 'center';
  /** site: the site's own Uplink theme (its --uplink-* variables); accent is then unused. */
  theme: 'light' | 'dark' | 'site';
  accent: string;
  floating_button: boolean;
  /** Who is asked. Absent from older answers (and backups), which means always. */
  show?: 'always' | 'where_required' | 'never';
  /** Where the law asks first: ISO countries, or CC-SS for one region (CA-QC). */
  ask_first_in?: string[];
  /** Where Reject all sits beside Accept all on the first screen. */
  reject_on_first_layer_in?: string[];
  text: Record<'title' | 'description' | 'accept_all' | 'reject_all' | 'choose' | 'save', string>;
  links: { privacy_policy: string | null; cookie_policy: string | null };
  categories: BannerCategory[];
  /** What a visitor who is not asked is told. Absent from older answers. */
  notice?: BannerNotice | null;
  /** The languages it speaks, English first. Absent from older answers: English only. */
  languages?: BannerLanguage[];
  /** What a visitor reads in each other language: same keys, same revision. */
  translations?: Partial<Record<BannerLanguage, BannerWords>>;
}

type BannerLanguage = 'en' | 'fr';

/** Everything a visitor reads, in one language. */
interface BannerWords {
  text: UplinkBanner['text'];
  categories: BannerCategory[];
  notice?: BannerNotice | null;
}

/** Shown as before + a Cookie settings button + after, with Close. */
interface BannerNotice {
  key: string;
  label: string;
  before: string;
  link: string;
  after: string;
  close: string;
}

interface IntegrationEntry {
  provider: string;
  consent_category: ConsentCategory;
  requires_consent: boolean;
  scripts: IntegrationScript[];
  consent: { adapter: string } | null;
}

export interface UplinkIntegrationsData {
  consent_default: IntegrationScript | null;
  integrations: IntegrationEntry[];
}

/** Checked by lib/uplink-integrations.tsx before it gets here. */
export interface UplinkCredit {
  name: string;
  url: string;
  message: string;
}

// ── Checking what arrived ───────────────────────────────────────────────────

const STRATEGIES: Strategy[] = ['beforeInteractive', 'afterInteractive', 'lazyOnload'];
const CATEGORIES: ConsentCategory[] = ['necessary', 'analytics', 'marketing', 'functional'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseScript(value: unknown): IntegrationScript | null {
  if (!isRecord(value)) return null;
  const { id, strategy, src, inline, attributes } = value;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  if (!STRATEGIES.includes(strategy as Strategy)) return null;
  if (src !== undefined && (typeof src !== 'string' || !src.startsWith('https://'))) return null;
  if (inline !== undefined && typeof inline !== 'string') return null;
  if ((src === undefined) === (inline === undefined)) return null;
  const attrs: Record<string, string> = {};
  if (attributes !== undefined) {
    if (!isRecord(attributes)) return null;
    for (const [name, attr] of Object.entries(attributes)) {
      if (!/^data-[a-z-]{1,40}$/.test(name) || typeof attr !== 'string') return null;
      attrs[name] = attr;
    }
  }
  return { id, strategy: strategy as Strategy, src: src as string | undefined, inline: inline as string | undefined, attributes: attrs };
}

/** The response's data, checked. Anything unexpected is left out, never guessed at. */
export function parseIntegrationsData(value: unknown): UplinkIntegrationsData | null {
  if (!isRecord(value) || !Array.isArray(value.integrations)) return null;
  const consentDefault = value.consent_default == null ? null : parseScript(value.consent_default);
  const integrations: IntegrationEntry[] = [];
  for (const item of value.integrations) {
    if (!isRecord(item) || typeof item.provider !== 'string' || !Array.isArray(item.scripts)) continue;
    const scripts = item.scripts.map(parseScript);
    if (scripts.some((script) => script === null)) continue;
    integrations.push({
      provider: item.provider,
      consent_category: CATEGORIES.includes(item.consent_category as ConsentCategory)
        ? (item.consent_category as ConsentCategory)
        : 'marketing',
      requires_consent: item.requires_consent !== false,
      scripts: scripts as IntegrationScript[],
      consent: isRecord(item.consent) && typeof item.consent.adapter === 'string' ? (item.consent as { adapter: string }) : null,
    });
  }
  return { consent_default: consentDefault, integrations };
}

// ── Escaping: CookieConsent renders its strings as HTML ─────────────────────

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safePath(value: unknown): string | null {
  return typeof value === 'string' && /^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? value : null;
}

// ── Script injection, in Uplink's order ─────────────────────────────────────

function inject(script: IntegrationScript) {
  if (document.getElementById(script.id)) return;
  const element = document.createElement('script');
  element.id = script.id;
  for (const [name, value] of Object.entries(script.attributes ?? {})) element.setAttribute(name, value);
  if (script.src) {
    element.src = script.src;
    // Dynamically added scripts run in the order added when async is false.
    element.async = false;
  } else {
    element.text = script.inline ?? '';
  }
  document.head.appendChild(element);
}

function injectAll(scripts: IntegrationScript[]) {
  const order: Strategy[] = ['beforeInteractive', 'afterInteractive'];
  for (const strategy of order) scripts.filter((s) => s.strategy === strategy).forEach(inject);
  const lazy = scripts.filter((s) => s.strategy === 'lazyOnload');
  if (lazy.length === 0) return;
  if (document.readyState === 'complete') lazy.forEach(inject);
  else window.addEventListener('load', () => lazy.forEach(inject), { once: true });
}

// ── Consent: one signal, whichever banner gives it ──────────────────────────

type Granted = Record<ConsentCategory, boolean>;
const EVERYTHING_GRANTED: Granted = { necessary: true, analytics: true, marketing: true, functional: true };
/** Global Privacy Control, for a visitor the banner does not ask: no analytics, no marketing. */
const GPC_GRANTED: Granted = { necessary: true, analytics: false, marketing: false, functional: true };

/** Whether the browser sends Global Privacy Control (navigator.globalPrivacyControl). */
export function globalPrivacyControl(): boolean {
  try {
    return (navigator as Navigator & { globalPrivacyControl?: unknown }).globalPrivacyControl === true;
  } catch {
    return false;
  }
}

/**
 * The categories a visitor accepted, read straight from CookieConsent's cookie
 * whatever its revision, or null without one. A visitor who is not asked keeps
 * an earlier choice even after the banner's revision changes: an opt-out must
 * stay an opt-out.
 */
export function storedChoice(cookieHeader: string): Granted | null {
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index < 0 || part.slice(0, index).trim() !== 'cc_cookie') continue;
    try {
      const value = JSON.parse(decodeURIComponent(part.slice(index + 1).trim()));
      if (!isRecord(value) || !Array.isArray(value.categories)) return null;
      const accepted = value.categories as unknown[];
      return {
        necessary: true,
        analytics: accepted.includes('analytics'),
        marketing: accepted.includes('marketing'),
        functional: accepted.includes('functional'),
      };
    } catch {
      return null;
    }
  }
  return null;
}

/** The banner's own random consent id from cc_cookie, or null before a choice. */
export function storedConsentId(cookieHeader: string): string | null {
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index < 0 || part.slice(0, index).trim() !== 'cc_cookie') continue;
    try {
      const value = JSON.parse(decodeURIComponent(part.slice(index + 1).trim()));
      return isRecord(value) && typeof value.consentId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(value.consentId)
        ? value.consentId
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

// ── Consent records: each choice, anonymously, to Uplink ────────────────────

export type ConsentMethod = 'asked' | 'told' | 'gpc';
export type ConsentAction = 'accept_all' | 'reject_all' | 'custom' | 'withdrawal';

export interface ConsentRecord {
  consent_id: string;
  revision: number;
  accepted: ConsentCategory[];
  rejected: ConsentCategory[];
  method: ConsentMethod;
  action: ConsentAction;
  language: string | null;
  path: string;
}

/** What the visitor did: switched something off, said yes or no to everything, or chose. */
export function consentAction(before: Granted | null, now: Granted, offered: ConsentCategory[]): ConsentAction {
  if (withdrawnCategories(before, now).some((category) => offered.includes(category))) return 'withdrawal';
  const on = offered.filter((category) => now[category]);
  if (on.length === offered.length) return 'accept_all';
  if (on.length === 0) return 'reject_all';
  return 'custom';
}

/**
 * Sent to this site's app/api/uplink-consent route, which adds the site key and
 * passes it to Uplink: the consent id, revision, categories, how and what, the
 * page language and path. No cookie values. A beacon, so a reload right after
 * (on withdrawal) does not lose it.
 */
export function sendConsentRecord(record: ConsentRecord) {
  const body = JSON.stringify(record);
  try {
    if (navigator.sendBeacon && navigator.sendBeacon('/api/uplink-consent', body)) return;
  } catch {
    // Fall through to fetch.
  }
  fetch('/api/uplink-consent', { method: 'POST', body, keepalive: true }).catch(() => undefined);
}

// ── Withdrawal: a category switched off takes its cookies with it ──────────

/** A cookie name from the catalog as a matcher: "_ga_*" matches any name that starts "_ga_". */
function cookieMatcher(name: string): (candidate: string) => boolean {
  const star = name.indexOf('*');
  if (star < 0) return (candidate) => candidate === name;
  const prefix = name.slice(0, star);
  return (candidate) => candidate.startsWith(prefix);
}

/** This host and every parent domain a tag may have set its cookies on (www.a.example → a.example, example). */
export function cookieDomains(hostname: string): string[] {
  const labels = hostname.split('.');
  const domains = [hostname];
  for (let i = 1; i < labels.length - 1; i++) domains.push(labels.slice(i).join('.'));
  return domains;
}

/** Erases the listed categories' cookies, on this host and its parent domains. */
export function eraseCategoryCookies(banner: Pick<UplinkBanner, 'categories'>, categories: ConsentCategory[]) {
  const matchers = banner.categories
    .filter((category) => categories.includes(category.key) && !category.read_only)
    .flatMap((category) => category.services.flatMap((service) => service.cookies.map((cookie) => cookieMatcher(cookie.name))));
  if (matchers.length === 0) return;
  const names = document.cookie
    .split(';')
    .map((part) => part.split('=')[0].trim())
    .filter((name) => name && matchers.some((matches) => matches(name)));
  const expire = '=; Max-Age=0; path=/';
  for (const name of names) {
    document.cookie = name + expire;
    for (const domain of cookieDomains(location.hostname)) {
      document.cookie = name + expire + '; domain=' + domain;
      document.cookie = name + expire + '; domain=.' + domain;
    }
  }
}

/** The categories on before and off now. */
export function withdrawnCategories(before: Granted | null, now: Granted): ConsentCategory[] {
  if (!before) return [];
  return CATEGORIES.filter((category) => category !== 'necessary' && before[category] && !now[category]);
}

// ── The opt-out notice, shared with the component that draws it ─────────────

interface NoticeState {
  notice: BannerNotice;
  theme: UplinkBanner['theme'];
  position: UplinkBanner['position'];
}

const NOTICE_KEY = 'uplink-cookie-notice';
let noticeState: NoticeState | null = null;
const noticeListeners = new Set<() => void>();
function setNotice(next: NoticeState | null) {
  noticeState = next;
  noticeListeners.forEach((listener) => listener());
}

/** Whether this browser already closed a notice that named exactly this. */
function noticeSeen(key: string): boolean {
  try {
    return localStorage.getItem(NOTICE_KEY) === key;
  } catch {
    return false;
  }
}

/** Hides the notice and remembers what it named. This is not a consent record. */
function dismissNotice() {
  if (!noticeState) return;
  try {
    localStorage.setItem(NOTICE_KEY, noticeState.notice.key);
  } catch {
    // Not remembered: it shows again on the next page.
  }
  setNotice(null);
}

const TEXT_LIMIT = 600;

/** The notice, only when every part of it is plain, short text. */
export function parseNotice(value: unknown): BannerNotice | null {
  if (!isRecord(value)) return null;
  const { key, label, before, link, after, close } = value;
  if (typeof key !== 'string' || !/^[a-z0-9]{1,16}$/.test(key)) return null;
  const parts = [label, before, link, after, close];
  if (!parts.every((part) => typeof part === 'string' && part.length <= TEXT_LIMIT)) return null;
  if (!label || !link || !close) return null;
  return { key, label, before, link, after, close } as BannerNotice;
}

type Adapter = {
  /** Calls back now (if known) and on every change. */
  watch(onChange: (granted: Granted) => void): void;
  openSettings(): void;
};

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    getCkyConsent?: () => { categories?: Record<string, boolean> };
    revisitCkyConsent?: () => void;
    Cookiebot?: { consent?: Record<string, boolean>; renew?: () => void };
  }
}

function sendGoogleConsent(granted: Granted) {
  const value = (on: boolean) => (on ? 'granted' : 'denied');
  window.dataLayer = window.dataLayer || [];
  // gtag() pushes its arguments object, not an array.
  // eslint-disable-next-line prefer-rest-params
  const gtag = window.gtag || function gtag() { window.dataLayer!.push(arguments); };
  gtag('consent', 'update', {
    analytics_storage: value(granted.analytics),
    ad_storage: value(granted.marketing),
    ad_user_data: value(granted.marketing),
    ad_personalization: value(granted.marketing),
    functionality_storage: value(granted.functional),
    personalization_storage: value(granted.functional),
  });
}

// ── Where the visitor is ────────────────────────────────────────────────────
//
// app/api/uplink-region (written by the installer) answers with the country,
// and region, the host puts on each request. It is read in the browser, so a
// site's pages stay static and cached, kept for the tab, and never sent to
// Uplink. A site without that route, or a host that does not say, gives an
// unknown place: the banner then asks, and Reject all follows the time zone.

export interface VisitorPlace {
  country: string | null;
  region: string | null;
}

const PLACE_CODE = /^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/;
const PLACE_KEY = 'uplink-visitor-place';

export function parsePlace(value: unknown): VisitorPlace {
  const record = isRecord(value) ? value : {};
  const country = typeof record.country === 'string' && /^[A-Z]{2}$/.test(record.country) ? record.country : null;
  const region = country && typeof record.region === 'string' && /^[A-Z0-9]{1,3}$/.test(record.region) ? record.region : null;
  return { country, region };
}

async function visitorPlace(): Promise<VisitorPlace> {
  try {
    const kept = sessionStorage.getItem(PLACE_KEY);
    if (kept) return parsePlace(JSON.parse(kept));
  } catch {
    // Storage blocked: ask the route again.
  }
  try {
    const res = await fetch('/api/uplink-region', { cache: 'no-store' });
    if (!res.ok) return { country: null, region: null };
    const place = parsePlace(await res.json());
    try {
      sessionStorage.setItem(PLACE_KEY, JSON.stringify(place));
    } catch {
      // Not kept; fine.
    }
    return place;
  } catch {
    return { country: null, region: null };
  }
}

/**
 * Whether a place is on a list of codes: true, false, or null when the place
 * is not known well enough to say (no country, or a country the list names
 * only some regions of, with no region).
 */
export function placeIsIn(place: VisitorPlace, codes: readonly string[]): boolean | null {
  const list = codes.filter((code) => typeof code === 'string' && PLACE_CODE.test(code));
  if (!place.country) return null;
  if (list.includes(place.country)) return true;
  const regions = list.filter((code) => code.startsWith(place.country + '-'));
  if (regions.length === 0) return false;
  if (!place.region) return null;
  return regions.includes(place.country + '-' + place.region);
}

/** Whether this visitor is asked, by the banner's show setting. Unknown means asked. */
export function bannerAsks(banner: Pick<UplinkBanner, 'show' | 'ask_first_in'>, place: VisitorPlace): boolean {
  if (banner.show === 'never') return false;
  if (banner.show !== 'where_required') return true;
  return placeIsIn(place, Array.isArray(banner.ask_first_in) ? banner.ask_first_in : []) !== false;
}

/** Reject all on the first screen: by the visitor's country, else by their time zone. */
export function rejectOnFirstLayer(banner: Pick<UplinkBanner, 'reject_on_first_layer_in'>, place: VisitorPlace): boolean {
  const list = Array.isArray(banner.reject_on_first_layer_in) ? banner.reject_on_first_layer_in : [];
  const known = list.length > 0 ? placeIsIn(place, list) : null;
  return known ?? inEurope();
}

// The fallback for Reject all when the place is unknown: a clock set to a
// European time zone (the EU and EEA, the UK, Switzerland and the EU's regions
// overseas), whose regulators expect Reject all beside Accept all.
const EUROPE_TIME_ZONES = /^(Europe\/|Atlantic\/(Azores|Madeira|Canary|Faroe|Reykjavik)$|Arctic\/Longyearbyen$|Asia\/(Nicosia|Famagusta)$|Indian\/(Reunion|Mayotte)$|America\/(Guadeloupe|Martinique|Cayenne|St_Barthelemy|Marigot)$)/;

export function inEurope(timeZone?: string): boolean {
  try {
    return EUROPE_TIME_ZONES.test(timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? '');
  } catch {
    return false;
  }
}

// ── Languages: English, and French for Quebec and French browsers ──────────

/** The banner's own words around what Uplink sends. */
const UI_WORDS: Record<BannerLanguage, Record<'close' | 'cookie' | 'service' | 'purpose' | 'kept' | 'consentId' | 'consentIdHelp' | 'settings' | 'privacy' | 'cookiePolicy', string>> = {
  en: {
    close: 'Close',
    cookie: 'Cookie',
    service: 'Service',
    purpose: 'Purpose',
    kept: 'Kept for',
    consentId: 'Your consent ID',
    consentIdHelp: 'Quote it if you ask us about your choice.',
    settings: 'Cookie settings',
    privacy: 'Privacy policy',
    cookiePolicy: 'Cookie policy',
  },
  fr: {
    close: 'Fermer',
    cookie: 'Témoin',
    service: 'Service',
    purpose: 'Utilité',
    kept: 'Conservé',
    consentId: 'Votre identifiant de consentement',
    consentIdHelp: 'Indiquez-le si vous nous écrivez au sujet de votre choix.',
    settings: 'Paramètres des témoins',
    privacy: 'Politique de confidentialité',
    cookiePolicy: 'Politique relative aux témoins',
  },
};

/** The language the page's own words are in, for the floating button. */
let uiLanguage: BannerLanguage = 'en';

/** The languages a banner speaks: English, plus any Uplink sent words for. */
export function bannerLanguages(banner: Pick<UplinkBanner, 'languages' | 'translations'>): BannerLanguage[] {
  const offered = Array.isArray(banner.languages) ? banner.languages : ['en'];
  return (['en', 'fr'] as const).filter(
    (language) => language === 'en' || (offered.includes(language) && isRecord(banner.translations?.[language])),
  );
}

/**
 * Quebec visitors get French first, and so does any browser whose first
 * language is French. Everyone else gets English.
 */
export function bannerLanguage(
  banner: Pick<UplinkBanner, 'languages' | 'translations'>,
  place: VisitorPlace,
  browserLanguages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language],
): BannerLanguage {
  if (!bannerLanguages(banner).includes('fr')) return 'en';
  if (place.country === 'CA' && place.region === 'QC') return 'fr';
  return (browserLanguages[0] || '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

/** What a visitor reads in one language; English for anything missing. */
export function bannerWords(banner: UplinkBanner, language: BannerLanguage): BannerWords {
  const words = language === 'en' ? null : banner.translations?.[language];
  if (!words || !isRecord(words.text) || !Array.isArray(words.categories)) {
    return { text: banner.text, categories: banner.categories, notice: banner.notice };
  }
  return { text: { ...banner.text, ...words.text }, categories: words.categories, notice: words.notice ?? null };
}

/** CookieConsent's settings, built from Uplink's banner data. Every string escaped. */
export function cookieConsentConfig(
  banner: UplinkBanner,
  onChange: () => void,
  rejectOnFirstLayer = false,
  autoShow = true,
  // A visitor who is not asked: what is on for them, so Cookie settings opens showing it.
  preselected: ConsentCategory[] = [],
  // onSaved: a choice the visitor just made (not each page load), for the consent
  // record. consentId: theirs, shown in Cookie settings so they can quote it.
  // language: the visitor's (bannerLanguage()); the others stay available.
  // onModalReady / onModalShow: for the accessibility hooks in uplinkAdapter.
  extra: {
    onSaved?: () => void;
    consentId?: string | null;
    language?: BannerLanguage;
    onModalReady?: (modalName: string, modal: HTMLElement) => void;
    onModalShow?: (modalName: string) => void;
  } = {},
): CookieConsentConfig {
  const languages = bannerLanguages(banner);
  const translation = (language: BannerLanguage) => {
    const { text, categories: wordsFor } = bannerWords(banner, language);
    const ui = UI_WORDS[language];
    // Uplink sends the policy paths only when the banner is set to link them.
    const links = [
      safePath(banner.links.privacy_policy) ? '<a href="' + safePath(banner.links.privacy_policy) + '">' + ui.privacy + '</a>' : null,
      safePath(banner.links.cookie_policy) ? '<a href="' + safePath(banner.links.cookie_policy) + '">' + ui.cookiePolicy + '</a>' : null,
    ].filter(Boolean);
    return {
      consentModal: {
        title: escapeHtml(text.title),
        description: escapeHtml(text.description),
        acceptAllBtn: escapeHtml(text.accept_all),
        ...(rejectOnFirstLayer ? { acceptNecessaryBtn: escapeHtml(text.reject_all) } : {}),
        showPreferencesBtn: escapeHtml(text.choose),
        footer: links.join(' '),
      },
      preferencesModal: {
        title: escapeHtml(text.title),
        acceptAllBtn: escapeHtml(text.accept_all),
        acceptNecessaryBtn: escapeHtml(text.reject_all),
        savePreferencesBtn: escapeHtml(text.save),
        closeIconLabel: ui.close,
        sections: [
          ...wordsFor
            .filter((category) => CATEGORIES.includes(category.key))
            .map((category) => ({
              title: escapeHtml(category.label),
              description: escapeHtml(category.description),
              linkedCategory: category.key,
              cookieTable: {
                headers: { name: ui.cookie, service: ui.service, purpose: ui.purpose, duration: ui.kept },
                body: category.services.flatMap((service) =>
                  service.cookies.map((cookie) => ({
                    name: escapeHtml(cookie.name),
                    service: escapeHtml(service.label),
                    purpose: escapeHtml(cookie.purpose),
                    duration: escapeHtml(cookie.duration),
                  })),
                ),
              },
            })),
          ...(extra.consentId
            ? [{
                title: ui.consentId,
                description: '<code>' + escapeHtml(extra.consentId) + '</code><br>' + ui.consentIdHelp,
              }]
            : []),
        ],
      },
    };
  };
  const position: 'bottom' | 'bottom left' | 'bottom right' | 'middle center' =
    banner.position === 'bottom-left' ? 'bottom left'
      : banner.position === 'bottom-right' ? 'bottom right'
        : banner.position === 'center' ? 'middle center'
          : 'bottom';
  const categories: Record<string, { enabled?: boolean; readOnly?: boolean }> = {};
  for (const category of banner.categories) {
    if (!CATEGORIES.includes(category.key)) continue;
    categories[category.key] = category.read_only
      ? { enabled: true, readOnly: true }
      : preselected.includes(category.key) ? { enabled: true } : {};
  }
  return {
    revision: Number.isInteger(banner.revision) ? banner.revision : 0,
    // Off for a visitor the banner does not ask: it opens only from Cookie settings.
    autoShow,
    cookie: { name: 'cc_cookie' },
    guiOptions: {
      consentModal: {
        layout: banner.position === 'bottom-bar' ? 'bar' : 'box',
        position,
        // Accept all and Choose (where a visitor turns each category off, or
        // rejects them all). In Europe, Reject all too, with Accept's weight.
        equalWeightButtons: rejectOnFirstLayer,
        flipButtons: false,
      },
      preferencesModal: { layout: 'box', equalWeightButtons: true },
    },
    categories,
    // onConsent also runs on every page load with a saved choice; the record is
    // only for a choice made now.
    onFirstConsent: () => extra.onSaved?.(),
    onConsent: onChange,
    onChange: () => {
      extra.onSaved?.();
      onChange();
    },
    onModalReady: ({ modalName, modal }) => extra.onModalReady?.(modalName, modal),
    onModalShow: ({ modalName }) => extra.onModalShow?.(modalName),
    language: {
      default: extra.language && languages.includes(extra.language) ? extra.language : 'en',
      translations: Object.fromEntries(languages.map((language) => [language, translation(language)])),
    },
  };
}

/** WCAG relative luminance of #rrggbb. */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG contrast ratio between two #rrggbb colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Black or white button text, whichever contrasts more with the button (WCAG, not a guess). */
export function readableOn(hex: string): string {
  return contrastRatio(hex, '#000000') >= contrastRatio(hex, '#ffffff') ? '#000000' : '#ffffff';
}

// The bottom bar, edge to edge: two centred lines — the title above the text —
// with the buttons on the right. Phones get PHONE_STYLE instead.
const BAR_STYLE =
  '#cc-main .cm.cm--bar .cm__body{flex-direction:row;align-items:center;gap:1.5rem;max-width:none;padding:.5rem 1.5rem}' +
  '#cc-main .cm.cm--bar .cm__links{max-width:none;padding:0 1.5rem}' +
  '#cc-main .cm.cm--bar .cm__texts{flex:1;flex-direction:column;align-items:center;gap:.15rem;min-width:0;padding:0;text-align:center}' +
  '#cc-main .cm.cm--bar .cm__title{font-size:.95em;padding:0}' +
  '#cc-main .cm.cm--bar .cm__title+.cm__desc{margin-top:0}' +
  '#cc-main .cm.cm--bar .cm__desc{max-height:none;padding:0}' +
  '#cc-main .cm.cm--bar .cm__btns{flex-shrink:0;justify-content:flex-end;padding:0}' +
  '#cc-main .cm.cm--bar .cm__btn-group{flex:none}' +
  '#cc-main .cm.cm--bar .cm__btn{min-height:36px;min-width:0;padding:.4em 1.1em}';

// Phones, every position: small type, tight padding and the buttons side by
// side on one line, so the banner covers as little of the page as it can.
// It beats CookieConsent's own phone rules (!important, under 640px), which
// stack every button full width.
// Policy links, centred under the banner at every width, as on phones.
const LINKS_STYLE = '#cc-main .cm__link-group{justify-content:center}';

// While a bottom banner is open, the page gets room under it, so whatever the
// keyboard reaches scrolls clear of the banner (WCAG 2.2 Focus Not Obscured)
// and the footer's Privacy and Terms links can be read before choosing.
// CookieConsent sets show--consent on <html> only while the banner shows.
const ROOM_STYLE =
  'html.show--consent{scroll-padding-bottom:9rem}' +
  'html.show--consent body{padding-bottom:9rem}';

const PHONE_STYLE =
  '@media screen and (max-width:640px){' +
  '#cc-main .cm .cm__body{gap:0!important;padding:0!important}' +
  '#cc-main .cm .cm__texts{gap:0!important;padding:.6rem 0 0!important}' +
  '#cc-main .cm .cm__title{font-size:.85em!important;padding:0 1rem!important}' +
  '#cc-main .cm .cm__title+.cm__desc{margin-top:.15rem!important}' +
  '#cc-main .cm .cm__desc{font-size:.75em!important;line-height:1.4!important;max-height:25vh!important;padding:0 1rem .5rem!important}' +
  '#cc-main .cm .cm__btns{align-self:stretch!important;flex-direction:row!important;gap:.5rem!important;padding:.5rem 1rem!important}' +
  '#cc-main .cm .cm__btn-group{display:contents!important}' +
  '#cc-main .cm .cm__btn+.cm__btn,#cc-main .cm .cm__btn-group+.cm__btn-group{margin:0!important}' +
  '#cc-main .cm .cm__btn{flex:1 1 0!important;font-size:.8em!important;min-height:36px!important;min-width:0!important;padding:.4em .75em!important;white-space:nowrap!important}' +
  '#cc-main .cm .cm__footer{padding:.2em 0 .3em!important}' +
  '}';

// The site theme: the banner takes the site's colours, fonts and button shape
// from the --uplink-* variables <UplinkTheme /> sets, and falls back to
// CookieConsent's light look for any the theme leaves unset.
const SITE_THEME_STYLE =
  '#cc-main{' +
  '--cc-font-family:var(--uplink-font-body,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif);' +
  '--cc-bg:var(--uplink-color-background,#fff);' +
  '--cc-primary-color:var(--uplink-color-text,#2c2f31);' +
  '--cc-secondary-color:var(--uplink-color-text-muted,#5e6266);' +
  '--cc-btn-primary-bg:var(--uplink-color-primary,#30363c);' +
  '--cc-btn-primary-border-color:var(--uplink-color-primary,#30363c);' +
  '--cc-btn-primary-color:var(--uplink-color-on-primary,#fff);' +
  '--cc-btn-primary-hover-bg:var(--uplink-color-primary-hover,#000);' +
  '--cc-btn-primary-hover-border-color:var(--uplink-color-primary-hover,#000);' +
  '--cc-btn-primary-hover-color:var(--uplink-color-on-primary,#fff);' +
  '--cc-btn-secondary-bg:var(--uplink-color-primary-subtle,#eaeff2);' +
  '--cc-btn-secondary-border-color:var(--uplink-color-primary-subtle,#eaeff2);' +
  '--cc-btn-secondary-color:var(--uplink-color-text,#2c2f31);' +
  '--cc-btn-secondary-hover-bg:var(--uplink-color-border,#d4dae0);' +
  '--cc-btn-secondary-hover-border-color:var(--uplink-color-border,#d4dae0);' +
  '--cc-btn-secondary-hover-color:var(--uplink-color-text,#000);' +
  '--cc-btn-border-radius:var(--uplink-radius-button,.4rem);' +
  '--cc-modal-border-radius:var(--uplink-radius-lg,.5rem);' +
  '--cc-link-color:var(--uplink-color-link,var(--uplink-color-primary,#30363c));' +
  '--cc-separator-border-color:var(--uplink-color-border,#f0f4f7);' +
  '--cc-toggle-on-bg:var(--uplink-color-primary,#30363c);' +
  '--cc-toggle-on-knob-bg:var(--uplink-color-on-primary,#fff);' +
  '--cc-toggle-off-bg:var(--uplink-color-text-muted,#667481);' +
  '--cc-toggle-readonly-bg:var(--uplink-color-border,#d5dee2);' +
  '--cc-cookie-category-block-bg:var(--uplink-color-surface,#f0f4f7);' +
  '--cc-cookie-category-block-border:var(--uplink-color-border,#f0f4f7);' +
  '--cc-cookie-category-block-hover-bg:var(--uplink-color-primary-subtle,#e9eff4);' +
  '--cc-cookie-category-block-hover-border:var(--uplink-color-primary-subtle,#e9eff4);' +
  '--cc-cookie-category-expanded-block-hover-bg:var(--uplink-color-border,#dee4e9);' +
  '--cc-footer-bg:var(--uplink-color-surface,#eaeff2);' +
  '--cc-footer-color:var(--uplink-color-text-muted,#5e6266);' +
  '--cc-footer-border-color:var(--uplink-color-border,#e4eaed)}' +
  '#cc-main .cm__title,#cc-main .pm__title{font-family:var(--uplink-font-heading,var(--cc-font-family))}';

function bannerColourStyle(banner: UplinkBanner): string {
  if (banner.theme === 'site') return SITE_THEME_STYLE;
  const accent = /^#[0-9a-f]{6}$/.test(banner.accent) ? banner.accent : '#1f2937';
  return (
    '#cc-main{--cc-btn-primary-bg:' + accent + ';--cc-btn-primary-border-color:' + accent +
    ';--cc-btn-primary-hover-bg:' + accent + ';--cc-btn-primary-hover-border-color:' + accent +
    ';--cc-btn-primary-color:' + readableOn(accent) + ';--cc-btn-primary-hover-color:' + readableOn(accent) +
    ';--cc-toggle-on-bg:' + accent + ';}'
  );
}

/** Says something once, politely, through a hidden live region, without moving focus. */
export function announce(message: string) {
  let region = document.getElementById('uplink-cookie-announcer');
  if (!region) {
    region = document.createElement('div');
    region.id = 'uplink-cookie-announcer';
    region.setAttribute('aria-live', 'polite');
    region.setAttribute('role', 'status');
    Object.assign(region.style, { position: 'absolute', width: '1px', height: '1px', margin: '-1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: '0' });
    document.body.appendChild(region);
  }
  // Emptied first, so the same words are said again if the banner reappears.
  region.textContent = '';
  const target = region;
  setTimeout(() => {
    target.textContent = message;
  }, 50);
}

function uplinkAdapter(banner: UplinkBanner): Adapter {
  let listener: ((granted: Granted) => void) | null = null;
  let api: typeof import('vanilla-cookieconsent') | null = null;
  // What the tags on this page were last allowed to do.
  let current: Granted | null = null;
  const read = (): Granted => ({
    necessary: true,
    analytics: !!api?.acceptedCategory('analytics'),
    marketing: !!api?.acceptedCategory('marketing'),
    functional: !!api?.acceptedCategory('functional'),
  });
  // Only a category the banner offers can be withdrawn: the others have no tags.
  const offered = banner.categories.filter((category) => !category.read_only).map((category) => category.key);
  // How this visitor met the banner, for the consent record.
  let method: ConsentMethod = 'asked';
  // The language this visitor reads the banner in.
  let language: BannerLanguage = 'en';
  // A choice made now (not a page load with a saved one): Uplink keeps a record.
  // Runs before emit, which may reload the page on a withdrawal.
  const onSaved = () => {
    const consentId = api?.getCookie('consentId');
    if (!consentId || !(banner.revision > 0)) return;
    const granted = read();
    sendConsentRecord({
      consent_id: consentId,
      revision: banner.revision,
      accepted: CATEGORIES.filter((category) => granted[category]),
      rejected: offered.filter((category) => !granted[category]),
      method,
      action: consentAction(current, granted, offered),
      language,
      path: location.pathname,
    });
  };
  const emit = (granted: Granted) => {
    const withdrawn = withdrawnCategories(current, granted).filter((category) => offered.includes(category));
    current = granted;
    listener?.(granted);
    if (withdrawn.length > 0) {
      // A tag already running keeps going until the page goes: clear its
      // cookies and reload once, so it is gone now, not on the next visit.
      eraseCategoryCookies(banner, withdrawn);
      // Site code that keeps its own state about a tag can listen for this.
      window.dispatchEvent(new CustomEvent('uplink:consent-withdrawn', { detail: { categories: withdrawn } }));
      location.reload();
    }
  };
  // A choice the visitor saved: it replaces any notice.
  const onChoice = () => {
    emit(read());
    dismissNotice();
  };
  return {
    watch(onChange) {
      listener = onChange;
      // A banner with nothing to ask about is noise.
      if (!banner.categories.some((category) => !category.read_only)) return;
      import('vanilla-cookieconsent').then((CookieConsent) => {
        api = CookieConsent;
        const style = document.createElement('style');
        style.id = 'uplink-cookie-banner-style';
        style.textContent =
          bannerColourStyle(banner) +
          (banner.position === 'bottom-bar' ? BAR_STYLE : '') +
          LINKS_STYLE +
          (banner.position === 'center' ? '' : ROOM_STYLE) +
          PHONE_STYLE;
        if (!document.getElementById(style.id)) document.head.appendChild(style);
        if (banner.theme === 'dark') document.documentElement.classList.add('cc--darkmode');
        return visitorPlace().then((place) => {
          const asks = bannerAsks(banner, place);
          // A visitor the banner does not ask (opt-out): an earlier choice of
          // theirs, else no to analytics and marketing under GPC, else on.
          const stored = asks ? null : storedChoice(document.cookie);
          const gpc = !asks && !stored && globalPrivacyControl();
          const told = asks ? null : (stored ?? (gpc ? GPC_GRANTED : EVERYTHING_GRANTED));
          const on = told ? CATEGORIES.filter((category) => told[category]) : [];
          method = asks ? 'asked' : globalPrivacyControl() ? 'gpc' : 'told';
          language = bannerLanguage(banner, place);
          uiLanguage = language;
          const words = bannerWords(banner, language);
          CookieConsent.run(
            cookieConsentConfig(banner, onChoice, rejectOnFirstLayer(banner, place), asks, on, {
              onSaved,
              consentId: storedConsentId(document.cookie),
              language,
              // CookieConsent moves focus into the banner when it appears; a
              // keyboard or screen reader user loses their place. Without its
              // tabindex the banner can't take focus: it is announced instead,
              // and reached with Tab like the rest of the page.
              onModalReady: (modalName, modal) => {
                if (modalName === 'consentModal') modal.removeAttribute('tabindex');
              },
              onModalShow: (modalName) => {
                if (modalName === 'consentModal') announce(words.text.title + '. ' + words.text.description);
              },
            }),
          );
          if (CookieConsent.validConsent()) {
            emit(read());
          } else if (told) {
            emit(told);
            // Told, not asked: name what runs and how to turn it off. Not under
            // GPC (nothing to turn off), and not once they have chosen.
            const notice = parseNotice(words.notice);
            if (notice && !stored && !gpc && !noticeSeen(notice.key)) {
              setNotice({ notice, theme: banner.theme, position: banner.position });
            }
          }
        });
      });
    },
    openSettings() {
      api?.showPreferences();
    },
  };
}

function cookieYesAdapter(): Adapter {
  const read = (): Granted | null => {
    const categories = window.getCkyConsent?.()?.categories;
    if (!categories) return null;
    return {
      necessary: true,
      analytics: !!(categories.analytics || categories.performance),
      marketing: !!categories.advertisement,
      functional: !!categories.functional,
    };
  };
  return {
    watch(onChange) {
      const update = () => {
        const granted = read();
        if (granted) onChange(granted);
      };
      document.addEventListener('cookieyes_consent_update', update);
      document.addEventListener('cookieyes_banner_load', update);
      update();
    },
    openSettings() {
      window.revisitCkyConsent?.();
    },
  };
}

function cookiebotAdapter(): Adapter {
  const read = (): Granted | null => {
    const consent = window.Cookiebot?.consent;
    if (!consent) return null;
    return { necessary: true, analytics: !!consent.statistics, marketing: !!consent.marketing, functional: !!consent.preferences };
  };
  return {
    watch(onChange) {
      const update = () => {
        const granted = read();
        if (granted) onChange(granted);
      };
      for (const name of ['CookiebotOnConsentReady', 'CookiebotOnAccept', 'CookiebotOnDecline']) {
        window.addEventListener(name, update);
      }
      update();
    },
    openSettings() {
      window.Cookiebot?.renew?.();
    },
  };
}

function adapterFor(consent: { adapter: string } | null): Adapter | null {
  if (!consent) return null;
  if (consent.adapter === 'uplink') return uplinkAdapter(consent as UplinkBanner);
  if (consent.adapter === 'cookieyes') return cookieYesAdapter();
  if (consent.adapter === 'cookiebot') return cookiebotAdapter();
  // An adapter this file does not know: nothing that needs consent loads.
  return null;
}

// ── Shared with <CookieSettingsLink /> ──────────────────────────────────────

let activeAdapter: Adapter | null = null;
const adapterListeners = new Set<() => void>();
function setActiveAdapter(adapter: Adapter | null) {
  activeAdapter = adapter;
  adapterListeners.forEach((listener) => listener());
}

/** Reopens the visitor's cookie choices. */
export function openCookieSettings() {
  activeAdapter?.openSettings();
}

// ── Components ──────────────────────────────────────────────────────────────

let started = false;

/** @component UplinkIntegrationsClient */
let credited = false;

function logCredit(credit: UplinkCredit) {
  if (credited) return;
  credited = true;
  console.info(
    '%c' + credit.name + '%c ' + credit.message + ' ' + credit.url,
    'font-weight:700;font-size:13px;padding:2px 6px;border-radius:4px;background:#f5c518;color:#111',
    'font-size:12px',
  );
}

const VISUALLY_HIDDEN = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
} as const;

/** The notice's colours: the site's own theme, or the banner's light or dark look. */
function noticeColours(theme: UplinkBanner['theme']) {
  if (theme === 'site') {
    return {
      background: 'var(--uplink-color-background, #ffffff)',
      color: 'var(--uplink-color-text, #111111)',
      border: '1px solid var(--uplink-color-border, rgba(0,0,0,0.15))',
      fontFamily: 'var(--uplink-font-body, inherit)',
    };
  }
  // Light and dark use the banner's own font (CookieConsent's), so the two look like one thing.
  const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  if (theme === 'dark') {
    return { background: '#1f2937', color: '#f9fafb', border: '1px solid rgba(255,255,255,0.2)', fontFamily: font };
  }
  return { background: '#ffffff', color: '#111111', border: '1px solid rgba(0,0,0,0.15)', fontFamily: font };
}

/**
 * The opt-out notice. A labelled region, not a dialog: it never takes focus or
 * blocks the page. Cookie settings opens the choices; Close hides it and
 * records nothing.
 */
function ConsentNotice({ state }: { state: NoticeState }) {
  const { notice, theme, position } = state;
  const colours = noticeColours(theme);
  const box = position === 'bottom-left' || position === 'bottom-right';
  return (
    <section
      aria-label={notice.label}
      data-uplink-cookie-notice=""
      style={{
        position: 'fixed',
        zIndex: 2147483000,
        bottom: box ? 16 : 0,
        left: box && position === 'bottom-right' ? 'auto' : box ? 16 : 0,
        right: box && position === 'bottom-left' ? 'auto' : box ? 16 : 0,
        maxWidth: box ? 'min(360px, calc(100vw - 32px))' : 'none',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '8px 16px',
        padding: box ? '12px 14px' : '10px 16px',
        borderRadius: box ? 12 : 0,
        boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
        fontSize: 14,
        lineHeight: 1.45,
        ...colours,
        borderWidth: box ? undefined : '1px 0 0',
      }}
    >
      <p style={{ margin: 0, flex: '1 1 240px' }}>
        {notice.before}
        <button
          type="button"
          onClick={openCookieSettings}
          style={{ padding: 0, border: 0, background: 'none', color: 'inherit', font: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}
        >
          {notice.link}
        </button>
        {notice.after}
      </p>
      <button
        type="button"
        onClick={dismissNotice}
        style={{
          minHeight: 32,
          padding: '4px 14px',
          borderRadius: 8,
          border: '1px solid currentColor',
          background: 'transparent',
          color: 'inherit',
          font: 'inherit',
          cursor: 'pointer',
        }}
      >
        {notice.close}
      </button>
    </section>
  );
}

export function UplinkIntegrationsClient({ data, credit = null }: { data: unknown; credit?: UplinkCredit | null }) {
  const pathname = usePathname();
  const [notice, setNoticeView] = useState<NoticeState | null>(noticeState);
  useEffect(() => {
    const update = () => setNoticeView(noticeState);
    update();
    noticeListeners.add(update);
    return () => {
      noticeListeners.delete(update);
    };
  }, []);
  const parsedData = useMemo(() => parseIntegrationsData(data), [data]);
  // The floating "Cookie settings" button: worked out from the data during
  // render (not stored in state), so it survives a remount.
  const bannerConsent = parsedData?.integrations.find((item) => item.consent !== null)?.consent ?? null;
  const floating =
    bannerConsent?.adapter === 'uplink' && (bannerConsent as UplinkBanner).floating_button
      ? (bannerConsent as UplinkBanner).theme
      : null;
  const onStudio = pathname === '/uplink' || pathname?.startsWith('/uplink/');

  useEffect(() => {
    if (credit && !onStudio) logCredit(credit);
  }, [credit, onStudio]);

  useEffect(() => {
    if (onStudio || started) return;
    const parsed = parsedData;
    if (!parsed) return;
    started = true;

    const consentRow = parsed.integrations.find((item) => item.consent !== null) ?? null;
    const gated = parsed.integrations.filter((item) => item.requires_consent && item.consent === null);
    const open = parsed.integrations.filter((item) => !item.requires_consent || item.consent !== null);

    if (parsed.consent_default) inject(parsed.consent_default);
    injectAll(open.flatMap((item) => item.scripts));

    const adapter = adapterFor(consentRow?.consent ?? null);
    setActiveAdapter(adapter);
    if (!adapter) return;
    adapter.watch((granted) => {
      if (consentRow?.consent?.adapter === 'uplink') sendGoogleConsent(granted);
      injectAll(gated.filter((item) => granted[item.consent_category]).flatMap((item) => item.scripts));
    });
  }, [parsedData, onStudio]);

  if (onStudio) return null;
  return (
    <>
      {/* Says the notice once, politely, without moving focus to it. */}
      <div aria-live="polite" style={VISUALLY_HIDDEN}>
        {notice ? notice.notice.before + notice.notice.link + notice.notice.after : ''}
      </div>
      {notice && <ConsentNotice state={notice} />}
      {floating && !notice && <FloatingSettingsButton theme={floating} />}
    </>
  );
}

function FloatingSettingsButton({ theme: floating }: { theme: UplinkBanner['theme'] }) {
  return (
    <button
      type="button"
      onClick={openCookieSettings}
      style={{
        position: 'fixed',
        left: 16,
        bottom: 16,
        zIndex: 2147483000,
        padding: '8px 12px',
        borderRadius: 999,
        // The site theme: the site's own colours, like the banner.
        border:
          floating === 'site' ? '1px solid var(--uplink-color-border, rgba(0,0,0,0.15))' : '1px solid rgba(0,0,0,0.15)',
        background: floating === 'site' ? 'var(--uplink-color-background, #ffffff)' : '#ffffff',
        color: floating === 'site' ? 'var(--uplink-color-text, #111111)' : '#111111',
        font: 'inherit',
        fontSize: 13,
        cursor: 'pointer',
      }}
    >
      {UI_WORDS[uiLanguage].settings}
    </button>
  );
}

/**
 * A footer link that reopens the visitor's cookie choices. Renders nothing
 * until a cookie banner is active, so it is safe to place before one exists.
 */
/** @component CookieSettingsLink */
export function CookieSettingsLink({ className, children = 'Cookie settings' }: { className?: string; children?: ReactNode }) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const update = () => setActive(activeAdapter !== null);
    update();
    adapterListeners.add(update);
    return () => {
      adapterListeners.delete(update);
    };
  }, []);
  if (!active) return null;
  return (
    <button type="button" className={className} onClick={openCookieSettings}>
      {children}
    </button>
  );
}
