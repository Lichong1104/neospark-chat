import { useEffect, useRef } from 'react';

/**
 * Cloudflare Turnstile integration for the email sign-in flow.
 *
 * The site key is build-time config (`VITE_TURNSTILE_SITE_KEY`). When it is empty
 * the backend also has no secret configured and skips verification, so the widget
 * stays hidden and callers send `turnstile_token: null`.
 */

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark' | 'auto';
      language?: string;
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ) => string;
  remove: (widgetId: string) => void;
  reset: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_ID = 'cf-turnstile-script';
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export const TURNSTILE_SITE_KEY =
  ((import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? '').trim();

export function isTurnstileEnabled(): boolean {
  return TURNSTILE_SITE_KEY.length > 0;
}

let loader: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (loader) return loader;
  loader = new Promise((resolve, reject) => {
    const finish = (ok: boolean) => (ok ? resolve() : reject(new Error('Turnstile script failed to load')));
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => finish(true), { once: true });
      existing.addEventListener('error', () => finish(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', () => finish(true), { once: true });
    script.addEventListener('error', () => finish(false), { once: true });
    document.head.appendChild(script);
  });
  return loader;
}

interface TurnstileProps {
  onToken: (token: string | null) => void;
  /** Increment to reset the widget (tokens are single-use). */
  resetSignal?: number;
  theme?: 'light' | 'dark' | 'auto';
}

export default function Turnstile({ onToken, resetSignal = 0, theme = 'light' }: TurnstileProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    if (!isTurnstileEnabled()) return;
    let cancelled = false;

    loadTurnstile()
      .then(() => {
        const container = containerRef.current;
        if (cancelled || !container || !window.turnstile || widgetIdRef.current) return;
        widgetIdRef.current = window.turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          theme,
          callback: (token) => onTokenRef.current(token),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => onTokenRef.current(null),
        });
      })
      .catch(() => onTokenRef.current(null));

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // widget may already be gone after a fast remount
        }
      }
      widgetIdRef.current = null;
    };
  }, [theme]);

  useEffect(() => {
    if (!resetSignal || !widgetIdRef.current || !window.turnstile) return;
    onTokenRef.current(null);
    try {
      window.turnstile.reset(widgetIdRef.current);
    } catch {
      // ignore — a fresh token will arrive via callback
    }
  }, [resetSignal]);

  if (!isTurnstileEnabled()) return null;
  return <div ref={containerRef} className="flex min-h-[65px] justify-center" />;
}
