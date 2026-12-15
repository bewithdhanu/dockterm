import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LuCheck,
  LuDownload,
  LuPause,
  LuPlay,
  LuScrollText,
  LuSquare,
  LuTrash2,
} from 'react-icons/lu';

export const LOG_STREAM_EVENT = 'dockterm:log-stream-msg';

const HOST_COLORS = [
  '#60a5fa',
  '#34d399',
  '#f472b6',
  '#fbbf24',
  '#a78bfa',
  '#22d3ee',
  '#fb923c',
  '#4ade80',
];

function formatClock(ms) {
  try {
    const d = new Date(ms);
    return d.toTimeString().slice(0, 8);
  } catch {
    return '';
  }
}

export function LogStreamerView({
  hosts = [],
  initialAliases = [],
  send,
  connected = false,
}) {
  const [selected, setSelected] = useState(() => new Set(initialAliases));
  const [source, setSource] = useState('systemd'); // 'systemd' | 'docker' | 'file'
  const [target, setTarget] = useState('');
  const [useTailscale, setUseTailscale] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [paused, setPaused] = useState(false);
  const [filter, setFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('all'); // 'all' | 'error' | 'warn' | 'info'
  const [lines, setLines] = useState([]);
  const [error, setError] = useState(null);
  const streamIdRef = useRef(`logs-${Math.random().toString(36).slice(2, 9)}`);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const listRef = useRef(null);

  useEffect(() => {
    if (initialAliases?.length) {
      setSelected(new Set(initialAliases));
    }
  }, [initialAliases]);

  useEffect(() => {
    const onMsg = (e) => {
      const msg = e?.detail;
      if (!msg || msg.streamId !== streamIdRef.current) return;
      if (msg.type === 'log-stream-started') {
        setStreaming(true);
        setError(null);
      } else if (msg.type === 'log-stream-stopped') {
        setStreaming(false);
      } else if (msg.type === 'log-stream-error') {
        setError(msg.error || 'Log stream failed');
        setStreaming(false);
      } else if (msg.type === 'log-line') {
        if (pausedRef.current) return;
        setLines((prev) => {
          const next = [
            ...prev,
            {
              id: `${msg.at}-${Math.random().toString(36).slice(2, 7)}`,
              alias: msg.alias,
              line: msg.line,
              level: msg.level || 'default',
              at: msg.at || Date.now(),
            },
          ];
          return next.length > 2000 ? next.slice(-2000) : next;
        });
      }
    };
    window.addEventListener(LOG_STREAM_EVENT, onMsg);
    return () => {
      window.removeEventListener(LOG_STREAM_EVENT, onMsg);
      send?.({ type: 'log-stream-stop', streamId: streamIdRef.current });
    };
  }, [send]);

  useEffect(() => {
    if (paused) return;
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lines, paused]);

  const toggleHost = (alias) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });
  };

  const startStream = () => {
    const aliases = [...selected];
    if (!aliases.length) {
      setError('Select at least one SSH host to stream logs.');
      return;
    }
    setError(null);
    setPaused(false);
    send?.({
      type: 'log-stream-start',
      streamId: streamIdRef.current,
      aliases,
      source,
      target: target.trim(),
      lines: 80,
      useTailscale,
    });
  };

  const stopStream = () => {
    send?.({ type: 'log-stream-stop', streamId: streamIdRef.current });
    setStreaming(false);
  };

  const hostColorMap = useMemo(() => {
    const m = new Map();
    [...selected].forEach((a, idx) => {
      m.set(a, HOST_COLORS[idx % HOST_COLORS.length]);
    });
    return m;
  }, [selected]);

  const filteredLines = useMemo(() => {
    let re = null;
    const q = filter.trim();
    if (q) {
      try {
        re = new RegExp(q, 'i');
      } catch {
        re = null;
      }
    }
    return lines.filter((item) => {
      if (levelFilter !== 'all' && item.level !== levelFilter) return false;
      if (!q) return true;
      if (re) return re.test(item.line) || re.test(item.alias);
      return (
        item.line.toLowerCase().includes(q.toLowerCase()) ||
        item.alias.toLowerCase().includes(q.toLowerCase())
      );
    });
  }, [lines, filter, levelFilter]);

  const exportLogs = () => {
    const text = filteredLines
      .map((l) => `[${formatClock(l.at)}] [${l.alias}] ${l.line}`)
      .join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dockterm-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="hosts-view logs-view">
      <div className="hosts-toolbar">
        <div className="hosts-toolbar-left">
          <div className="view-heading">
            <LuScrollText size={16} aria-hidden="true" />
            <span>Live Multi-Host Logs</span>
            {streaming ? <span className="status-pill ok">Streaming</span> : null}
          </div>
          {streaming ? (
            <button type="button" className="hosts-tool-btn danger-btn" onClick={stopStream}>
              <LuSquare size={12} /> Stop Stream
            </button>
          ) : (
            <button
              type="button"
              className="hosts-tool-btn primary"
              disabled={!connected || selected.size === 0}
              onClick={startStream}
            >
              <LuPlay size={12} /> Start Stream ({selected.size})
            </button>
          )}
          <button
            type="button"
            className="hosts-tool-btn"
            disabled={!streaming}
            onClick={() => setPaused((v) => !v)}
          >
            {paused ? <LuPlay size={12} /> : <LuPause size={12} />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            className="hosts-tool-btn"
            disabled={lines.length === 0}
            onClick={() => setLines([])}
          >
            <LuTrash2 size={12} /> Clear
          </button>
          <button
            type="button"
            className="hosts-tool-btn"
            disabled={filteredLines.length === 0}
            onClick={exportLogs}
          >
            <LuDownload size={12} /> Export
          </button>
        </div>
      </div>

      <div className="logs-controls-bar">
        <div className="logs-source-row">
          <select
            className="fleet-interval-select"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            aria-label="Log source"
          >
            <option value="systemd">systemd (journalctl -f)</option>
            <option value="docker">Docker (docker logs -f)</option>
            <option value="file">File (tail -F)</option>
          </select>
          <input
            className="logs-target-input"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder={
              source === 'file'
                ? '/var/log/nginx/error.log'
                : source === 'docker'
                  ? 'container-name'
                  : 'service unit (optional, e.g. nginx)'
            }
          />
          <label className="check-row fleet-ts-check">
            <input
              type="checkbox"
              checked={useTailscale}
              onChange={(e) => setUseTailscale(e.target.checked)}
            />
            <span>Via Tailscale</span>
          </label>
        </div>

        <div className="logs-hosts-strip">
          {hosts.slice(0, 30).map((h) => {
            const alias = h.sshAlias || h.alias;
            const active = selected.has(alias);
            return (
              <button
                key={h.alias}
                type="button"
                className={`multi-host-chip ${active ? 'selected' : ''}`}
                onClick={() => toggleHost(alias)}
              >
                {active ? <LuCheck size={11} /> : null}
                <span>{h.alias}</span>
              </button>
            );
          })}
        </div>

        <div className="logs-filter-row">
          <input
            className="logs-filter-input"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter stream by text or regex (e.g. ERROR|502|timeout)…"
          />
          <div className="logs-level-pills">
            {[
              { id: 'all', label: `All (${lines.length})` },
              { id: 'error', label: 'Error', cls: 'env-prod' },
              { id: 'warn', label: 'Warn', cls: 'env-staging' },
              { id: 'info', label: 'Info', cls: 'env-dev' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                className={`filter-pill ${p.cls || ''} ${levelFilter === p.id ? 'active' : ''}`}
                onClick={() => setLevelFilter(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="form-error" style={{ margin: '0 24px 10px' }}>
          {error}
        </div>
      )}

      <div className="logs-stream-panel" ref={listRef}>
        {filteredLines.length === 0 ? (
          <div className="hosts-empty">
            {streaming
              ? 'Waiting for log lines…'
              : 'Select one or more hosts above and click Start Stream to tail logs in real time.'}
          </div>
        ) : (
          filteredLines.map((item) => (
            <div key={item.id} className={`log-line-row level-${item.level}`}>
              <span className="log-line-time">{formatClock(item.at)}</span>
              <span
                className="log-line-host"
                style={{ color: hostColorMap.get(item.alias) || '#60a5fa' }}
              >
                {item.alias}
              </span>
              <span className="log-line-text allow-text-select">{item.line}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
