import { useEffect, useState } from 'react';

export const TAILSCALE_STATUS_EVENT = 'dockterm:tailscale-status';
export const TAILSCALE_OPEN_EVENT = 'dockterm:open-tailscale';

/** Cached latest Tailscale status shared across components. */
let latestTailscaleStatus = null;

export function publishTailscaleStatus(status) {
  latestTailscaleStatus = status || null;
  try {
    window.dispatchEvent(
      new CustomEvent(TAILSCALE_STATUS_EVENT, { detail: { status } })
    );
  } catch {
    /* ignore */
  }
}

export function openTailscalePopover() {
  try {
    window.dispatchEvent(new Event(TAILSCALE_OPEN_EVENT));
  } catch {
    /* ignore */
  }
}

export function useTailscaleStatus() {
  const [status, setStatus] = useState(() => latestTailscaleStatus);

  useEffect(() => {
    const onStatus = (e) => {
      setStatus(e?.detail?.status || null);
    };
    window.addEventListener(TAILSCALE_STATUS_EVENT, onStatus);
    return () => window.removeEventListener(TAILSCALE_STATUS_EVENT, onStatus);
  }, []);

  return status;
}

/**
 * Ensure Tailscale is connected before launching a Tailscale-routed session.
 * If already connected, resolves true immediately.
 * If stopped, tries enabling it automatically (works seamlessly when already signed in).
 * If login is needed or unavailable, opens the top-bar Tailscale popover and returns false.
 */
export async function ensureTailscaleConnected() {
  try {
    const res = await fetch('/api/tailscale/status');
    const st = await res.json().catch(() => null);
    if (st) publishTailscaleStatus(st);
    if (st?.routingActive) return true;
    if (st && st.available === false) {
      openTailscalePopover();
      return false;
    }

    const tRes = await fetch('/api/tailscale/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    const next = await tRes.json().catch(() => null);
    if (next) publishTailscaleStatus(next);
    if (next?.routingActive) return true;

    openTailscalePopover();
    return false;
  } catch {
    openTailscalePopover();
    return false;
  }
}

/**
 * Iconic Tailscale 3×3 dot-grid mark.
 */
export function TailscaleIcon({ size = 14, className = '', title }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className ? `ts-logo-svg ${className}` : 'ts-logo-svg'}
      aria-hidden={title ? undefined : 'true'}
      role={title ? 'img' : undefined}
    >
      {title ? <title>{title}</title> : null}
      {/* Top row (dim) */}
      <circle cx="5" cy="5" r="2.3" opacity="0.32" />
      <circle cx="12" cy="5" r="2.3" opacity="0.32" />
      <circle cx="19" cy="5" r="2.3" opacity="0.32" />
      {/* Middle row (bright) */}
      <circle cx="5" cy="12" r="2.3" />
      <circle cx="12" cy="12" r="2.3" />
      <circle cx="19" cy="12" r="2.3" />
      {/* Bottom row (center bright, corners dim) */}
      <circle cx="5" cy="19" r="2.3" opacity="0.32" />
      <circle cx="12" cy="19" r="2.3" />
      <circle cx="19" cy="19" r="2.3" opacity="0.32" />
    </svg>
  );
}
