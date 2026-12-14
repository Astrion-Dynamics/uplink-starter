'use client';

import { useEffect, useState } from 'react';

/**
 * lib/uplink-appearance-switch.tsx — written by the Uplink installer.
 *
 * A Light / Dark / Auto switch for visitors, shown only when the theme offers
 * one (Uplink → Your site → Theme → Appearance → Visitor switch); otherwise it
 * renders nothing. Put it where the site's header or footer has room:
 *
 *   <UplinkAppearanceSwitch className="…" />
 *
 * Auto is the look the site owner chose (light, dark, the visitor's device, or
 * Circadian). A visitor who picks Light or Dark has that choice remembered in
 * their own browser (localStorage "uplink-appearance"), written only when they
 * press it, never a cookie and never sent anywhere; Auto removes it. The
 * script in lib/uplink-theme.tsx applies the choice before the page paints.
 */

const KEY = 'uplink-appearance';
type Choice = 'auto' | 'light' | 'dark';
const CHOICES: { value: Choice; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function offered(): boolean {
  return getComputedStyle(document.documentElement).getPropertyValue('--uplink-appearance-switch').trim() === 'on';
}

function stored(): Choice {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'auto';
  } catch {
    return 'auto';
  }
}

/** @component UplinkAppearanceSwitch */
export default function UplinkAppearanceSwitch({ className, label = 'Colour scheme' }: { className?: string; label?: string }) {
  const [show, setShow] = useState(false);
  const [choice, setChoice] = useState<Choice>('auto');

  useEffect(() => {
    const sync = () => {
      setShow(offered());
      setChoice(stored());
    };
    sync();
    window.addEventListener('uplink:appearance', sync);
    window.addEventListener('uplink:theme-preview', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('uplink:appearance', sync);
      window.removeEventListener('uplink:theme-preview', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  if (!show) return null;

  const pick = (next: Choice) => {
    try {
      if (next === 'auto') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch {
      // Storage blocked: the choice still applies on this page.
      if (next !== 'auto') document.documentElement.setAttribute('data-uplink-mode', next);
    }
    setChoice(next);
    window.dispatchEvent(new Event('uplink:appearance'));
  };

  return (
    <div
      role="group"
      aria-label={label}
      data-uplink-appearance-switch=""
      className={className}
      style={className ? undefined : { display: 'inline-flex', gap: 4, padding: 2, borderRadius: 999, border: '1px solid var(--uplink-color-border, currentColor)' }}
    >
      {CHOICES.map(({ value, label: text }) => (
        <button
          key={value}
          type="button"
          aria-pressed={choice === value}
          onClick={() => pick(value)}
          style={
            className
              ? undefined
              : {
                  border: 0,
                  borderRadius: 999,
                  padding: '4px 10px',
                  font: 'inherit',
                  fontSize: '0.875em',
                  cursor: 'pointer',
                  background: choice === value ? 'var(--uplink-color-primary, currentColor)' : 'transparent',
                  color: choice === value ? 'var(--uplink-color-on-primary, Canvas)' : 'inherit',
                }
          }
        >
          {text}
        </button>
      ))}
    </div>
  );
}
