import { useCallback, useEffect, useState } from 'react';
import {
  TAILSCALE_OPEN_EVENT,
  TAILSCALE_STATUS_EVENT,
  TailscaleIcon,
  publishTailscaleStatus,
} from './TailscaleIcon.jsx';

async function fetchTailscaleStatus() {
  const res = await fetch('/api/tailscale/status');
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

/**
 * Compact top-bar Tailscale icon button (Option B):
 * Shows live status via a subtle corner dot & rich tooltip, and opens Settings -> Tailscale on click.
 */
export function TailscaleControl({ active = false, onOpenSettings }) {
  const [status, setStatus] = useState(null);

  const applyStatus = useCallback((data) => {
    setStatus(data);
    publishTailscaleStatus(data);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await fetchTailscaleStatus();
      applyStatus(data);
    } catch {
      /* ignore transient background fetch errors */
    }
  }, [applyStatus]);

  useEffect(() => {
    void refresh();
    const onOpen = () => {
      onOpenSettings?.('tailscale');
      void refresh();
    };
    const onExternalStatus = (e) => {
      if (e?.detail?.status) setStatus(e.detail.status);
    };
    window.addEventListener(TAILSCALE_OPEN_EVENT, onOpen);
    window.addEventListener(TAILSCALE_STATUS_EVENT, onExternalStatus);
    return () => {
      window.removeEventListener(TAILSCALE_OPEN_EVENT, onOpen);
      window.removeEventListener(TAILSCALE_STATUS_EVENT, onExternalStatus);
    };
  }, [refresh, onOpenSettings]);

  // Poll while connecting or awaiting login so the status dot updates automatically.
  useEffect(() => {
    const needsFastPoll =
      status?.enabled &&
      status?.backendState &&
      status.backendState !== 'Running' &&
      status.backendState !== 'Stopped';
    if (!needsFastPoll) return undefined;
    const id = window.setInterval(() => {
      void refresh();
    }, 2500);
    return () => window.clearInterval(id);
  }, [status?.enabled, status?.backendState, refresh]);

  const enabled = Boolean(status?.enabled);
  const routingActive = Boolean(status?.routingActive);
  const activeExit = status?.activeExitNode || null;
  const needsLogin =
    enabled && status?.backendState === 'NeedsLogin' && !routingActive;
  const connecting =
    enabled &&
    !routingActive &&
    !needsLogin &&
    status?.backendState !== 'Stopped';

  let dotClass = 'off';
  let tooltip = 'Tailscale: Off — Click to open Tailscale settings';
  if (routingActive && activeExit) {
    dotClass = 'exit';
    tooltip = `Tailscale: Exit node ${activeExit.hostName}${
      activeExit.location ? ` (${activeExit.location})` : ''
    } — Click for settings`;
  } else if (routingActive) {
    dotClass = 'ok';
    tooltip = `Tailscale: Connected${
      status?.tailnet ? ` (${status.tailnet})` : ''
    } — Click for settings`;
  } else if (needsLogin) {
    dotClass = 'warn';
    tooltip = 'Tailscale: Sign-in required — Click to sign in';
  } else if (connecting) {
    dotClass = 'warn';
    tooltip = 'Tailscale: Connecting… — Click for settings';
  }

  return (
    <div className="ts-control">
      <button
        type="button"
        className={`ts-icon-trigger ${routingActive ? 'connected' : ''} ${
          active ? 'active' : ''
        }`}
        title={tooltip}
        aria-label={tooltip}
        onClick={() => onOpenSettings?.('tailscale')}
      >
        <TailscaleIcon size={15} />
        <span className={`ts-icon-dot ${dotClass}`} aria-hidden="true" />
      </button>
    </div>
  );
}
