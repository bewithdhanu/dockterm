import { useCallback, useEffect, useMemo, useState } from 'react';
import { LuBox, LuRefreshCw, LuSearch, LuTerminal } from 'react-icons/lu';

export function ContainersView({ onAttachContainer }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('docker'); // 'docker' | 'k8s'
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/containers');
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dockerList = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.docker?.containers || []).filter((c) => {
      if (!q) return true;
      return `${c.name} ${c.image} ${c.id} ${c.ports}`.toLowerCase().includes(q);
    });
  }, [data, query]);

  const podList = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.kubernetes?.pods || []).filter((p) => {
      if (!q) return true;
      return `${p.namespace} ${p.name} ${(p.containers || []).join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [data, query]);

  return (
    <div className="hosts-view containers-view">
      <div className="hosts-search-row">
        <div className="hosts-search">
          <LuSearch className="hosts-search-icon" size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder="Filter local Docker containers or Kubernetes pods…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="hosts-toolbar">
        <div className="hosts-toolbar-left">
          <div className="view-heading">
            <LuBox size={16} aria-hidden="true" />
            <span>Local Containers &amp; Pods</span>
          </div>
          <button type="button" className="hosts-tool-btn" onClick={() => void load()}>
            <LuRefreshCw size={13} className={loading ? 'ts-spin' : ''} /> Refresh
          </button>
        </div>
        <div className="hosts-toolbar-right">
          <span className="muted-hint">
            One-click interactive shell via docker exec / kubectl exec
          </span>
        </div>
      </div>

      <div className="hosts-filter-pills" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'docker'}
          className={`filter-pill ${tab === 'docker' ? 'active' : ''}`}
          onClick={() => setTab('docker')}
        >
          Docker ({data?.docker?.containers?.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'k8s'}
          className={`filter-pill ${tab === 'k8s' ? 'active' : ''}`}
          onClick={() => setTab('k8s')}
        >
          Kubernetes Pods ({data?.kubernetes?.pods?.length ?? 0})
          {data?.kubernetes?.context ? ` · ${data.kubernetes.context}` : ''}
        </button>
      </div>

      {error && (
        <div className="form-error" style={{ margin: '0 24px 12px' }}>
          {error}
        </div>
      )}

      <div className="tunnels-grid-wrap">
        {loading ? (
          <div className="hosts-empty">Scanning local Docker daemon and kubectl context…</div>
        ) : tab === 'docker' ? (
          !data?.docker?.available ? (
            <div className="hosts-empty">
              {data?.docker?.note || 'Docker is not running locally.'}
            </div>
          ) : dockerList.length === 0 ? (
            <div className="hosts-empty">No running local Docker containers found.</div>
          ) : (
            <div className="tunnels-grid">
              {dockerList.map((c) => (
                <div key={c.id} className="tunnel-card">
                  <div className="tunnel-card-head">
                    <div className="tunnel-card-title-wrap">
                      <span className="tunnel-dot active" />
                      <span className="tunnel-card-name">{c.name}</span>
                      <span className="tunnel-type-badge type-local">Docker</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-xs primary"
                      onClick={() =>
                        onAttachContainer?.({
                          kind: 'docker',
                          target: c.id || c.name,
                          name: c.name,
                        })
                      }
                    >
                      <LuTerminal size={11} /> Shell
                    </button>
                  </div>
                  <div className="tunnel-route-line">
                    <code>{c.image}</code>
                  </div>
                  <div className="tunnel-card-foot">
                    <div className="tunnel-card-meta">{c.status}</div>
                    {c.ports ? <div className="tunnel-card-meta">{c.ports}</div> : null}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : !data?.kubernetes?.available ? (
          <div className="hosts-empty">
            {data?.kubernetes?.note || 'No reachable Kubernetes cluster configured in kubectl.'}
          </div>
        ) : podList.length === 0 ? (
          <div className="hosts-empty">No running Kubernetes pods found.</div>
        ) : (
          <div className="tunnels-grid">
            {podList.map((p) => (
              <div key={`${p.namespace}/${p.name}`} className="tunnel-card">
                <div className="tunnel-card-head">
                  <div className="tunnel-card-title-wrap">
                    <span className="tunnel-dot active" />
                    <span className="tunnel-card-name" title={p.name}>
                      {p.name}
                    </span>
                    <span className="tunnel-type-badge type-dynamic">{p.namespace}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-xs primary"
                    onClick={() =>
                      onAttachContainer?.({
                        kind: 'kubectl',
                        namespace: p.namespace,
                        pod: p.name,
                        container: p.containers?.[0] || '',
                      })
                    }
                  >
                    <LuTerminal size={11} /> Exec
                  </button>
                </div>
                <div className="tunnel-card-foot">
                  <div className="tunnel-card-meta">
                    Ready: <strong>{p.ready}</strong>
                    {p.containers?.length > 1
                      ? ` · Containers: ${p.containers.join(', ')}`
                      : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
