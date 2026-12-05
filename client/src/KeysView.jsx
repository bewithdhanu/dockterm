import { useCallback, useEffect, useState } from 'react';
import {
  LuCheck,
  LuCopy,
  LuKeyRound,
  LuPlus,
  LuRefreshCw,
  LuSend,
  LuShieldAlert,
  LuShieldCheck,
} from 'react-icons/lu';
import { Modal } from './SshModals.jsx';

function GenerateKeyModal({ onGenerated, onClose }) {
  const [name, setName] = useState('id_ed25519_work');
  const [type, setType] = useState('ed25519');
  const [comment, setComment] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/ssh-keys/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), type, comment: comment.trim(), passphrase }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      onGenerated?.(data.keys || []);
      onClose?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Generate SSH Key Pair" onClose={onClose}>
      <form className="host-form" onSubmit={submit}>
        {error && <div className="form-error">{error}</div>}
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
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Generating…' : 'Generate Key'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CopyIdModal({ sshKey, hosts, onClose }) {
  const [alias, setAlias] = useState(hosts[0]?.alias || '');
  const [useTailscale, setUseTailscale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch('/api/ssh-keys/copy-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keyName: sshKey.name,
          alias: alias.trim(),
          useTailscale,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setResult(
        data.alreadyPresent
          ? `Key is already authorized on ${data.alias}.`
          : `Authorized ${sshKey.name}.pub on ${data.alias} (~/.ssh/authorized_keys).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Deploy Key · ${sshKey.name}.pub`} onClose={onClose}>
      <form className="host-form" onSubmit={submit}>
        {error && <div className="form-error">{error}</div>}
        {result && <div className="form-success">{result}</div>}
        <label>
          <span>Target SSH Host</span>
          {hosts.length > 0 ? (
            <select value={alias} onChange={(e) => setAlias(e.target.value)} required>
              {hosts.map((h) => (
                <option key={h.alias} value={h.alias}>
                  {h.alias} ({h.user ? `${h.user}@` : ''}{h.hostName || h.alias})
                </option>
              ))}
            </select>
          ) : (
            <input
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="user@host"
              required
            />
          )}
        </label>
        <label className="paste-guard-check">
          <input
            type="checkbox"
            checked={useTailscale}
            onChange={(e) => setUseTailscale(e.target.checked)}
          />
          <span>Connect via app-only Tailscale</span>
        </label>
        <p className="modal-hint">
          Safely appends your public key to remote <code>~/.ssh/authorized_keys</code> without creating duplicates.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Deploying…' : 'Deploy Public Key'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function KeysView({ hosts = [] }) {
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showGen, setShowGen] = useState(false);
  const [copyKey, setCopyKey] = useState(null);
  const [copiedName, setCopiedName] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ssh-keys');
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setKeys(Array.isArray(data.keys) ? data.keys : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copyPublicKey = async (k) => {
    if (!k.publicKey) return;
    try {
      await navigator.clipboard.writeText(k.publicKey);
      setCopiedName(k.name);
      setTimeout(() => setCopiedName((cur) => (cur === k.name ? null : cur)), 1600);
    } catch {
      /* ignore */
    }
  };

  const fixPerms = async (k) => {
    try {
      const res = await fetch(
        `/api/ssh-keys/${encodeURIComponent(k.name)}/fix-perms`,
        { method: 'POST' }
      );
      const data = await res.json();
      if (res.ok && Array.isArray(data.keys)) setKeys(data.keys);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="hosts-view keys-view">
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
            onClick={() => setShowGen(true)}
          >
            <LuPlus size={14} aria-hidden="true" /> Generate Key
          </button>
          <button type="button" className="hosts-tool-btn" onClick={load}>
            <LuRefreshCw size={13} aria-hidden="true" /> Refresh
          </button>
        </div>
        <div className="hosts-toolbar-right">
          <span className="muted-hint">
            Inspect fingerprints, fix 0600 permissions, and deploy keys with ssh-copy-id
          </span>
        </div>
      </div>

      {error && <div className="form-error" style={{ margin: '0 24px 12px' }}>{error}</div>}

      <div className="tunnels-grid-wrap">
        {loading ? (
          <div className="hosts-empty">Scanning ~/.ssh…</div>
        ) : keys.length === 0 ? (
          <div className="hosts-empty">
            No SSH keys found in <code>~/.ssh</code> — click <strong>Generate Key</strong> to create an Ed25519 key pair.
          </div>
        ) : (
          <div className="tunnels-grid">
            {keys.map((k) => (
              <div key={k.name} className="tunnel-card key-card">
                <div className="tunnel-card-head">
                  <div className="tunnel-card-title-wrap">
                    <LuKeyRound size={15} className="key-card-icon" />
                    <span className="tunnel-card-name">{k.name}</span>
                    <span className="tunnel-type-badge type-local">
                      {k.type}{k.bits ? ` · ${k.bits}` : ''}
                    </span>
                    {k.perm ? (
                      k.permWarning ? (
                        <button
                          type="button"
                          className="perm-warn-btn"
                          onClick={() => fixPerms(k)}
                          title="Private key permissions are too open for OpenSSH — click to chmod 0600"
                        >
                          <LuShieldAlert size={12} /> {k.perm} · Fix 0600
                        </button>
                      ) : (
                        <span className="perm-ok-badge" title="Private key permissions OK">
                          <LuShieldCheck size={12} /> {k.perm}
                        </span>
                      )
                    ) : null}
                  </div>
                </div>

                {k.fingerprint ? (
                  <div className="tunnel-route-line">
                    <code className="allow-text-select">{k.fingerprint}</code>
                  </div>
                ) : null}

                <div className="tunnel-card-foot">
                  <div className="tunnel-card-meta">
                    {k.comment || (k.publicPath ? '~/.ssh/' + k.name + '.pub' : 'Private key only')}
                  </div>
                  <div className="tunnel-card-actions">
                    {k.publicKey ? (
                      <>
                        <button
                          type="button"
                          className="btn-icon-text"
                          onClick={() => copyPublicKey(k)}
                        >
                          {copiedName === k.name ? <LuCheck size={13} /> : <LuCopy size={13} />}
                          {copiedName === k.name ? 'Copied .pub' : 'Copy .pub'}
                        </button>
                        <button
                          type="button"
                          className="btn-icon-text primary"
                          onClick={() => setCopyKey(k)}
                        >
                          <LuSend size={13} /> Deploy (ssh-copy-id)
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showGen && (
        <GenerateKeyModal
          onGenerated={(next) => setKeys(next)}
          onClose={() => setShowGen(false)}
        />
      )}
      {copyKey && (
        <CopyIdModal
          sshKey={copyKey}
          hosts={hosts}
          onClose={() => setCopyKey(null)}
        />
      )}
    </div>
  );
}
