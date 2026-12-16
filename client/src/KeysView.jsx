import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HostSelect } from './HostTagsUI.jsx';
import {
  LuCheck,
  LuCopy,
  LuFolderKey,
  LuKeyRound,
  LuPlus,
  LuRefreshCw,
  LuSearch,
  LuSend,
  LuServer,
  LuShieldAlert,
  LuShieldCheck,
} from 'react-icons/lu';

export const KEYS_CHANGED_EVENT = 'dockterm:ssh-keys-changed';

export function notifyKeysChanged(keys = null) {
  try {
    window.dispatchEvent(new CustomEvent(KEYS_CHANGED_EVENT, { detail: { keys } }));
  } catch {
    /* ignore */
  }
}

async function fetchPublicKeyFor(sshKey) {
  if (sshKey?.publicKey) {
    return { publicKey: sshKey.publicKey, derived: false };
  }
  const res = await fetch('/api/ssh-keys/public-key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keyId: sshKey.id || sshKey.privatePath || sshKey.name }),
  });
  const data = await res.json();
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return { publicKey: data.publicKey || '', derived: Boolean(data.derived) };
}

/** Right-side drawer for Generating a new SSH key or Inspecting & Deploying an existing key. */
export function KeyDetailPanel({
  mode = 'view', // 'generate' | 'view'
  sshKey = null,
  hosts = [],
  hostMeta = {},
  onClose,
  onKeysUpdated,
}) {
  // Generate form state
  const [name, setName] = useState('id_ed25519_work');
  const [type, setType] = useState('ed25519');
  const [comment, setComment] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState(null);

  // Inspect / Deploy state
  const [pubText, setPubText] = useState(sshKey?.publicKey || '');
  const [pubDerived, setPubDerived] = useState(false);
  const [pubLoading, setPubLoading] = useState(false);
  const [pubError, setPubError] = useState(null);
  const [copiedField, setCopiedField] = useState(null);
  const [fixingPerms, setFixingPerms] = useState(false);

  const [deployAlias, setDeployAlias] = useState(hosts[0]?.alias || '');
  const [useTailscale, setUseTailscale] = useState(false);
  const [deployBusy, setDeployBusy] = useState(false);
  const [deployResult, setDeployResult] = useState(null);
  const [deployError, setDeployError] = useState(null);

  useEffect(() => {
    setGenError(null);
    setDeployResult(null);
    setDeployError(null);
    setPubError(null);
    setCopiedField(null);
    setDeployAlias((cur) => cur || hosts[0]?.alias || '');

    if (mode !== 'view' || !sshKey) {
      setPubText('');
      setPubDerived(false);
      setPubLoading(false);
      return;
    }

    if (sshKey.publicKey) {
      setPubText(sshKey.publicKey);
      setPubDerived(false);
      setPubLoading(false);
      return;
    }

    let cancelled = false;
    setPubText('');
    setPubDerived(false);
    setPubLoading(true);
    fetchPublicKeyFor(sshKey)
      .then((res) => {
        if (cancelled) return;
        setPubText(res.publicKey);
        setPubDerived(res.derived);
      })
      .catch((err) => {
        if (cancelled) return;
        setPubError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setPubLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, sshKey?.id, sshKey?.publicKey, sshKey?.perm, hosts]);

  const copyText = async (field, text) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField((cur) => (cur === field ? null : cur)), 1500);
    } catch {
      /* ignore */
    }
  };

  const handleGenerate = async (e) => {
    e.preventDefault();
    setGenBusy(true);
    setGenError(null);
    try {
      const res = await fetch('/api/ssh-keys/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          type,
          comment: comment.trim(),
          passphrase,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const next = Array.isArray(data.keys) ? data.keys : [];
      onKeysUpdated?.(next);
      notifyKeysChanged(next);
      onClose?.();
    } catch (err) {
      setGenError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenBusy(false);
    }
  };

  const handleFixPerms = async () => {
    if (!sshKey) return;
    setFixingPerms(true);
    try {
      const res = await fetch('/api/ssh-keys/fix-perms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyId: sshKey.id || sshKey.privatePath || sshKey.name }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.keys)) {
        onKeysUpdated?.(data.keys);
        notifyKeysChanged(data.keys);
      }
    } catch {
      /* ignore */
    } finally {
      setFixingPerms(false);
    }
  };

  const handleDeploy = async (e) => {
    e.preventDefault();
    if (!sshKey || !deployAlias.trim()) return;
    setDeployBusy(true);
    setDeployError(null);
    setDeployResult(null);
    try {
      const res = await fetch('/api/ssh-keys/copy-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keyId: sshKey.id || sshKey.privatePath || sshKey.name,
          keyName: sshKey.name,
          alias: deployAlias.trim(),
          useTailscale,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setDeployResult(
        data.alreadyPresent
          ? `Key is already authorized on ${data.alias}.`
          : `Authorized ${sshKey.name} on ${data.alias} (~/.ssh/authorized_keys).`
      );
    } catch (err) {
      setDeployError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeployBusy(false);
    }
  };

  if (mode === 'generate') {
    return (
      <aside className="right-drawer detail-panel key-detail-panel" aria-label="Generate SSH key">
        <div className="right-drawer-body snippet-detail-body">
          <div className="snippet-side-form">
            <div className="detail-panel-header embedded side-form-header">
              <div>
                <div className="detail-panel-title">Generate SSH Key</div>
                <div className="detail-panel-sub">Saved to ~/.ssh/ with 0600 permissions</div>
              </div>
              <div className="detail-panel-header-actions">
                <button
                  type="button"
                  className="side-form-close"
                  onClick={onClose}
                  title="Close"
                  aria-label="Close"
                >
                  ×
                </button>
              </div>
            </div>

            <form className="host-form snippet-side-form-body" onSubmit={handleGenerate}>
              {genError && <div className="form-error">{genError}</div>}
              <label>
                <span>Key filename (inside ~/.ssh/)</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="id_ed25519_prod"
                  required
                  autoFocus
                />
              </label>
              <label>
                <span>Algorithm</span>
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="ed25519">Ed25519 (Recommended · fast &amp; modern)</option>
                  <option value="rsa">RSA 4096-bit (Legacy compatibility)</option>
                </select>
              </label>
              <label>
                <span>Comment (optional)</span>
                <input
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="you@workstation"
                />
              </label>
              <label>
                <span>Passphrase (optional)</span>
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Leave empty for no passphrase"
                />
              </label>
              <div className="side-form-actions">
                <button type="button" className="btn ghost side-form-save" onClick={onClose}>
                  Cancel
                </button>
                <button type="submit" className="btn primary side-form-save" disabled={genBusy}>
                  {genBusy ? 'Generating…' : 'Generate Key'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </aside>
    );
  }

  if (!sshKey) return null;

  return (
    <aside className="right-drawer detail-panel key-detail-panel" aria-label="SSH key details">
      <div className="right-drawer-body snippet-detail-body">
        <div className="snippet-side-form">
          <div className="detail-panel-header embedded side-form-header">
            <div style={{ minWidth: 0 }}>
              <div className="detail-panel-title" title={sshKey.name}>
                {sshKey.name}
              </div>
              <div className="detail-panel-sub">
                {sshKey.type}
                {sshKey.bits ? ` · ${sshKey.bits}-bit` : ''} ·{' '}
                {sshKey.source === 'ssh-config' ? 'SSH Config IdentityFile' : '~/.ssh'}
              </div>
            </div>
            <div className="detail-panel-header-actions">
              <button
                type="button"
                className="side-form-close"
                onClick={onClose}
                title="Close"
                aria-label="Close"
              >
                ×
              </button>
            </div>
          </div>

          <div className="key-detail-sections">
            <div className="key-meta-box">
              <div className="key-meta-row">
                <span className="key-meta-label">Location</span>
                <div className="key-meta-val-wrap">
                  <code className="allow-text-select" title={sshKey.privatePath || sshKey.publicPath}>
                    {sshKey.displayPath || sshKey.privatePath || sshKey.publicPath}
                  </code>
                  <button
                    type="button"
                    className="btn-icon-text"
                    onClick={() => copyText('path', sshKey.privatePath || sshKey.publicPath || '')}
                    title="Copy full file path"
                  >
                    {copiedField === 'path' ? <LuCheck size={12} /> : <LuCopy size={12} />}
                  </button>
                </div>
              </div>

              {sshKey.perm ? (
                <div className="key-meta-row">
                  <span className="key-meta-label">Permissions</span>
                  <div className="key-meta-val-wrap">
                    {sshKey.permWarning ? (
                      <button
                        type="button"
                        className="perm-warn-btn"
                        disabled={fixingPerms}
                        onClick={handleFixPerms}
                      >
                        <LuShieldAlert size={12} />
                        {fixingPerms ? 'Fixing…' : `${sshKey.perm} · Fix to 0600`}
                      </button>
                    ) : (
                      <span className="perm-ok-badge">
                        <LuShieldCheck size={12} /> {sshKey.perm} (Secure)
                      </span>
                    )}
                  </div>
                </div>
              ) : null}

              {sshKey.comment ? (
                <div className="key-meta-row">
                  <span className="key-meta-label">Comment</span>
                  <span className="key-meta-text allow-text-select">{sshKey.comment}</span>
                </div>
              ) : null}
            </div>

            {sshKey.fingerprint ? (
              <div className="key-detail-block">
                <div className="key-detail-block-head">
                  <span>SHA256 Fingerprint</span>
                  <button
                    type="button"
                    className="btn-icon-text"
                    onClick={() => copyText('fp', sshKey.fingerprint)}
                  >
                    {copiedField === 'fp' ? <LuCheck size={12} /> : <LuCopy size={12} />}
                    {copiedField === 'fp' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="key-code-block allow-text-select">{sshKey.fingerprint}</pre>
              </div>
            ) : null}

            {sshKey.usedByHosts?.length > 0 ? (
              <div className="key-detail-block">
                <div className="key-detail-block-head">
                  <span>Used by {sshKey.usedByHosts.length} SSH Host{sshKey.usedByHosts.length === 1 ? '' : 's'}</span>
                </div>
                <div className="key-hosts-chips">
                  {sshKey.usedByHosts.map((alias) => (
                    <span key={alias} className="key-host-chip">
                      <LuServer size={11} /> {alias}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="key-detail-block">
              <div className="key-detail-block-head">
                <span>
                  Public Key
                  {pubDerived ? ' (Derived)' : ''}
                </span>
                {pubText ? (
                  <button
                    type="button"
                    className="btn-icon-text"
                    onClick={() => copyText('pub', pubText)}
                  >
                    {copiedField === 'pub' ? <LuCheck size={12} /> : <LuCopy size={12} />}
                    {copiedField === 'pub' ? 'Copied' : 'Copy .pub'}
                  </button>
                ) : null}
              </div>
              {pubLoading ? (
                <div className="detail-hint">Extracting public key…</div>
              ) : pubError ? (
                <div className="detail-hint">{pubError}</div>
              ) : pubText ? (
                <pre className="key-code-block key-pub-block allow-text-select">{pubText}</pre>
              ) : (
                <div className="detail-hint">No public key available.</div>
              )}
            </div>

            <div className="host-meta-divider">Deploy via ssh-copy-id</div>
            <form className="host-form" onSubmit={handleDeploy}>
              {deployError && <div className="form-error">{deployError}</div>}
              {deployResult && <div className="form-success">{deployResult}</div>}

              <div className="dt-tag-form-field">
                <span className="dt-tag-form-label">Target SSH Host</span>
                {hosts.length > 0 ? (
                  <HostSelect
                    value={deployAlias}
                    onChange={setDeployAlias}
                    hosts={hosts}
                    hostMeta={hostMeta}
                    placeholder="Select target SSH host…"
                    ariaLabel="Target SSH Host"
                  />
                ) : (
                  <input
                    value={deployAlias}
                    onChange={(e) => setDeployAlias(e.target.value)}
                    placeholder="user@host"
                    required
                  />
                )}
              </div>

              <label className="check-row">
                <input
                  type="checkbox"
                  checked={useTailscale}
                  onChange={(e) => setUseTailscale(e.target.checked)}
                />
                <span>Connect via app-only Tailscale</span>
              </label>

              <p className="detail-hint" style={{ margin: 0 }}>
                Safely appends this public key to remote <code>~/.ssh/authorized_keys</code> without duplicates.
              </p>

              <button
                type="submit"
                className="btn primary"
                disabled={deployBusy || (!pubText && !sshKey.hasPublicKey)}
              >
                <LuSend size={13} />
                {deployBusy ? 'Deploying…' : 'Deploy Public Key'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </aside>
  );
}

export function KeysView({
  selectedKeyId = null,
  onOpenGenerate,
  onSelectKey,
  onKeysSync,
}) {
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all'); // 'all' | 'ssh-dir' | 'ssh-config' | 'warn'
  const [copiedId, setCopiedId] = useState(null);
  const [copyBusyId, setCopyBusyId] = useState(null);
  const onKeysSyncRef = useRef(onKeysSync);
  onKeysSyncRef.current = onKeysSync;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ssh-keys');
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const list = Array.isArray(data.keys) ? data.keys : [];
      setKeys(list);
      onKeysSyncRef.current?.(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onChanged = (e) => {
      if (Array.isArray(e?.detail?.keys)) {
        setKeys(e.detail.keys);
        onKeysSyncRef.current?.(e.detail.keys);
      } else {
        void load();
      }
    };
    window.addEventListener(KEYS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(KEYS_CHANGED_EVENT, onChanged);
  }, [load]);

  const copyPublicKey = async (k) => {
    const id = k.id || k.name;
    setCopyBusyId(id);
    setError(null);
    try {
      const { publicKey } = await fetchPublicKeyFor(k);
      if (!publicKey) throw new Error('Public key unavailable');
      await navigator.clipboard.writeText(publicKey);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCopyBusyId(null);
    }
  };

  const fixPerms = async (k) => {
    try {
      const res = await fetch('/api/ssh-keys/fix-perms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyId: k.id || k.privatePath || k.name }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.keys)) {
        setKeys(data.keys);
        onKeysSync?.(data.keys);
      }
    } catch {
      /* ignore */
    }
  };

  const counts = useMemo(() => {
    let sshDir = 0;
    let sshConfig = 0;
    let warn = 0;
    for (const k of keys) {
      if (k.source === 'ssh-config') sshConfig += 1;
      else sshDir += 1;
      if (k.permWarning) warn += 1;
    }
    return { sshDir, sshConfig, warn };
  }, [keys]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return keys.filter((k) => {
      if (filter === 'ssh-dir' && k.source === 'ssh-config') return false;
      if (filter === 'ssh-config' && k.source !== 'ssh-config') return false;
      if (filter === 'warn' && !k.permWarning) return false;
      if (!q) return true;
      const hay = [
        k.name,
        k.displayPath,
        k.type,
        k.fingerprint,
        k.comment,
        ...(k.usedByHosts || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [keys, filter, query]);

  return (
    <div className="hosts-view keys-view">
      <div className="hosts-search-row">
        <div className="hosts-search">
          <LuSearch className="hosts-search-icon" size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search SSH keys by name, path, host alias, or fingerprint…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="hosts-toolbar">
        <div className="hosts-toolbar-left">
          <div className="view-heading">
            <LuKeyRound size={16} aria-hidden="true" />
            <span>SSH Keys</span>
            <span className="sidebar-count">{keys.length}</span>
          </div>
          <button
            type="button"
            className="hosts-tool-btn primary"
            onClick={() => onOpenGenerate?.()}
          >
            <LuPlus size={14} aria-hidden="true" /> Generate Key
          </button>
          <button type="button" className="hosts-tool-btn" onClick={load}>
            <LuRefreshCw size={13} aria-hidden="true" /> Refresh
          </button>
        </div>
        <div className="hosts-toolbar-right">
          <span className="muted-hint">
            Scans ~/.ssh and every IdentityFile in ~/.ssh/config
          </span>
        </div>
      </div>

      {keys.length > 0 && (
        <div className="hosts-filter-pills" role="toolbar" aria-label="Filter SSH keys">
          <button
            type="button"
            className={`filter-pill ${filter === 'all' ? 'active' : ''}`}
            onClick={() => setFilter('all')}
          >
            All ({keys.length})
          </button>
          <button
            type="button"
            className={`filter-pill ${filter === 'ssh-dir' ? 'active' : ''}`}
            onClick={() => setFilter(filter === 'ssh-dir' ? 'all' : 'ssh-dir')}
          >
            ~/.ssh ({counts.sshDir})
          </button>
          {counts.sshConfig > 0 && (
            <button
              type="button"
              className={`filter-pill ${filter === 'ssh-config' ? 'active' : ''}`}
              onClick={() => setFilter(filter === 'ssh-config' ? 'all' : 'ssh-config')}
            >
              From SSH Config ({counts.sshConfig})
            </button>
          )}
          {counts.warn > 0 && (
            <button
              type="button"
              className={`filter-pill env-staging ${filter === 'warn' ? 'active' : ''}`}
              onClick={() => setFilter(filter === 'warn' ? 'all' : 'warn')}
            >
              <LuShieldAlert size={12} /> Perm Warnings ({counts.warn})
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="form-error" style={{ margin: '0 24px 12px' }}>
          {error}
        </div>
      )}

      <div className="tunnels-grid-wrap">
        {loading ? (
          <div className="hosts-empty">Scanning ~/.ssh and ~/.ssh/config keys…</div>
        ) : keys.length === 0 ? (
          <div className="ops-empty-card">
            <LuKeyRound size={28} />
            <h3>No SSH keys found</h3>
            <p>
              No private keys were discovered in <code>~/.ssh</code> or your SSH config. Generate a fresh Ed25519 key pair to get started.
            </p>
            <button
              type="button"
              className="hosts-tool-btn primary"
              onClick={() => onOpenGenerate?.()}
            >
              <LuPlus size={14} /> Generate Key
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="hosts-empty">No SSH keys match your search.</div>
        ) : (
          <div className="keys-grid">
            {filtered.map((k) => {
              const keyId = k.id || k.name;
              const isSelected = selectedKeyId === keyId;
              const hostCount = k.usedByHosts?.length || 0;
              return (
                <div
                  key={keyId}
                  className={`tunnel-card key-card clickable ${isSelected ? 'selected' : ''}`}
                  onClick={() => onSelectKey?.(k)}
                >
                  <div className="key-card-top">
                    <div className="key-card-title-row">
                      <span className="key-card-avatar">
                        {k.source === 'ssh-config' ? (
                          <LuFolderKey size={15} />
                        ) : (
                          <LuKeyRound size={15} />
                        )}
                      </span>
                      <div className="key-card-ident">
                        <div className="key-card-name" title={k.name}>
                          {k.name}
                        </div>
                        <div className="key-card-path" title={k.displayPath || k.privatePath}>
                          {k.displayPath || k.comment || '~/.ssh'}
                        </div>
                      </div>
                    </div>

                    <div className="key-card-badges">
                      <span className="tunnel-type-badge type-local">
                        {k.type}
                        {k.bits ? ` · ${k.bits}` : ''}
                      </span>
                      {k.perm ? (
                        k.permWarning ? (
                          <button
                            type="button"
                            className="perm-warn-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              void fixPerms(k);
                            }}
                            title="Permissions too open for OpenSSH — click to chmod 0600"
                          >
                            <LuShieldAlert size={11} /> {k.perm} · Fix
                          </button>
                        ) : (
                          <span className="perm-ok-badge" title="Private key permissions OK">
                            <LuShieldCheck size={11} /> {k.perm}
                          </span>
                        )
                      ) : null}
                    </div>
                  </div>

                  {k.fingerprint ? (
                    <div className="key-fp-pill" title={k.fingerprint}>
                      <code>{k.fingerprint}</code>
                    </div>
                  ) : null}

                  <div className="key-card-bottom">
                    <div className="key-card-usage">
                      {hostCount > 0 ? (
                        <>
                          {k.usedByHosts.slice(0, 2).map((alias) => (
                            <span key={alias} className="key-host-chip" title={`Used by ${alias}`}>
                              {alias}
                            </span>
                          ))}
                          {hostCount > 2 ? (
                            <span className="key-host-more">+{hostCount - 2}</span>
                          ) : null}
                        </>
                      ) : (
                        <span className="key-card-comment" title={k.comment || ''}>
                          {k.comment || (k.source === 'ssh-config' ? 'SSH Config key' : '~/.ssh key')}
                        </span>
                      )}
                    </div>

                    <div
                      className="key-card-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {k.hasPublicKey || k.publicKey ? (
                        <button
                          type="button"
                          className="btn-icon-text"
                          disabled={copyBusyId === keyId}
                          onClick={() => copyPublicKey(k)}
                          title="Copy OpenSSH public key"
                        >
                          {copiedId === keyId ? <LuCheck size={12} /> : <LuCopy size={12} />}
                          {copiedId === keyId ? 'Copied' : 'Copy .pub'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn-icon-text primary"
                        onClick={() => onSelectKey?.(k)}
                        title="Inspect key & deploy via ssh-copy-id"
                      >
                        <LuSend size={12} /> Deploy
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
