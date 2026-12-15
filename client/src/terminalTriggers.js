const STORAGE_KEY = 'dockterm.watch-triggers.v1';
export const TRIGGERS_EVENT = 'dockterm:watch-triggers-changed';
export const FOCUS_TAB_EVENT = 'dockterm:focus-pane';

const DEFAULT_CONFIG = {
  enabled: true,
  notifyOnCommandDone: true,
  minCommandSeconds: 10,
  triggers: [
    {
      id: 'trig-err',
      label: 'Critical Error / OOM',
      pattern: '\\b(FATAL|PANIC|OOMKilled|Segmentation fault)\\b',
      enabled: true,
      backgroundOnly: true,
    },
    {
      id: 'trig-done',
      label: 'Build / Deploy Complete',
      pattern: '(Build succeeded|Deployment complete|Successfully built|✓ built in)',
      enabled: true,
      backgroundOnly: true,
    },
  ],
};

export function loadTriggerConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_CONFIG);
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed?.enabled !== false,
      notifyOnCommandDone: parsed?.notifyOnCommandDone !== false,
      minCommandSeconds:
        Number.isFinite(Number(parsed?.minCommandSeconds)) && Number(parsed.minCommandSeconds) >= 3
          ? Math.round(Number(parsed.minCommandSeconds))
          : 10,
      triggers: Array.isArray(parsed?.triggers)
        ? parsed.triggers.filter((t) => t && t.id && t.pattern)
        : structuredClone(DEFAULT_CONFIG.triggers),
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

export function saveTriggerConfig(next) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(TRIGGERS_EVENT, { detail: { config: next } }));
  } catch {
    /* ignore */
  }
  return next;
}

export function matchWatchTrigger(plainChunk, { isBackground = true } = {}) {
  const cfg = loadTriggerConfig();
  if (!cfg.enabled || !plainChunk) return null;
  for (const t of cfg.triggers) {
    if (!t.enabled) continue;
    if (t.backgroundOnly && !isBackground) continue;
    try {
      const re = new RegExp(t.pattern, 'i');
      const m = plainChunk.match(re);
      if (m) {
        return { trigger: t, match: m[0] };
      }
    } catch {
      /* invalid regex ignored */
    }
  }
  return null;
}

export function fireTerminalNotification({ title, body, paneId = null }) {
  try {
    if (typeof Notification === 'undefined') return false;
    const send = () => {
      const n = new Notification(title || 'DockTerm', {
        body: String(body || '').slice(0, 180),
        silent: false,
      });
      n.onclick = () => {
        try {
          window.focus();
          if (paneId) {
            window.dispatchEvent(new CustomEvent(FOCUS_TAB_EVENT, { detail: { paneId } }));
          }
        } catch {
          /* ignore */
        }
      };
    };
    if (Notification.permission === 'granted') {
      send();
      return true;
    }
    if (Notification.permission !== 'denied') {
      Notification.requestPermission().then((perm) => {
        if (perm === 'granted') send();
      });
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}
