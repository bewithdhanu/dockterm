import { useCallback, useEffect, useState } from 'react';
import {
  LuBox,
  LuCog,
  LuFileText,
  LuPlay,
  LuRefreshCw,
  LuRotateCw,
  LuSquare,
  LuTerminal,
  LuX,
} from 'react-icons/lu';

export function RemoteOpsPanel({
  alias,
  useTailscale = false,
  onExecInTerminal,
  onClose,
}) {
  const [tab, setTab] = useState('docker'); // docker | systemd
  const [query, setQuery] = useState('');
  const [dockerData, setDockerData] = useState(null);
  const [systemdData, setSystemdData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const [error, setError] = useState(null);
  const [logsView, setLogsView] = useState(null); // { title, text }

  const loadTab = useCallback(
    async (which) => {
      if (!alias) return;
      setLoading(true);
      setError(null);
      try {
        const endpoint =
          which === 'docker' ? '/api/ops/docker/list' : '/api/ops/systemd/list';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ alias, useTailscale }),
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        if (which === 'docker') setDockerData(data);
        else setSystemdData(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [alias, useTailscale]
  );

  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  const runDockerAction = async (container, action) => {
    setBusyKey(`docker:${container}:${action}`);
    setError(null);
    try {
      const res = await fetch('/api/ops/docker/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alias, container, action, useTailscale }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
      await loadTab('docker');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const viewDockerLogs = async (container) => {
    setBusyKey(`docker:${container}:logs`);
    setError(null);
    try {
      const res = await fetch('/api/ops/docker/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alias, container, lines: 150, useTailscale }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
      setLogsView({ title: `Docker logs · ${container}`, text: data.logs || '(empty)' });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const runSystemdAction = async (unit, action) => {
    setBusyKey(`sys:${unit}:${action}`);
    setError(null);
    try {
      const res = await fetch('/api/ops/systemd/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alias, unit, action, useTailscale }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
      await loadTab('systemd');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const viewSystemdLogs = async (unit) => {
    setBusyKey(`sys:${unit}:logs`);
    setError(null);
    try {
      const res = await fetch('/api/ops/systemd/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alias, unit, lines: 150, useTailscale }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
      setLogsView({ title: `journalctl · ${unit}`, text: data.logs || '(empty)' });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const q = query.trim().toLowerCase();
  const containers = (dockerData?.containers || []).filter(
    (c) =>
      !q ||
      c.name.toLowerCase().includes(q) ||
      c.image.toLowerCase().includes(q) ||
      c.state.toLowerCase().includes(q)
  );
  const services = (systemdData?.services || []).filter(
    (s) =>
      !q ||
      s.unit.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      s.active.toLowerCase().includes(q)
  );

  return (
    <div className="term-drawer remote-ops-drawer">
      <div className="term-drawer-head">
        <div className="ops-tabs">
          <button
            type="button"
            className={`ops-tab ${tab === 'docker' ? 'active' : ''}`}
            onClick={() => {
              setTab('docker');
              setLogsView(null);
            }}
          >
            <LuBox size={13} /> Docker
          </button>
          <button
            type="button"
            className={`ops-tab ${tab === 'systemd' ? 'active' : ''}`}
            onClick={() => {
              setTab('systemd');
              setLogsView(null);
            }}
          >
            <LuCog size={13} /> Systemd
          </button>
        </div>

        <input
          className="term-drawer-search"
          type="search"
          placeholder={tab === 'docker' ? 'Filter containers…' : 'Filter systemd units…'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <div className="ops-head-right">
          <button
            type="button"
            className="btn-icon-text"
            onClick={() => loadTab(tab)}
            disabled={loading}
            title="Refresh"
          >
            <LuRefreshCw size={13} />
          </button>
          <button
            type="button"
            className="btn-icon-text"
            onClick={onClose}
            title="Close"
          >
            <LuX size={14} />
          </button>
        </div>
      </div>

      {error && <div className="form-error" style={{ margin: '6px 12px' }}>{error}</div>}

      {logsView ? (
        <div className="ops-logs-wrap">
          <div className="ops-logs-bar">
            <strong>{logsView.title}</strong>
            <button
              type="button"
              className="btn-icon-text"
              onClick={() => setLogsView(null)}
            >
              Back to list
            </button>
          </div>
          <pre className="ops-logs-pre allow-text-select">{logsView.text}</pre>
        </div>
      ) : tab === 'docker' ? (
        <div className="ops-table-wrap">
          {loading && !dockerData ? (
            <div className="ops-empty">Loading Docker containers…</div>
          ) : dockerData?.available === false ? (
            <div className="ops-empty">{dockerData.note}</div>
          ) : containers.length === 0 ? (
            <div className="ops-empty">No matching containers</div>
          ) : (
            <table className="term-table ops-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Image</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {containers.map((c) => {
                  const running = c.state === 'running';
                  return (
                    <tr key={c.fullId || c.name}>
                      <td>
                        <span className={`ops-dot ${running ? 'ok' : 'off'}`} />
                        <strong>{c.name}</strong>
                      </td>
                      <td className="muted-cell">{c.image}</td>
                      <td>{c.status}</td>
                      <td className="ops-actions-cell">
                        <button
                          type="button"
                          className="btn-icon-text"
                          disabled={Boolean(busyKey)}
                          onClick={() => viewDockerLogs(c.name)}
                          title="View logs"
                        >
                          <LuFileText size={12} /> Logs
                        </button>
                        {running && onExecInTerminal ? (
                          <button
                            type="button"
                            className="btn-icon-text"
                            onClick={() => {
                              onExecInTerminal(
                                `docker exec -it ${c.name} sh -c 'command -v bash >/dev/null && exec bash || exec sh'\n`
                              );
                              onClose?.();
                            }}
                            title="Exec interactive shell in terminal"
                          >
                            <LuTerminal size={12} /> Shell
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="btn-icon-text"
                          disabled={Boolean(busyKey)}
                          onClick={() => runDockerAction(c.name, 'restart')}
                          title="Restart container"
                        >
                          <LuRotateCw size={12} />
                        </button>
                        <button
                          type="button"
                          className={`btn-icon-text ${running ? 'danger' : ''}`}
                          disabled={Boolean(busyKey)}
                          onClick={() => runDockerAction(c.name, running ? 'stop' : 'start')}
                          title={running ? 'Stop' : 'Start'}
                        >
                          {running ? <LuSquare size={11} /> : <LuPlay size={11} />}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="ops-table-wrap">
          {loading && !systemdData ? (
            <div className="ops-empty">Loading systemd services…</div>
          ) : systemdData?.available === false ? (
            <div className="ops-empty">{systemdData.note}</div>
          ) : services.length === 0 ? (
            <div className="ops-empty">No matching services</div>
          ) : (
            <table className="term-table ops-table">
              <thead>
                <tr>
                  <th>Unit</th>
                  <th>State</th>
                  <th>Description</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {services.map((s) => {
                  const running = s.active === 'active';
                  return (
                    <tr key={s.unit}>
                      <td>
                        <span className={`ops-dot ${running ? 'ok' : s.active === 'failed' ? 'fail' : 'off'}`} />
                        <strong>{s.unit}</strong>
                      </td>
                      <td>{s.active} ({s.sub})</td>
                      <td className="muted-cell">{s.description}</td>
                      <td className="ops-actions-cell">
                        <button
                          type="button"
                          className="btn-icon-text"
                          disabled={Boolean(busyKey)}
                          onClick={() => viewSystemdLogs(s.unit)}
                          title="View journalctl logs"
                        >
                          <LuFileText size={12} /> Logs
                        </button>
                        <button
                          type="button"
                          className="btn-icon-text"
                          disabled={Boolean(busyKey)}
                          onClick={() => runSystemdAction(s.unit, 'restart')}
                          title="Restart unit"
                        >
                          <LuRotateCw size={12} />
                        </button>
                        <button
                          type="button"
                          className={`btn-icon-text ${running ? 'danger' : ''}`}
                          disabled={Boolean(busyKey)}
                          onClick={() => runSystemdAction(s.unit, running ? 'stop' : 'start')}
                          title={running ? 'Stop' : 'Start'}
                        >
                          {running ? <LuSquare size={11} /> : <LuPlay size={11} />}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
