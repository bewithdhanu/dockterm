import { useState } from 'react';
import { LuShieldAlert } from 'react-icons/lu';
import { Modal } from './SshModals.jsx';

const MULTILINE_PREF_KEY = 'dockterm.paste-multiline-guard';

const DANGER_PATTERNS = [
  { re: /\brm\s+-[A-Za-z]*r[A-Za-z]*f|\brm\s+-[A-Za-z]*f[A-Za-z]*r|\brm\s+-rf\b/i, label: 'Recursive forced delete (rm -rf)' },
  { re: /\bdrop\s+(table|database|schema)\b/i, label: 'SQL DROP statement' },
  { re: /\btruncate\s+table\b/i, label: 'SQL TRUNCATE TABLE' },
  { re: /\bmkfs(\.[a-z0-9]+)?\b/i, label: 'Filesystem format (mkfs)' },
  { re: /\bdd\s+if=/i, label: 'Raw disk write (dd)' },
  { re: /\b(shutdown|reboot|poweroff|halt|init\s+0)\b/i, label: 'System shutdown / reboot' },
  { re: /\bsystemctl\s+(stop|disable|mask)\b/i, label: 'Stop or disable systemd service' },
  { re: /\bchmod\s+-R\s+777\s+\//i, label: 'Recursive chmod 777 on root path' },
  { re: /:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;\s*:/, label: 'Fork bomb pattern' },
];

export function isMultilineGuardEnabled() {
  try {
    return localStorage.getItem(MULTILINE_PREF_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setMultilineGuardEnabled(enabled) {
  try {
    localStorage.setItem(MULTILINE_PREF_KEY, enabled ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/**
 * Inspect pasted text and determine whether to show the safety modal.
 */
export function evaluatePasteSafety(text, { isProd = false } = {}) {
  const raw = String(text || '');
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const hasNewline = normalized.includes('\n');
  const isMultiline = lines.length > 1;

  const matchedDangers = [];
  for (const p of DANGER_PATTERNS) {
    if (p.re.test(normalized)) {
      matchedDangers.push(p.label);
    }
  }

  const dangerTriggered = matchedDangers.length > 0 && (isProd || isMultiline);
  const multilineTriggered = hasNewline && isMultilineGuardEnabled();

  return {
    shouldConfirm: dangerTriggered || multilineTriggered,
    isProd,
    isMultiline,
    hasNewline,
    lineCount: lines.filter((l) => l.length > 0).length || lines.length,
    matchedDangers,
  };
}

export function PasteGuardModal({
  initialText,
  hostLabel,
  safety,
  onSend,
  onClose,
}) {
  const [text, setText] = useState(
    String(initialText || '').replace(/\r\n/g, '\n')
  );
  const [skipMultiline, setSkipMultiline] = useState(false);

  const isDanger = safety?.matchedDangers?.length > 0;
  const isProd = Boolean(safety?.isProd);

  const finish = (payload) => {
    if (skipMultiline && !isDanger) {
      setMultilineGuardEnabled(false);
    }
    onSend?.(payload);
    onClose?.();
  };

  return (
    <Modal
      title={
        isDanger
          ? `Production / Danger Guard · ${hostLabel || 'Terminal'}`
          : `Confirm Multiline Paste · ${hostLabel || 'Terminal'}`
      }
      onClose={onClose}
      wide
    >
      <div className="paste-guard-body">
        {isDanger ? (
          <div className="paste-guard-alert danger">
            <LuShieldAlert size={18} aria-hidden="true" />
            <div>
              <strong>
                {isProd
                  ? 'Production host warning!'
                  : 'Potentially destructive command detected'}
              </strong>
              <div>{safety.matchedDangers.join(' · ')}</div>
            </div>
          </div>
        ) : (
          <div className="paste-guard-alert info">
            <LuShieldAlert size={16} aria-hidden="true" />
            <div>
              You are pasting <strong>{safety?.lineCount || 2} lines</strong>{' '}
              containing newline characters that may execute immediately in{' '}
              <code>{hostLabel || 'the terminal'}</code>.
            </div>
          </div>
        )}

        <label className="paste-guard-field">
          <span>Review or edit before sending</span>
          <textarea
            className="paste-guard-textarea allow-text-select"
            rows={Math.min(12, Math.max(4, text.split('\n').length + 1))}
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            autoFocus
          />
        </label>

        {!isDanger && (
          <label className="paste-guard-check">
            <input
              type="checkbox"
              checked={skipMultiline}
              onChange={(e) => setSkipMultiline(e.target.checked)}
            />
            <span>Don&apos;t ask again for normal multiline pastes</span>
          </label>
        )}

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => finish(text.replace(/[\r\n]+$/, ''))}
            title="Strip trailing Enter so you can inspect before running"
          >
            Paste without trailing Enter
          </button>
          <button
            type="button"
            className={`btn ${isDanger ? 'danger' : 'primary'}`}
            onClick={() => finish(text)}
          >
            {isDanger ? 'Send anyway' : 'Send paste'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
