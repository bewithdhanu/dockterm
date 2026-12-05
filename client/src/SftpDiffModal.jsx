import { useCallback, useEffect, useState } from 'react';
import { LuArrowLeft, LuArrowRight, LuRefreshCw } from 'react-icons/lu';
import { Modal } from './SshModals.jsx';

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

const STATUS_LABEL = {
  'only-left': 'Only in Left',
  'only-right': 'Only in Right',
  'left-newer': 'Left Newer',
  'right-newer': 'Right Newer',
  different: 'Different Size',
  identical: 'Identical',
};

export function SftpDiffModal({
  leftPane,
  rightPane,
  onSyncTransfer,
  onClose,
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [diff, setDiff] = useState(null);
  const [showIdentical, setShowIdentical] = useState(false);
  const [selected, setSelected] = useState(() => new Set());

  const runDiff = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/sftp/diff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leftSessionId: leftPane.mode === 'remote' ? leftPane.sessionId : null,
          leftPath: leftPane.path,
          rightSessionId: rightPane.mode === 'remote' ? rightPane.sessionId : null,
          rightPath: rightPane.path,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setDiff(data);
      const changed = (data.items || [])
        .filter((i) => i.status !== 'identical')
        .map((i) => i.name);
      setSelected(new Set(changed));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [leftPane, rightPane]);

  useEffect(() => {
    void runDiff();
  }, [runDiff]);

  const items = (diff?.items || []).filter(
    (i) => showIdentical || i.status !== 'identical'
  );

  const toggleItem = (name) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const syncDirection = (dir) => {
    if (!diff) return;
    const chosen = (diff.items || []).filter((i) => selected.has(i.name));
    if (dir === 'left-to-right') {
      const paths = chosen.filter((i) => i.left?.path).map((i) => i.left.path);
      if (!paths.length) return;
      onSyncTransfer?.({
        sourceSessionId: leftPane.mode === 'remote' ? leftPane.sessionId : null,
        destSessionId: rightPane.mode === 'remote' ? rightPane.sessionId : null,
        sourcePaths: paths,
        destDir: rightPane.path,
      });
      onClose?.();
    } else {
      const paths = chosen.filter((i) => i.right?.path).map((i) => i.right.path);
      if (!paths.length) return;
      onSyncTransfer?.({
        sourceSessionId: rightPane.mode === 'remote' ? rightPane.sessionId : null,
        destSessionId: leftPane.mode === 'remote' ? leftPane.sessionId : null,
        sourcePaths: paths,
        destDir: leftPane.path,
      });
      onClose?.();
    }
  };

  const leftSelectedCount = (diff?.items || []).filter(
    (i) => selected.has(i.name) && i.left?.path
  ).length;
  const rightSelectedCount = (diff?.items || []).filter(
    (i) => selected.has(i.name) && i.right?.path
  ).length;

  return (
    <Modal
      title={`Folder Diff · ${leftPane.label} ↔ ${rightPane.label}`}
      onClose={onClose}
      wide
    >
      <div className="sftp-diff-modal">
        <div className="sftp-diff-paths">
          <div>
            <strong>{leftPane.label}:</strong> <code>{leftPane.path}</code>
          </div>
          <div>
            <strong>{rightPane.label}:</strong> <code>{rightPane.path}</code>
          </div>
        </div>

        <div className="sftp-diff-bar">
          {diff?.summary && (
            <div className="sftp-diff-pills">
              <span className="diff-pill only-left">Only Left: {diff.summary.onlyLeft}</span>
              <span className="diff-pill only-right">Only Right: {diff.summary.onlyRight}</span>
              <span className="diff-pill newer">
                Modified: {diff.summary.leftNewer + diff.summary.rightNewer + diff.summary.different}
              </span>
              <span className="diff-pill identical">Identical: {diff.summary.identical}</span>
            </div>
          )}
          <div className="sftp-diff-bar-right">
            <label className="paste-guard-check">
              <input
                type="checkbox"
                checked={showIdentical}
                onChange={(e) => setShowIdentical(e.target.checked)}
              />
              <span>Show identical</span>
            </label>
            <button
              type="button"
              className="btn-icon-text"
              onClick={runDiff}
              disabled={loading}
            >
              <LuRefreshCw size={12} /> Refresh
            </button>
          </div>
        </div>

        {error && <div className="form-error">{error}</div>}

        <div className="sftp-diff-table-wrap">
          {loading ? (
            <div className="ops-empty">Comparing folders…</div>
          ) : items.length === 0 ? (
            <div className="ops-empty">Directories are completely in sync!</div>
          ) : (
            <table className="term-table ops-table">
              <thead>
                <tr>
                  <th style={{ width: 28 }} />
                  <th>Name</th>
                  <th>Status</th>
                  <th>{leftPane.label}</th>
                  <th>{rightPane.label}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.name}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selected.has(item.name)}
                        onChange={() => toggleItem(item.name)}
                      />
                    </td>
                    <td>
                      <strong>{item.name}{item.isDirectory ? '/' : ''}</strong>
                    </td>
                    <td>
                      <span className={`diff-pill ${item.status}`}>
                        {STATUS_LABEL[item.status] || item.status}
                      </span>
                    </td>
                    <td className="muted-cell">
                      {item.left ? (item.isDirectory ? 'Folder' : formatBytes(item.left.size)) : '—'}
                    </td>
                    <td className="muted-cell">
                      {item.right ? (item.isDirectory ? 'Folder' : formatBytes(item.right.size)) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="btn"
            disabled={rightSelectedCount === 0}
            onClick={() => syncDirection('right-to-left')}
          >
            <LuArrowLeft size={13} /> Sync to {leftPane.label} ({rightSelectedCount})
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={leftSelectedCount === 0}
            onClick={() => syncDirection('left-to-right')}
          >
            Sync to {rightPane.label} ({leftSelectedCount}) <LuArrowRight size={13} />
          </button>
        </div>
      </div>
    </Modal>
  );
}
