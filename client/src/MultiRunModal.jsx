import { useMemo, useState } from 'react';
import { LuCheck, LuCopy, LuFolder, LuPlay, LuX } from 'react-icons/lu';
import { Modal } from './SshModals.jsx';
import { extractSnippetVars, renderSnippetCommand } from './snippetVars.js';
import { collectAllTags, hostHasTag } from './hostTags.js';
import { TagPill } from './HostTagsUI.jsx';

export function MultiRunModal({
  hosts = [],
  hostMeta = {},
  initialSelectedAliases = [],
  snippets = [],
  initialCommand = '',
  onClose,
}) {
  const [selected, setSelected] = useState(() => new Set(initialSelectedAliases));
  const [tagFilter, setTagFilter] = useState('');
  const [command, setCommand] = useState(initialCommand || '');
  const [useTailscale, setUseTailscale] = useState(false);
  const [varValues, setVarValues] = useState({});
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [copiedAlias, setCopiedAlias] = useState(null);

  const vars = useMemo(() => extractSnippetVars(command), [command]);
  const renderedCommand = useMemo(
    () => renderSnippetCommand(command, varValues),
    [command, varValues]
  );

  const allTags = useMemo(() => collectAllTags(hosts, hostMeta), [hosts, hostMeta]);
  const visibleHosts = useMemo(
    () => (tagFilter ? hosts.filter((h) => hostHasTag(h, hostMeta, tagFilter)) : hosts),
    [hosts, hostMeta, tagFilter]
  );

  const toggleTagHosts = (tag) => {
    const matching = hosts.filter((h) => hostHasTag(h, hostMeta, tag)).map((h) => h.alias);
    if (!matching.length) return;
    setSelected((prev) => {
      const next = new Set(prev);
      const allIn = matching.every((a) => next.has(a));
      for (const a of matching) {
        if (allIn) next.delete(a);
        else next.add(a);
      }
      return next;
    });
  };

  const toggleAlias = (alias) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });
  };

  const applySnippet = (snippetId) => {
    const s = snippets.find((item) => item.id === snippetId);
    if (!s) return;
    setCommand(s.command || '');
    const init = {};
    for (const v of extractSnippetVars(s.command || '')) {
      init[v.name] = v.defaultValue || '';
    }
    setVarValues(init);
  };

  const runAll = async (e) => {
    e.preventDefault();
    const aliases = [...selected];
    if (!aliases.length || !renderedCommand.trim()) return;
    setRunning(true);
    setError(null);
    setReport(null);
    try {
      const res = await fetch('/api/ops/multi-exec', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aliases,
          command: renderedCommand,
          useTailscale,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const copyOut = async (item) => {
    try {
      await navigator.clipboard.writeText(
        [item.stdout, item.stderr].filter(Boolean).join('\n')
      );
      setCopiedAlias(item.alias);
      setTimeout(() => setCopiedAlias(null), 1400);
    } catch {
      /* ignore */
    }
  };

  return (
    <Modal title={`Multi-Host Runner (${selected.size} selected)`} onClose={onClose} wide>
      <form className="multi-run-form" onSubmit={runAll}>
        {error && <div className="form-error">{error}</div>}

        {allTags.length > 0 && (
          <div className="multi-run-tags">
            <span className="ops-tag-ribbon-label">
              <LuFolder size={11} /> Select by group:
            </span>
            {allTags.map((t) => {
              const matching = hosts.filter((h) => hostHasTag(h, hostMeta, t.tag));
              const allIn = matching.length > 0 && matching.every((h) => selected.has(h.alias));
              return (
                <TagPill
                  key={t.tag}
                  tag={t.tag}
                  count={t.count}
                  size="xs"
                  active={allIn}
                  onClick={() => {
                    toggleTagHosts(t.tag);
                    setTagFilter((cur) => (cur === t.tag ? '' : t.tag));
                  }}
                  title={allIn ? `Deselect all ${t.tag} hosts` : `Select all ${t.tag} hosts`}
                />
              );
            })}
            {tagFilter && (
              <button
                type="button"
                className="logs-clear-link"
                onClick={() => setTagFilter('')}
              >
                Show all
              </button>
            )}
          </div>
        )}

        <div className="multi-run-hosts">
          {visibleHosts.map((h) => {
            const active = selected.has(h.alias);
            return (
              <button
                key={h.alias}
                type="button"
                className={`multi-host-chip ${active ? 'selected' : ''}`}
                onClick={() => toggleAlias(h.alias)}
              >
                {active ? <LuCheck size={12} /> : null}
                <span>{h.alias}</span>
              </button>
            );
          })}
        </div>

        <div className="multi-run-controls">
          {snippets.length > 0 && (
            <select
              className="multi-snippet-select"
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) applySnippet(e.target.value);
              }}
            >
              <option value="">Insert saved snippet…</option>
              {snippets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          <label className="paste-guard-check">
            <input
              type="checkbox"
              checked={useTailscale}
              onChange={(e) => setUseTailscale(e.target.checked)}
            />
            <span>Run via Tailscale</span>
          </label>
        </div>

        <textarea
          className="paste-guard-textarea allow-text-select"
          rows={4}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="uptime && df -h /"
          spellCheck={false}
          required
        />

        {vars.length > 0 && (
          <div className="snippet-vars-grid">
            {vars.map((v) => (
              <label key={v.name}>
                <span><code>{`{{${v.name}}}`}</code></span>
                <input
                  value={varValues[v.name] ?? v.defaultValue ?? ''}
                  onChange={(e) =>
                    setVarValues((prev) => ({ ...prev, [v.name]: e.target.value }))
                  }
                  placeholder={v.defaultValue || `Enter ${v.name}`}
                />
              </label>
            ))}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={running || selected.size === 0 || !renderedCommand.trim()}
          >
            <LuPlay size={13} />{' '}
            {running ? `Running on ${selected.size} hosts…` : `Run on ${selected.size} host${selected.size === 1 ? '' : 's'}`}
          </button>
        </div>
      </form>

      {report && (
        <div className="multi-run-results">
          <div className="multi-run-summary">
            <span>Total: <strong>{report.total}</strong></span>
            <span className="ok">Succeeded: <strong>{report.succeeded}</strong></span>
            <span className={report.failed > 0 ? 'fail' : ''}>
              Failed: <strong>{report.failed}</strong>
            </span>
          </div>
          <div className="multi-run-list">
            {(report.results || []).map((r) => (
              <details key={r.alias} className={`multi-res-item ${r.ok ? 'ok' : 'fail'}`} open>
                <summary>
                  <span className="multi-res-status">
                    {r.ok ? <LuCheck size={13} /> : <LuX size={13} />}
                  </span>
                  <strong>{r.alias}</strong>
                  <span className="multi-res-meta">
                    exit {r.exitCode} · {r.durationMs}ms
                  </span>
                  <button
                    type="button"
                    className="btn-icon-text"
                    onClick={(e) => {
                      e.preventDefault();
                      copyOut(r);
                    }}
                  >
                    <LuCopy size={12} /> {copiedAlias === r.alias ? 'Copied' : 'Copy'}
                  </button>
                </summary>
                <pre className="multi-res-pre allow-text-select">
                  {[r.stdout, r.stderr].filter(Boolean).join('\n') || '(no output)'}
                </pre>
              </details>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
