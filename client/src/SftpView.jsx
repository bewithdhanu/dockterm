import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import {
  LuArrowLeft,
  LuArrowLeftRight,
  LuArrowRight,
  LuArrowUp,
  LuBox,
  LuCheck,
  LuCopy,
  LuExternalLink,
  LuEye,
  LuEyeOff,
  LuFile,
  LuFileCode,
  LuFilePlus,
  LuFolder,
  LuFolderPlus,
  LuHardDrive,
  LuHouse,
  LuLink2,
  LuPencil,
  LuPlug,
  LuRefreshCw,
  LuSearch,
  LuServer,
  LuShield,
  LuTerminal,
  LuTrash2,
  LuUnplug,
  LuX,
} from 'react-icons/lu';
import { Modal } from './SshModals.jsx';
import { SftpDiffModal } from './SftpDiffModal.jsx';
import { SortDropdown } from './SortDropdown.jsx';
import { TabContextMenu } from './TabContextMenu.jsx';
import {
  APP_THEME_EVENT,
  getResolvedAppAppearance,
} from './appTheme.js';
import {
  TailscaleIcon,
  ensureTailscaleConnected,
  useTailscaleStatus,
} from './TailscaleIcon.jsx';
import {
  openInExternalEditor,
  useInstalledEditors,
} from './externalEditors.js';
import { getHostTags } from './hostTags.js';
import { TagPill } from './HostTagsUI.jsx';

export const SFTP_TRANSFER_EVENT = 'dockterm:sftp-transfer';
export const SFTP_LOCAL_EDITS_EVENT = 'dockterm:sftp-local-edits';

async function sftpApi(op, body = null, method = 'POST') {
  const res = await fetch(`/api/sftp/${op}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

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

function formatDate(ms) {
  if (!ms || !Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parentDir(dirPath, sep = '/') {
  const clean = String(dirPath || '').replace(/[/\\]+$/, '');
  if (!clean || clean === '/') return '/';
  if (/^[A-Za-z]:$/.test(clean)) return `${clean}\\`;
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  if (idx <= 0) return sep === '\\' ? `${clean.slice(0, 2)}\\` : '/';
  return clean.slice(0, idx);
}

function splitBreadcrumbs(dirPath, sep = '/') {
  const raw = String(dirPath || '');
  if (!raw) return [];
  if (sep === '\\' || /^[A-Za-z]:/.test(raw)) {
    const parts = raw.split(/[\\/]+/).filter(Boolean);
    const out = [];
    let acc = '';
    parts.forEach((part, idx) => {
      acc = idx === 0 ? `${part}\\` : `${acc.replace(/\\+$/, '')}\\${part}`;
      out.push({ label: part, path: acc });
    });
    return out;
  }
  const parts = raw.split('/').filter(Boolean);
  const out = [{ label: '/', path: '/' }];
  let acc = '';
  for (const part of parts) {
    acc += `/${part}`;
    out.push({ label: part, path: acc });
  }
  return out;
}

function guessMonacoLanguage(fileName) {
  const lower = String(fileName || '').toLowerCase();
  if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) return 'dockerfile';
  if (lower === 'makefile') return 'shell';
  const ext = lower.includes('.') ? lower.split('.').pop() : '';
  const map = {
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    jsx: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    json: 'json',
    py: 'python',
    sh: 'shell',
    bash: 'shell',
    zsh: 'shell',
    yml: 'yaml',
    yaml: 'yaml',
    md: 'markdown',
    html: 'html',
    htm: 'html',
    css: 'css',
    scss: 'scss',
    sql: 'sql',
    go: 'go',
    rs: 'rust',
    java: 'java',
    c: 'c',
    h: 'c',
    cpp: 'cpp',
    xml: 'xml',
    ini: 'ini',
    conf: 'ini',
    cfg: 'ini',
    toml: 'ini',
    env: 'ini',
    php: 'php',
    rb: 'ruby',
  };
  return map[ext] || 'plaintext';
}

function parseOctalBits(octal) {
  const s = String(octal || '644').replace(/\D/g, '').slice(-3).padStart(3, '0');
  const u = parseInt(s[0], 8) || 0;
  const g = parseInt(s[1], 8) || 0;
  const o = parseInt(s[2], 8) || 0;
  return {
    ur: Boolean(u & 4),
    uw: Boolean(u & 2),
    ux: Boolean(u & 1),
    gr: Boolean(g & 4),
    gw: Boolean(g & 2),
    gx: Boolean(g & 1),
    or: Boolean(o & 4),
    ow: Boolean(o & 2),
    ox: Boolean(o & 1),
  };
}

function bitsToOctal(b) {
  const u = (b.ur ? 4 : 0) + (b.uw ? 2 : 0) + (b.ux ? 1 : 0);
  const g = (b.gr ? 4 : 0) + (b.gw ? 2 : 0) + (b.gx ? 1 : 0);
  const o = (b.or ? 4 : 0) + (b.ow ? 2 : 0) + (b.ox ? 1 : 0);
  return `${u}${g}${o}`;
}

function ChmodModal({ items, initialMode, onClose, onApply }) {
  const [octal, setOctal] = useState(
    String(initialMode || '644').replace(/\D/g, '').slice(-3) || '644'
  );
  const bits = parseOctalBits(octal);

  const toggleBit = (key) => {
    const next = { ...bits, [key]: !bits[key] };
    setOctal(bitsToOctal(next));
  };

  return (
    <Modal
      title={`Permissions (${items.length === 1 ? items[0].name : `${items.length} items`})`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!/^[0-7]{3,4}$/.test(octal.trim())}
            onClick={() => onApply(octal.trim())}
          >
            Apply
          </button>
        </>
      }
    >
      <div className="sftp-chmod-body">
        <div className="sftp-chmod-grid">
          <div className="sftp-chmod-head" />
          <div className="sftp-chmod-head">Read</div>
          <div className="sftp-chmod-head">Write</div>
          <div className="sftp-chmod-head">Execute</div>

          <div className="sftp-chmod-row-label">Owner</div>
          <label className="sftp-chmod-cell">
            <input type="checkbox" checked={bits.ur} onChange={() => toggleBit('ur')} />
          </label>
          <label className="sftp-chmod-cell">
            <input type="checkbox" checked={bits.uw} onChange={() => toggleBit('uw')} />
          </label>
          <label className="sftp-chmod-cell">
            <input type="checkbox" checked={bits.ux} onChange={() => toggleBit('ux')} />
          </label>

          <div className="sftp-chmod-row-label">Group</div>
          <label className="sftp-chmod-cell">
            <input type="checkbox" checked={bits.gr} onChange={() => toggleBit('gr')} />
          </label>
          <label className="sftp-chmod-cell">
            <input type="checkbox" checked={bits.gw} onChange={() => toggleBit('gw')} />
          </label>
          <label className="sftp-chmod-cell">
            <input type="checkbox" checked={bits.gx} onChange={() => toggleBit('gx')} />
          </label>

          <div className="sftp-chmod-row-label">Public</div>
          <label className="sftp-chmod-cell">
            <input type="checkbox" checked={bits.or} onChange={() => toggleBit('or')} />
          </label>
          <label className="sftp-chmod-cell">
            <input type="checkbox" checked={bits.ow} onChange={() => toggleBit('ow')} />
          </label>
          <label className="sftp-chmod-cell">
            <input type="checkbox" checked={bits.ox} onChange={() => toggleBit('ox')} />
          </label>
        </div>

        <label className="sftp-chmod-octal">
          <span>Octal mode</span>
          <input
            type="text"
            value={octal}
            maxLength={4}
            onChange={(e) => setOctal(e.target.value.replace(/[^0-7]/g, ''))}
          />
        </label>
      </div>
    </Modal>
  );
}

function RemoteEditorModal({ editorState, onClose, onSaved }) {
  const [content, setContent] = useState(editorState.content);
  const [original, setOriginal] = useState(editorState.content);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [savedNote, setSavedNote] = useState('');
  const [monacoTheme, setMonacoTheme] = useState(() =>
    getResolvedAppAppearance() === 'light' ? 'vs' : 'vs-dark'
  );

  const dirty = content !== original;

  useEffect(() => {
    const sync = () =>
      setMonacoTheme(getResolvedAppAppearance() === 'light' ? 'vs' : 'vs-dark');
    window.addEventListener(APP_THEME_EVENT, sync);
    return () => window.removeEventListener(APP_THEME_EVENT, sync);
  }, []);

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSavedNote('');
    try {
      await sftpApi('write-text', {
        sessionId: editorState.sessionId || null,
        path: editorState.path,
        content,
      });
      setOriginal(content);
      setSavedNote('Saved');
      onSaved?.();
      setTimeout(() => setSavedNote(''), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [saving, editorState.sessionId, editorState.path, content, onSaved]);

  const tryClose = () => {
    if (dirty && !confirm('Discard unsaved changes?')) return;
    onClose();
  };

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        tryClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save, dirty]);

  return (
    <Modal
      wide
      title={`${editorState.hostLabel} — ${editorState.name}${dirty ? ' •' : ''}`}
      onClose={tryClose}
      footer={
        <div className="sftp-editor-footer">
          <span className="sftp-editor-path allow-text-select">
            {editorState.path}
          </span>
          <div className="sftp-editor-actions">
            {error && <span className="sftp-editor-err">{error}</span>}
            {savedNote && <span className="sftp-editor-ok">{savedNote}</span>}
            <button type="button" className="btn ghost" onClick={tryClose}>
              Close
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={saving || !dirty}
              onClick={() => void save()}
            >
              {saving ? 'Saving…' : 'Save (⌘S)'}
            </button>
          </div>
        </div>
      }
    >
      <div className="sftp-monaco-wrap">
        <Editor
          height="58vh"
          theme={monacoTheme}
          language={guessMonacoLanguage(editorState.name)}
          value={content}
          onChange={(v) => setContent(v ?? '')}
          options={{
            minimap: { enabled: false },
            fontSize: 13,
            wordWrap: 'off',
            scrollBeyondLastLine: false,
            automaticLayout: true,
          }}
        />
      </div>
    </Modal>
  );
}

/**
 * Single SFTP file browser pane (can be Local or a connected SSH host).
 */
function SftpPane({
  side, // 'left' | 'right'
  hostsApi,
  defaultLocal = false,
  initialConnect = null, // { alias, displayAlias, cwd, useTailscale, nonce }
  otherPane, // { mode, sessionId, path, label }
  onPaneChange,
  onStartTransfer,
  onEditFile,
  onOpenLocalEditor,
  onOpenSshHere,
  refreshSignal = 0,
}) {
  const tsStatus = useTailscaleStatus();
  const tsReady = Boolean(tsStatus?.routingActive);

  const [mode, setMode] = useState(defaultLocal ? 'local' : 'disconnected'); // local | remote | disconnected
  const [session, setSession] = useState(null); // { sessionId, alias, hostName, username, useTailscale, homeDir }
  const [connecting, setConnecting] = useState(false);
  const [hostQuery, setHostQuery] = useState('');
  const [hostTagFilter, setHostTagFilter] = useState('');
  const [pickerSource, setPickerSource] = useState('ssh'); // 'ssh' | 'docker'
  const [dockerContainers, setDockerContainers] = useState([]);
  const [dockerLoading, setDockerLoading] = useState(false);
  const [dockerNote, setDockerNote] = useState(null);
  const [currentPath, setCurrentPath] = useState(defaultLocal ? '~' : '/');
  const [sep, setSep] = useState('/');
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState('');
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [sortBy, setSortBy] = useState('name'); // name | size | modified | mode
  const [sortDir, setSortDir] = useState('asc');
  const [selectedPaths, setSelectedPaths] = useState(() => new Set());
  const [lastClickedIdx, setLastClickedIdx] = useState(null);
  const [ctxMenu, setCtxMenu] = useState(null);
  const editors = useInstalledEditors();
  const [dragOver, setDragOver] = useState(false);
  const [dragFolderPath, setDragFolderPath] = useState(null);

  // Prompt dialogs
  const [nameDialog, setNameDialog] = useState(null); // { kind: 'mkdir' | 'file' | 'rename', target?, value }
  const [chmodDialog, setChmodDialog] = useState(null); // { items, mode }
  const [hostKeyDialog, setHostKeyDialog] = useState(null); // { pendingArgs, hostKey }
  const [authDialog, setAuthDialog] = useState(null); // { pendingArgs, authKind, message, secret, savePassword }

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const pathRef = useRef(currentPath);
  pathRef.current = currentPath;
  const handledNonceRef = useRef(null);

  const paneLabel =
    mode === 'local'
      ? 'Local'
      : mode === 'remote' && session
        ? session.alias
        : 'Disconnected';

  // Inform parent of pane state so the opposite pane knows transfer destination
  // and the owning SFTP tab can sync its title & Tailscale badge.
  useEffect(() => {
    onPaneChange?.(side, {
      mode,
      sessionId: mode === 'remote' ? session?.sessionId || null : null,
      alias: mode === 'remote' ? session?.sshAlias || session?.alias || null : null,
      displayAlias: mode === 'remote' ? session?.alias || null : null,
      useTailscale: mode === 'remote' ? Boolean(session?.useTailscale) : false,
      path: currentPath,
      label: paneLabel,
    });
  }, [side, mode, session, currentPath, paneLabel, onPaneChange]);

  const loadDir = useCallback(
    async (targetPath, explicitSessionId = undefined) => {
      const sid =
        explicitSessionId !== undefined
          ? explicitSessionId
          : mode === 'remote'
            ? sessionRef.current?.sessionId || null
            : null;
      if (mode === 'disconnected' && explicitSessionId === undefined) return;
      setLoading(true);
      setError(null);
      try {
        const data = await sftpApi('list', {
          sessionId: sid,
          path: targetPath || (sid ? '~' : '~'),
        });
        setCurrentPath(data.path);
        setSep(data.sep || '/');
        setEntries(Array.isArray(data.entries) ? data.entries : []);
        setSelectedPaths(new Set());
        setLastClickedIdx(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [mode]
  );

  // Initial local load for defaultLocal pane.
  useEffect(() => {
    if (defaultLocal && mode === 'local') {
      void loadDir('~', null);
    }
  }, [defaultLocal]);

  // Refresh when parent signals transfer completion on this pane.
  useEffect(() => {
    if (!refreshSignal || mode === 'disconnected') return;
    void loadDir(pathRef.current);
  }, [refreshSignal, mode, loadDir]);

  const disconnectRemote = useCallback(async (switchToLocal = false) => {
    const sid = sessionRef.current?.sessionId;
    setSession(null);
    setEntries([]);
    setSelectedPaths(new Set());
    setError(null);
    if (sid) {
      void sftpApi('disconnect', { sessionId: sid }).catch(() => {});
    }
    if (switchToLocal) {
      setMode('local');
      void loadDir('~', null);
    } else {
      setMode('disconnected');
    }
  }, [loadDir]);

  useEffect(() => {
    if (mode !== 'disconnected' || pickerSource !== 'docker') return;
    let active = true;
    setDockerLoading(true);
    setDockerNote(null);
    fetch('/api/containers')
      .then((r) => r.json())
      .then((data) => {
        if (!active) return;
        setDockerContainers(data?.docker?.containers || []);
        setDockerNote(data?.docker?.available ? null : data?.docker?.note || 'Docker not running');
      })
      .catch((err) => {
        if (!active) return;
        setDockerNote(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setDockerLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode, pickerSource]);

  const connectRemote = useCallback(
    async (args) => {
      const {
        alias,
        dockerTarget = null,
        dockerName = null,
        hostAlias = '',
        useTailscale = false,
        initialCwd = null,
        password = null,
        passphrase = null,
        savePassword = false,
        trustHostKey = null,
      } = args;

      if (useTailscale) {
        const ready = await ensureTailscaleConnected();
        if (!ready) return;
      }

      // Close previous remote session on this pane before opening a new one.
      const prevSid = sessionRef.current?.sessionId;
      if (prevSid) {
        void sftpApi('disconnect', { sessionId: prevSid }).catch(() => {});
      }

      setConnecting(true);
      setError(null);
      try {
        const data = await sftpApi('connect', {
          alias,
          dockerTarget,
          dockerName,
          hostAlias,
          useTailscale,
          password,
          passphrase,
          savePassword,
          trustHostKey,
        });
        if (data.needsHostKeyTrust) {
          setHostKeyDialog({
            pendingArgs: args,
            hostKey: data.hostKey,
          });
          return;
        }
        if (data.needsAuth) {
          setAuthDialog({
            pendingArgs: args,
            authKind: data.authKind || 'password',
            message: data.message || 'Authentication required',
            secret: '',
            savePassword: true,
          });
          return;
        }
        setSession(data);
        setMode('remote');
        const start = initialCwd || data.homeDir || '~';
        await loadDir(start, data.sessionId);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setConnecting(false);
      }
    },
    [loadDir]
  );

  // Handle external launch request (e.g. "Open SFTP" from a host card, terminal, or Containers view).
  useEffect(() => {
    if ((!initialConnect?.alias && !initialConnect?.dockerTarget) || !initialConnect?.nonce) {
      return;
    }
    if (handledNonceRef.current === initialConnect.nonce) return;
    handledNonceRef.current = initialConnect.nonce;
    void connectRemote({
      alias: initialConnect.alias || null,
      dockerTarget: initialConnect.dockerTarget || null,
      dockerName: initialConnect.dockerName || null,
      hostAlias: initialConnect.hostAlias || '',
      useTailscale: Boolean(initialConnect.useTailscale),
      initialCwd: initialConnect.cwd || null,
    });
  }, [initialConnect, connectRemote]);

  // Clean up remote session when component unmounts.
  useEffect(() => {
    return () => {
      const sid = sessionRef.current?.sessionId;
      if (sid) {
        void sftpApi('disconnect', { sessionId: sid }).catch(() => {});
      }
    };
  }, []);

  const visibleEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let list = entries.filter((e) => {
      if (!showHidden && e.name.startsWith('.')) return false;
      if (q && !e.name.toLowerCase().includes(q)) return false;
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      if (sortBy === 'size') return dir * ((a.size || 0) - (b.size || 0));
      if (sortBy === 'modified') {
        return dir * ((a.modified || 0) - (b.modified || 0));
      }
      if (sortBy === 'mode') {
        return dir * String(a.mode || '').localeCompare(String(b.mode || ''));
      }
      return (
        dir *
        a.name.localeCompare(b.name, undefined, {
          sensitivity: 'base',
          numeric: true,
        })
      );
    });
    return list;
  }, [entries, showHidden, filter, sortBy, sortDir]);

  const filteredHosts = useMemo(() => {
    if (hostsApi?.filterSort) {
      return hostsApi.filterSort(hostQuery, {
        tagFilters: hostTagFilter ? [hostTagFilter] : [],
      });
    }
    const raw = hostsApi?.hosts || [];
    const q = hostQuery.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((h) => {
      const hay = `${h.alias} ${h.hostName || ''} ${h.user || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [hostsApi, hostQuery, hostTagFilter]);

  const selectedItems = useMemo(
    () => visibleEntries.filter((e) => selectedPaths.has(e.path)),
    [visibleEntries, selectedPaths]
  );

  const canTransferToOther =
    mode !== 'disconnected' &&
    otherPane &&
    otherPane.mode !== 'disconnected' &&
    !(mode === 'local' && otherPane.mode === 'local');

  const transferVerb =
    mode === 'local' && otherPane?.mode === 'remote'
      ? 'Upload'
      : mode === 'remote' && otherPane?.mode === 'local'
        ? 'Download'
        : 'Copy';

  const triggerTransfer = (items, customDestDir = null) => {
    if (!canTransferToOther || !items.length) return;
    onStartTransfer?.({
      sourceSide: side,
      sourceSessionId: mode === 'remote' ? session?.sessionId || null : null,
      destSessionId:
        otherPane.mode === 'remote' ? otherPane.sessionId || null : null,
      sourcePaths: items.map((i) => i.path),
      destDir: customDestDir || otherPane.path,
    });
  };

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const onRowClick = (e, entry, idx) => {
    if (e.shiftKey && lastClickedIdx != null) {
      const start = Math.min(lastClickedIdx, idx);
      const end = Math.max(lastClickedIdx, idx);
      const next = new Set(selectedPaths);
      for (let i = start; i <= end; i += 1) {
        if (visibleEntries[i]) next.add(visibleEntries[i].path);
      }
      setSelectedPaths(next);
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      const next = new Set(selectedPaths);
      if (next.has(entry.path)) next.delete(entry.path);
      else next.add(entry.path);
      setSelectedPaths(next);
      setLastClickedIdx(idx);
      return;
    }
    setSelectedPaths(new Set([entry.path]));
    setLastClickedIdx(idx);
  };

  const openEntry = async (entry) => {
    if (entry.isDirectory) {
      void loadDir(entry.path);
      return;
    }
    try {
      const data = await sftpApi('read-text', {
        sessionId: mode === 'remote' ? session?.sessionId || null : null,
        path: entry.path,
      });
      onEditFile?.({
        sessionId: mode === 'remote' ? session?.sessionId || null : null,
        hostLabel: paneLabel,
        path: data.path,
        name: data.name,
        content: data.content,
        onSaved: () => void loadDir(pathRef.current),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (items) => {
    if (!items.length) return;
    const label =
      items.length === 1 ? `“${items[0].name}”` : `${items.length} items`;
    if (!confirm(`Delete ${label} from ${paneLabel}?`)) return;
    setError(null);
    try {
      await sftpApi('delete', {
        sessionId: mode === 'remote' ? session?.sessionId || null : null,
        paths: items.map((i) => i.path),
      });
      await loadDir(pathRef.current);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const submitNameDialog = async (e) => {
    e.preventDefault();
    if (!nameDialog) return;
    const value = nameDialog.value.trim();
    if (!value) return;
    const sid = mode === 'remote' ? session?.sessionId || null : null;
    setError(null);
    try {
      if (nameDialog.kind === 'mkdir') {
        await sftpApi('mkdir', { sessionId: sid, path: currentPath, name: value });
      } else if (nameDialog.kind === 'file') {
        await sftpApi('create-file', {
          sessionId: sid,
          path: currentPath,
          name: value,
        });
      } else if (nameDialog.kind === 'rename' && nameDialog.target) {
        await sftpApi('rename', {
          sessionId: sid,
          path: nameDialog.target.path,
          newName: value,
        });
      }
      setNameDialog(null);
      await loadDir(pathRef.current);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setNameDialog(null);
    }
  };

  const applyChmod = async (octal) => {
    if (!chmodDialog?.items?.length) return;
    const sid = mode === 'remote' ? session?.sessionId || null : null;
    setError(null);
    try {
      await sftpApi('chmod', {
        sessionId: sid,
        paths: chmodDialog.items.map((i) => i.path),
        mode: octal,
      });
      setChmodDialog(null);
      await loadDir(pathRef.current);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setChmodDialog(null);
    }
  };

  // Drag-and-drop between panes OR from OS Finder/Explorer
  const onRowDragStart = (e, entry) => {
    const items = selectedPaths.has(entry.path) ? selectedItems : [entry];
    const payload = {
      sourceSide: side,
      sourceSessionId: mode === 'remote' ? session?.sessionId || null : null,
      paths: items.map((i) => i.path),
    };
    e.dataTransfer.setData('application/x-dockterm-sftp', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'copy';
  };

  const acceptDrop = (e) => {
    if (mode === 'disconnected') return false;
    const types = e.dataTransfer?.types || [];
    return (
      types.includes('application/x-dockterm-sftp') || types.includes('Files')
    );
  };

  const handleDrop = (e, targetFolderPath = null) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    setDragFolderPath(null);
    if (mode === 'disconnected') return;

    const destDir = targetFolderPath || currentPath;
    const destSid = mode === 'remote' ? session?.sessionId || null : null;

    const raw = e.dataTransfer.getData('application/x-dockterm-sftp');
    if (raw) {
      try {
        const payload = JSON.parse(raw);
        if (payload.sourceSide === side) return; // ignore same-pane drop
        if (!payload.paths?.length) return;
        if (!payload.sourceSessionId && !destSid) return;
        onStartTransfer?.({
          sourceSide: payload.sourceSide,
          sourceSessionId: payload.sourceSessionId || null,
          destSessionId: destSid,
          sourcePaths: payload.paths,
          destDir,
        });
      } catch {
        /* ignore */
      }
      return;
    }

    // Drop from OS Finder / Explorer (Electron webUtils.getPathForFile)
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length && destSid) {
      const api = typeof window !== 'undefined' ? window.dockterm : null;
      const paths = files
        .map((f) => api?.pathForFile?.(f) || f.path || null)
        .filter(Boolean);
      if (paths.length) {
        onStartTransfer?.({
          sourceSide: 'os',
          sourceSessionId: null,
          destSessionId: destSid,
          sourcePaths: paths,
          destDir,
        });
      }
    }
  };

  const openContextMenu = (e, entry) => {
    e.preventDefault();
    e.stopPropagation();
    let items = selectedItems;
    if (entry && !selectedPaths.has(entry.path)) {
      setSelectedPaths(new Set([entry.path]));
      items = [entry];
    }
    setCtxMenu({ x: e.clientX, y: e.clientY, entry, items });
  };

  const onCtxAction = (actionId) => {
    const info = ctxMenu;
    setCtxMenu(null);
    if (!info) return;
    const { entry, items } = info;
    if (actionId === 'transfer') triggerTransfer(items);
    if (actionId === 'open' && entry) void openEntry(entry);
    if (actionId === 'edit-local' && entry && mode === 'remote' && session?.sessionId) {
      void onOpenLocalEditor?.({
        sessionId: session.sessionId,
        alias: session.alias,
        remotePath: entry.path,
      });
    }
    if (actionId === 'ssh-here' && mode === 'remote' && session?.alias) {
      const targetCwd = entry?.isDirectory ? entry.path : pathRef.current;
      onOpenSshHere?.(session.alias, {
        remoteCwd: targetCwd,
        useTailscale: Boolean(session.useTailscale),
        isDocker: Boolean(session.isDocker),
        dockerTarget: session.dockerTarget || null,
        dockerName: session.dockerName || null,
        hostAlias: session.hostAlias || '',
      });
    }
    if (actionId === 'open-cursor' || actionId === 'open-vscode') {
      const editor = actionId === 'open-cursor' ? 'cursor' : 'vscode';
      const targetDir = entry?.isDirectory ? entry.path : pathRef.current;
      void openInExternalEditor(
        mode === 'remote' && session?.alias
          ? { editor, alias: session.alias, remotePath: targetDir }
          : { editor, localPath: targetDir }
      ).catch((err) => setError(err instanceof Error ? err.message : String(err)));
    }
    if (actionId === 'rename' && entry) {
      setNameDialog({ kind: 'rename', target: entry, value: entry.name });
    }
    if (actionId === 'chmod' && items.length) {
      setChmodDialog({ items, mode: items[0].mode || '644' });
    }
    if (actionId === 'copy-path' && entry) {
      const api = typeof window !== 'undefined' ? window.dockterm : null;
      if (api?.clipboardWrite) void api.clipboardWrite(entry.path);
      else void navigator.clipboard?.writeText?.(entry.path);
    }
    if (actionId === 'delete' && items.length) void handleDelete(items);
    if (actionId === 'mkdir') setNameDialog({ kind: 'mkdir', value: '' });
    if (actionId === 'file') setNameDialog({ kind: 'file', value: '' });
    if (actionId === 'refresh') void loadDir(pathRef.current);
  };

  const crumbs = useMemo(
    () => splitBreadcrumbs(currentPath, sep),
    [currentPath, sep]
  );

  return (
    <section
      className={`sftp-pane ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        if (!acceptDrop(e)) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setDragOver(false);
          setDragFolderPath(null);
        }
      }}
      onDrop={(e) => handleDrop(e, null)}
    >
      {/* Pane top bar */}
      <div className="sftp-pane-header">
        <div className="sftp-pane-identity">
          {mode === 'local' ? (
            <>
              <LuHardDrive size={14} className="sftp-pane-icon" />
              <span className="sftp-pane-title">Local</span>
            </>
          ) : mode === 'remote' && session ? (
            <>
              {session.isDocker ? (
                <LuBox size={14} className="sftp-pane-icon remote" />
              ) : (
                <LuServer size={14} className="sftp-pane-icon remote" />
              )}
              <span className="sftp-pane-title" title={session.hostName}>
                {session.alias}
              </span>
              {session.isDocker && (
                <span className="ops-docker-pill" title="Docker container filesystem">
                  Docker
                </span>
              )}
              {session.useTailscale && (
                <span className="sftp-ts-pill" title="Connected via Tailscale">
                  <TailscaleIcon size={11} />
                  Tailscale
                </span>
              )}
            </>
          ) : (
            <>
              <LuPlug size={14} className="sftp-pane-icon" />
              <span className="sftp-pane-title">Select Host</span>
            </>
          )}
        </div>

        <div className="sftp-pane-header-actions">
          {mode === 'local' && (
            <button
              type="button"
              className="sftp-chip-btn"
              title="Connect to a remote SSH host in this pane"
              onClick={() => setMode('disconnected')}
            >
              <LuServer size={12} />
              Remote…
            </button>
          )}
          {mode === 'remote' && (
            <>
              {onOpenSshHere && session?.alias && (
                <button
                  type="button"
                  className="sftp-chip-btn"
                  title={
                    session.isDocker
                      ? `Open container shell at ${currentPath}`
                      : `Open SSH terminal at ${currentPath}`
                  }
                  onClick={() =>
                    onOpenSshHere(session.alias, {
                      remoteCwd: currentPath,
                      useTailscale: Boolean(session.useTailscale),
                      isDocker: Boolean(session.isDocker),
                      dockerTarget: session.dockerTarget || null,
                      dockerName: session.dockerName || null,
                      hostAlias: session.hostAlias || '',
                    })
                  }
                >
                  <LuTerminal size={12} />
                  {session.isDocker ? 'Shell Here' : 'SSH Here'}
                </button>
              )}
              <button
                type="button"
                className="sftp-chip-btn"
                title="Switch this pane to Local filesystem"
                onClick={() => void disconnectRemote(true)}
              >
                <LuHardDrive size={12} />
                Local
              </button>
              <button
                type="button"
                className="sftp-chip-btn danger"
                title="Disconnect SFTP session"
                onClick={() => void disconnectRemote(false)}
              >
                <LuUnplug size={12} />
                Disconnect
              </button>
            </>
          )}
          {mode === 'disconnected' && (
            <button
              type="button"
              className="sftp-chip-btn"
              title="Browse local filesystem in this pane"
              onClick={() => {
                setMode('local');
                void loadDir('~', null);
              }}
            >
              <LuHardDrive size={12} />
              Use Local
            </button>
          )}
        </div>
      </div>

      {/* Disconnected host selector */}
      {mode === 'disconnected' ? (
        <div className="sftp-picker">
          <div className="sftp-picker-head">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div className="sftp-picker-title">
                {pickerSource === 'docker' ? 'Browse Docker Container' : 'Connect SFTP Host'}
              </div>
              <div className="ops-seg text-seg" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={pickerSource === 'ssh'}
                  className={pickerSource === 'ssh' ? 'active' : ''}
                  onClick={() => setPickerSource('ssh')}
                >
                  SSH
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={pickerSource === 'docker'}
                  className={pickerSource === 'docker' ? 'active' : ''}
                  onClick={() => setPickerSource('docker')}
                >
                  Docker
                </button>
              </div>
            </div>
            <div className="sftp-picker-sub">
              {pickerSource === 'docker'
                ? 'Browse, upload, download, and edit files inside any running local Docker container.'
                : 'Click a host to connect directly, or click the Tailscale icon to route through your Tailscale exit node.'}
            </div>
            <div className="sftp-picker-controls">
              <div className="sftp-picker-search">
                <LuSearch size={13} aria-hidden="true" />
                <input
                  type="search"
                  placeholder={pickerSource === 'docker' ? 'Filter Docker containers…' : 'Filter SSH hosts or groups…'}
                  value={hostQuery}
                  onChange={(e) => setHostQuery(e.target.value)}
                />
              </div>
              {pickerSource === 'ssh' && hostsApi?.onSortChange && (
                <SortDropdown
                  className="sftp-picker-sort"
                  value={hostsApi.sort}
                  onChange={hostsApi.onSortChange}
                  label="Sort hosts"
                />
              )}
            </div>
            {pickerSource === 'ssh' && (hostsApi?.allTags?.length || 0) > 0 && (
              <div className="sftp-picker-tags">
                <button
                  type="button"
                  className={`dt-tag-pill size-xs clickable ${!hostTagFilter ? 'active-neutral' : 'neutral'}`}
                  onClick={() => setHostTagFilter('')}
                >
                  All
                </button>
                {hostsApi.allTags.map((t) => {
                  const active = hostTagFilter.toLowerCase() === t.tag.toLowerCase();
                  return (
                    <TagPill
                      key={t.tag}
                      tag={t.tag}
                      count={t.count}
                      size="xs"
                      active={active}
                      onClick={() => setHostTagFilter(active ? '' : t.tag)}
                    />
                  );
                })}
              </div>
            )}
          </div>

          {error && <div className="sftp-error-banner">{error}</div>}
          {connecting && (
            <div className="sftp-connecting-banner">
              <LuRefreshCw size={13} className="ts-spin" />
              {pickerSource === 'docker' ? 'Mounting container filesystem…' : 'Connecting SFTP session…'}
            </div>
          )}

          {pickerSource === 'docker' ? (
            <div className="sftp-picker-list">
              {dockerLoading ? (
                <div className="sftp-picker-empty">Scanning local Docker containers…</div>
              ) : dockerNote ? (
                <div className="sftp-picker-empty">{dockerNote}</div>
              ) : dockerContainers.length === 0 ? (
                <div className="sftp-empty">No running local Docker containers found.</div>
              ) : (
                dockerContainers
                  .filter((c) => {
                    const q = hostQuery.trim().toLowerCase();
                    if (!q) return true;
                    return `${c.name} ${c.image} ${c.id}`.toLowerCase().includes(q);
                  })
                  .map((c) => (
                    <div
                      key={c.id || c.name}
                      role="button"
                      tabIndex={0}
                      className="sftp-host-row"
                      onClick={() => {
                        if (connecting) return;
                        void connectRemote({
                          dockerTarget: c.id || c.name,
                          dockerName: c.name,
                        });
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && !connecting) {
                          e.preventDefault();
                          void connectRemote({
                            dockerTarget: c.id || c.name,
                            dockerName: c.name,
                          });
                        }
                      }}
                    >
                      <LuBox size={14} className="sftp-host-row-icon" />
                      <div className="sftp-host-row-text">
                        <div className="sftp-host-row-name">{c.name}</div>
                        <div className="sftp-host-row-meta">
                          {c.image} · {c.status}
                        </div>
                      </div>
                    </div>
                  ))
              )}
            </div>
          ) : (
          <div className="sftp-picker-list">
            {filteredHosts.map((host) => (
              <div
                key={host.alias}
                role="button"
                tabIndex={0}
                className="sftp-host-row"
                onClick={() => {
                  if (connecting) return;
                  hostsApi?.markRecent?.(host.alias);
                  void connectRemote({
                    alias: host.sshAlias || host.alias,
                    useTailscale: false,
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!connecting) {
                      hostsApi?.markRecent?.(host.alias);
                      void connectRemote({
                        alias: host.sshAlias || host.alias,
                        useTailscale: false,
                      });
                    }
                  }
                }}
              >
                <LuServer size={14} className="sftp-host-row-icon" />
                <div className="sftp-host-row-text">
                  <div className="sftp-host-row-name" style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                    <span>{host.alias}</span>
                    {getHostTags(host, hostsApi?.hostMeta)
                      .slice(0, 2)
                      .map((t) => (
                        <TagPill key={t} tag={t} size="xs" />
                      ))}
                  </div>
                  <div className="sftp-host-row-meta">
                    {[
                      host.user ? `${host.user}@${host.hostName}` : host.hostName,
                      host.port && host.port !== '22' ? `:${host.port}` : '',
                    ].join('')}
                  </div>
                </div>
                <div className="sftp-host-row-actions">
                  <button
                    type="button"
                    className={`host-card-ts ${tsReady ? 'ready' : ''}`}
                    title={`Connect ${host.alias} via Tailscale`}
                    aria-label={`Connect ${host.alias} via Tailscale`}
                    disabled={connecting}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      hostsApi?.markRecent?.(host.alias);
                      void connectRemote({
                        alias: host.sshAlias || host.alias,
                        useTailscale: true,
                      });
                    }}
                  >
                    <TailscaleIcon size={13} />
                  </button>
                </div>
              </div>
            ))}
            {filteredHosts.length === 0 && (
              <div className="sftp-empty">
                No matching SSH hosts in ~/.ssh/config.
              </div>
            )}
          </div>
          )}
        </div>
      ) : (
        <>
          {/* Toolbar: nav + breadcrumbs + tools */}
          <div className="sftp-toolbar">
            <div className="sftp-nav-btns">
              <button
                type="button"
                className="sftp-icon-btn"
                title="Parent folder"
                disabled={loading}
                onClick={() => void loadDir(parentDir(currentPath, sep))}
              >
                <LuArrowUp size={14} />
              </button>
              <button
                type="button"
                className="sftp-icon-btn"
                title="Home folder"
                disabled={loading}
                onClick={() =>
                  void loadDir(
                    mode === 'remote' ? session?.homeDir || '~' : '~'
                  )
                }
              >
                <LuHouse size={14} />
              </button>
              <button
                type="button"
                className="sftp-icon-btn"
                title="Refresh"
                disabled={loading}
                onClick={() => void loadDir(currentPath)}
              >
                <LuRefreshCw size={13} className={loading ? 'ts-spin' : ''} />
              </button>
            </div>

            {editingPath ? (
              <form
                className="sftp-path-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  setEditingPath(false);
                  if (pathDraft.trim()) void loadDir(pathDraft.trim());
                }}
              >
                <input
                  type="text"
                  className="sftp-path-input"
                  value={pathDraft}
                  autoFocus
                  onChange={(e) => setPathDraft(e.target.value)}
                  onBlur={() => setEditingPath(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setEditingPath(false);
                  }}
                />
              </form>
            ) : (
              <div
                className="sftp-breadcrumbs"
                title="Click empty space to type a path"
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    setPathDraft(currentPath);
                    setEditingPath(true);
                  }
                }}
              >
                {crumbs.map((c, idx) => (
                  <span key={c.path} className="sftp-crumb-wrap">
                    {idx > 0 && crumbs[idx - 1]?.label !== '/' && (
                      <span className="sftp-crumb-sep">/</span>
                    )}
                    <button
                      type="button"
                      className="sftp-crumb-btn"
                      onClick={() => void loadDir(c.path)}
                    >
                      {c.label}
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="sftp-tool-btns">
              <button
                type="button"
                className={`sftp-icon-btn ${showHidden ? 'active' : ''}`}
                title={showHidden ? 'Hide hidden files' : 'Show hidden files'}
                onClick={() => setShowHidden((v) => !v)}
              >
                {showHidden ? <LuEye size={13} /> : <LuEyeOff size={13} />}
              </button>
              <button
                type="button"
                className="sftp-icon-btn"
                title="New folder"
                onClick={() => setNameDialog({ kind: 'mkdir', value: '' })}
              >
                <LuFolderPlus size={14} />
              </button>
              <button
                type="button"
                className="sftp-icon-btn"
                title="New file"
                onClick={() => setNameDialog({ kind: 'file', value: '' })}
              >
                <LuFilePlus size={14} />
              </button>
            </div>
          </div>

          {/* Search + selection action strip */}
          <div className="sftp-subbar">
            <div className="sftp-filter-box">
              <LuSearch size={12} aria-hidden="true" />
              <input
                type="search"
                placeholder="Filter current folder…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>

            {selectedItems.length > 0 && (
              <div className="sftp-selection-actions">
                {canTransferToOther && (
                  <button
                    type="button"
                    className="sftp-action-pill primary"
                    onClick={() => triggerTransfer(selectedItems)}
                    title={`${transferVerb} selected to ${otherPane.label}`}
                  >
                    {side === 'left' ? (
                      <>
                        {transferVerb} ({selectedItems.length})
                        <LuArrowRight size={12} />
                      </>
                    ) : (
                      <>
                        <LuArrowLeft size={12} />
                        {transferVerb} ({selectedItems.length})
                      </>
                    )}
                  </button>
                )}
                {selectedItems.length === 1 && !selectedItems[0].isDirectory && (
                  <button
                    type="button"
                    className="sftp-icon-btn"
                    title="Edit in Monaco"
                    onClick={() => void openEntry(selectedItems[0])}
                  >
                    <LuFileCode size={13} />
                  </button>
                )}
                {mode === 'remote' &&
                  session?.sessionId &&
                  onOpenLocalEditor &&
                  selectedItems.length === 1 &&
                  !selectedItems[0].isDirectory && (
                    <button
                      type="button"
                      className="sftp-icon-btn"
                      title="Edit in Local Editor (VS Code / Cursor / Zed) with auto-upload on save"
                      onClick={() =>
                        void onOpenLocalEditor({
                          sessionId: session.sessionId,
                          alias: session.alias,
                          remotePath: selectedItems[0].path,
                        })
                      }
                    >
                      <LuExternalLink size={13} />
                    </button>
                  )}
                {selectedItems.length === 1 && (
                  <button
                    type="button"
                    className="sftp-icon-btn"
                    title="Rename"
                    onClick={() =>
                      setNameDialog({
                        kind: 'rename',
                        target: selectedItems[0],
                        value: selectedItems[0].name,
                      })
                    }
                  >
                    <LuPencil size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="sftp-icon-btn"
                  title="Permissions (chmod)"
                  onClick={() =>
                    setChmodDialog({
                      items: selectedItems,
                      mode: selectedItems[0]?.mode || '644',
                    })
                  }
                >
                  <LuShield size={13} />
                </button>
                <button
                  type="button"
                  className="sftp-icon-btn danger"
                  title="Delete selected"
                  onClick={() => void handleDelete(selectedItems)}
                >
                  <LuTrash2 size={13} />
                </button>
              </div>
            )}
          </div>

          {error && (
            <div className="sftp-error-banner">
              <span>{error}</span>
              <button
                type="button"
                className="sftp-err-close"
                onClick={() => setError(null)}
              >
                ×
              </button>
            </div>
          )}

          {/* File Table */}
          <div
            className="sftp-table-wrap"
            onContextMenu={(e) => openContextMenu(e, null)}
          >
            <table className="sftp-table">
              <thead>
                <tr>
                  <th className="col-name">
                    <button type="button" onClick={() => toggleSort('name')}>
                      Name {sortBy === 'name' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th className="col-size">
                    <button type="button" onClick={() => toggleSort('size')}>
                      Size {sortBy === 'size' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th className="col-mode">
                    <button type="button" onClick={() => toggleSort('mode')}>
                      Perm {sortBy === 'mode' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th className="col-mod">
                    <button type="button" onClick={() => toggleSort('modified')}>
                      Modified{' '}
                      {sortBy === 'modified' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleEntries.map((entry, idx) => {
                  const selected = selectedPaths.has(entry.path);
                  const isFolderDrop =
                    entry.isDirectory && dragFolderPath === entry.path;
                  return (
                    <tr
                      key={entry.path}
                      className={`sftp-row ${selected ? 'selected' : ''} ${
                        isFolderDrop ? 'folder-drop' : ''
                      }`}
                      draggable
                      onDragStart={(e) => onRowDragStart(e, entry)}
                      onDragOver={(e) => {
                        if (!entry.isDirectory || !acceptDrop(e)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setDragFolderPath(entry.path);
                      }}
                      onDragLeave={() => {
                        if (dragFolderPath === entry.path) {
                          setDragFolderPath(null);
                        }
                      }}
                      onDrop={(e) => {
                        if (!entry.isDirectory) return;
                        handleDrop(e, entry.path);
                      }}
                      onClick={(e) => onRowClick(e, entry, idx)}
                      onDoubleClick={() => void openEntry(entry)}
                      onContextMenu={(e) => openContextMenu(e, entry)}
                    >
                      <td className="col-name" title={entry.name}>
                        <span className="sftp-name-cell">
                          {entry.isDirectory ? (
                            <LuFolder size={14} className="sftp-file-icon dir" />
                          ) : (
                            <LuFile size={14} className="sftp-file-icon" />
                          )}
                          <span className="sftp-file-name">{entry.name}</span>
                          {entry.isSymlink && (
                            <LuLink2
                              size={11}
                              className="sftp-symlink-icon"
                              title="Symbolic link"
                            />
                          )}
                        </span>
                      </td>
                      <td className="col-size">
                        {entry.isDirectory ? '—' : formatBytes(entry.size)}
                      </td>
                      <td className="col-mode">
                        <code>{entry.mode}</code>
                      </td>
                      <td className="col-mod">{formatDate(entry.modified)}</td>
                    </tr>
                  );
                })}
                {!loading && visibleEntries.length === 0 && (
                  <tr>
                    <td colSpan={4} className="sftp-empty-cell">
                      {filter ? 'No matching files' : 'Folder is empty'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="sftp-pane-footer">
            <span>
              {visibleEntries.length} item{visibleEntries.length === 1 ? '' : 's'}
              {selectedItems.length > 0 ? ` · ${selectedItems.length} selected` : ''}
            </span>
            {dragOver && (
              <span className="sftp-drop-hint">
                Drop to transfer into {dragFolderPath || currentPath}
              </span>
            )}
          </div>
        </>
      )}

      {/* Context menu */}
      {ctxMenu && (
        <TabContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={
            ctxMenu.entry
              ? [
                  {
                    id: 'open',
                    label: ctxMenu.entry.isDirectory ? 'Open folder' : 'Edit in Monaco',
                  },
                  ...(mode === 'remote' && !ctxMenu.entry.isDirectory && onOpenLocalEditor
                    ? [
                        {
                          id: 'edit-local',
                          label: 'Edit in Local Editor (Auto-sync)',
                        },
                      ]
                    : []),
                  ...(mode === 'remote' && ctxMenu.entry.isDirectory && onOpenSshHere
                    ? [
                        {
                          id: 'ssh-here',
                          label: session?.isDocker
                            ? 'Open Container Shell Here'
                            : 'Open SSH Terminal Here',
                        },
                      ]
                    : []),
                  ...(!(mode === 'remote' && session?.isDocker) && editors.cursor
                    ? [{ id: 'open-cursor', label: 'Open in Cursor Here' }]
                    : []),
                  ...(!(mode === 'remote' && session?.isDocker) && editors.vscode
                    ? [{ id: 'open-vscode', label: 'Open in VS Code Here' }]
                    : []),
                  ...(canTransferToOther
                    ? [
                        {
                          id: 'transfer',
                          label: `${transferVerb} to ${otherPane.label}`,
                        },
                      ]
                    : []),
                  { separator: true },
                  { id: 'rename', label: 'Rename' },
                  { id: 'chmod', label: 'Permissions…' },
                  { id: 'copy-path', label: 'Copy path' },
                  { separator: true },
                  { id: 'delete', label: 'Delete', danger: true },
                ]
              : [
                  { id: 'mkdir', label: 'New folder' },
                  { id: 'file', label: 'New file' },
                  ...(!(mode === 'remote' && session?.isDocker) && (editors.cursor || editors.vscode)
                    ? [{ separator: true }]
                    : []),
                  ...(!(mode === 'remote' && session?.isDocker) && editors.cursor
                    ? [{ id: 'open-cursor', label: 'Open in Cursor Here' }]
                    : []),
                  ...(!(mode === 'remote' && session?.isDocker) && editors.vscode
                    ? [{ id: 'open-vscode', label: 'Open in VS Code Here' }]
                    : []),
                  { separator: true },
                  { id: 'refresh', label: 'Refresh' },
                ]
          }
          onAction={onCtxAction}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {/* Create / Rename dialog */}
      {nameDialog && (
        <Modal
          title={
            nameDialog.kind === 'mkdir'
              ? 'New folder'
              : nameDialog.kind === 'file'
                ? 'New file'
                : `Rename ${nameDialog.target?.name || ''}`
          }
          onClose={() => setNameDialog(null)}
          footer={
            <>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setNameDialog(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                form={`sftp-name-form-${side}`}
                className="btn primary"
                disabled={!nameDialog.value.trim()}
              >
                {nameDialog.kind === 'rename' ? 'Rename' : 'Create'}
              </button>
            </>
          }
        >
          <form
            id={`sftp-name-form-${side}`}
            className="host-form"
            onSubmit={submitNameDialog}
          >
            <label>
              <span>Name</span>
              <input
                type="text"
                autoFocus
                value={nameDialog.value}
                onChange={(e) =>
                  setNameDialog((d) => (d ? { ...d, value: e.target.value } : null))
                }
                placeholder={
                  nameDialog.kind === 'mkdir' ? 'folder-name' : 'file.txt'
                }
              />
            </label>
          </form>
        </Modal>
      )}

      {/* Permissions dialog */}
      {chmodDialog && (
        <ChmodModal
          items={chmodDialog.items}
          initialMode={chmodDialog.mode}
          onClose={() => setChmodDialog(null)}
          onApply={applyChmod}
        />
      )}

      {/* Unknown host key trust dialog */}
      {hostKeyDialog && (
        <Modal
          title="Trust this host?"
          onClose={() => setHostKeyDialog(null)}
          footer={
            <>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setHostKeyDialog(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  const args = {
                    ...hostKeyDialog.pendingArgs,
                    trustHostKey: hostKeyDialog.hostKey.fingerprint,
                  };
                  setHostKeyDialog(null);
                  void connectRemote(args);
                }}
              >
                Trust &amp; Connect
              </button>
            </>
          }
        >
          <div className="sftp-trust-box">
            <p>
              This host is not in your <code>~/.ssh/known_hosts</code> file yet.
              Confirm the fingerprint before continuing:
            </p>
            <div className="sftp-trust-meta">
              <div>
                <span>Host</span>
                <code>
                  {hostKeyDialog.hostKey.host}:{hostKeyDialog.hostKey.port}
                </code>
              </div>
              <div>
                <span>Key type</span>
                <code>{hostKeyDialog.hostKey.keyType}</code>
              </div>
              <div>
                <span>Fingerprint</span>
                <code className="allow-text-select">
                  {hostKeyDialog.hostKey.fingerprint}
                </code>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Password / passphrase prompt dialog */}
      {authDialog && (
        <Modal
          title={
            authDialog.authKind === 'passphrase'
              ? 'SSH Key Passphrase'
              : `Sign in to ${authDialog.pendingArgs.alias}`
          }
          onClose={() => setAuthDialog(null)}
          footer={
            <>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setAuthDialog(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                form={`sftp-auth-form-${side}`}
                className="btn primary"
                disabled={!authDialog.secret}
              >
                Connect
              </button>
            </>
          }
        >
          <form
            id={`sftp-auth-form-${side}`}
            className="host-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!authDialog.secret) return;
              const nextArgs = {
                ...authDialog.pendingArgs,
                ...(authDialog.authKind === 'passphrase'
                  ? { passphrase: authDialog.secret }
                  : {
                      password: authDialog.secret,
                      savePassword: authDialog.savePassword,
                    }),
              };
              setAuthDialog(null);
              void connectRemote(nextArgs);
            }}
          >
            <p className="detail-hint">{authDialog.message}</p>
            <label>
              <span>
                {authDialog.authKind === 'passphrase' ? 'Passphrase' : 'Password'}
              </span>
              <input
                type="password"
                autoFocus
                value={authDialog.secret}
                onChange={(e) =>
                  setAuthDialog((d) =>
                    d ? { ...d, secret: e.target.value } : null
                  )
                }
              />
            </label>
            {authDialog.authKind === 'password' && (
              <label className="sftp-save-pw">
                <input
                  type="checkbox"
                  checked={authDialog.savePassword}
                  onChange={(e) =>
                    setAuthDialog((d) =>
                      d ? { ...d, savePassword: e.target.checked } : null
                    )
                  }
                />
                <span>Save encrypted password for this host</span>
              </label>
            )}
          </form>
        </Modal>
      )}
    </section>
  );
}

/**
 * Full dual-pane SFTP workspace (Local <-> Remote or Remote <-> Remote)
 * with live streaming transfer queue and inline Monaco file editor.
 */
export function SftpView({
  hostsApi,
  launchTarget = null,
  onMetaChange,
  onOpenSshHere,
}) {
  const [paneState, setPaneState] = useState({
    left: { mode: 'local', sessionId: null, path: '~', label: 'Local' },
    right: {
      mode: 'disconnected',
      sessionId: null,
      alias: null,
      displayAlias: null,
      useTailscale: false,
      path: '/',
      label: 'Disconnected',
    },
  });
  const [refreshSignals, setRefreshSignals] = useState({ left: 0, right: 0 });
  const [transfers, setTransfers] = useState([]);
  const [transfersOpen, setTransfersOpen] = useState(true);
  const [editorState, setEditorState] = useState(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [localEdits, setLocalEdits] = useState([]);
  const completedSeenRef = useRef(new Set());
  const onMetaChangeRef = useRef(onMetaChange);
  onMetaChangeRef.current = onMetaChange;

  useEffect(() => {
    void sftpApi('local-edits', null, 'GET')
      .then((data) => {
        if (Array.isArray(data.watches)) setLocalEdits(data.watches);
      })
      .catch(() => {});
    const onWatchUpdate = (e) => {
      if (Array.isArray(e?.detail?.watches)) {
        setLocalEdits(e.detail.watches);
      }
    };
    window.addEventListener(SFTP_LOCAL_EDITS_EVENT, onWatchUpdate);
    return () => window.removeEventListener(SFTP_LOCAL_EDITS_EVENT, onWatchUpdate);
  }, []);

  const handleOpenLocalEditor = useCallback(async ({ sessionId, alias, remotePath }) => {
    try {
      const data = await sftpApi('open-local-editor', {
        sessionId,
        alias,
        remotePath,
      });
      if (Array.isArray(data.watches)) setLocalEdits(data.watches);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleStopLocalEdit = useCallback(async (id) => {
    try {
      const data = await sftpApi(`local-edits/${encodeURIComponent(id)}/stop`, {});
      if (Array.isArray(data.watches)) setLocalEdits(data.watches);
    } catch {
      /* ignore */
    }
  }, []);

  const handlePaneChange = useCallback((side, state) => {
    setPaneState((prev) => ({ ...prev, [side]: state }));
    if (side === 'right') {
      onMetaChangeRef.current?.({
        connected: state.mode === 'remote',
        alias: state.alias || null,
        displayAlias: state.displayAlias || null,
        useTailscale: Boolean(state.useTailscale),
        cwd: state.mode === 'remote' ? state.path || null : null,
      });
    }
  }, []);

  // Load initial transfer history & listen for live WS transfer progress events.
  useEffect(() => {
    void sftpApi('transfers', null, 'GET')
      .then((data) => {
        if (Array.isArray(data.transfers)) setTransfers(data.transfers);
      })
      .catch(() => {});

    const onEvent = (e) => {
      const t = e?.detail?.transfer;
      if (!t?.id) return;
      setTransfers((prev) => {
        const idx = prev.findIndex((item) => item.id === t.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = t;
          return next;
        }
        return [t, ...prev].slice(0, 60);
      });
      if (t.status === 'completed' && !completedSeenRef.current.has(t.id)) {
        completedSeenRef.current.add(t.id);
        // Refresh both panes so destination shows newly transferred files immediately.
        setRefreshSignals((s) => ({ left: s.left + 1, right: s.right + 1 }));
      }
    };
    window.addEventListener(SFTP_TRANSFER_EVENT, onEvent);
    return () => window.removeEventListener(SFTP_TRANSFER_EVENT, onEvent);
  }, []);

  const handleStartTransfer = useCallback(async (payload) => {
    setTransfersOpen(true);
    try {
      const data = await sftpApi('transfer', {
        sourceSessionId: payload.sourceSessionId,
        destSessionId: payload.destSessionId,
        sourcePaths: payload.sourcePaths,
        destDir: payload.destDir,
      });
      if (data.transfer) {
        setTransfers((prev) => {
          const exists = prev.some((x) => x.id === data.transfer.id);
          return exists ? prev : [data.transfer, ...prev];
        });
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const cancelTransfer = async (id) => {
    try {
      await sftpApi(`transfers/${encodeURIComponent(id)}/cancel`, {});
    } catch {
      /* ignore */
    }
  };

  const clearCompleted = async () => {
    try {
      const data = await sftpApi('transfers/clear', {});
      if (Array.isArray(data.transfers)) setTransfers(data.transfers);
    } catch {
      /* ignore */
    }
  };

  const activeCount = transfers.filter(
    (t) => t.status === 'running' || t.status === 'queued'
  ).length;
  const canDiff =
    paneState.left.mode !== 'disconnected' &&
    paneState.right.mode !== 'disconnected' &&
    !(paneState.left.mode === 'local' && paneState.right.mode === 'local');

  return (
    <div className="sftp-view">
      <div className="sftp-panes">
        <SftpPane
          side="left"
          hostsApi={hostsApi}
          defaultLocal
          otherPane={paneState.right}
          onPaneChange={handlePaneChange}
          onStartTransfer={handleStartTransfer}
          onEditFile={setEditorState}
          onOpenLocalEditor={handleOpenLocalEditor}
          onOpenSshHere={onOpenSshHere}
          refreshSignal={refreshSignals.left}
        />
        <SftpPane
          side="right"
          hostsApi={hostsApi}
          defaultLocal={false}
          initialConnect={launchTarget}
          otherPane={paneState.left}
          onPaneChange={handlePaneChange}
          onStartTransfer={handleStartTransfer}
          onEditFile={setEditorState}
          onOpenLocalEditor={handleOpenLocalEditor}
          onOpenSshHere={onOpenSshHere}
          refreshSignal={refreshSignals.right}
        />
      </div>

      {localEdits.length > 0 && (
        <div className="sftp-local-edits-bar">
          <span className="sftp-local-edits-title">Auto-Sync Local Edits:</span>
          {localEdits.map((w) => (
            <span key={w.id} className={`sftp-local-edit-pill status-${w.status}`}>
              <LuExternalLink size={11} />
              <strong>{w.fileName}</strong>
              <span>
                ({w.editor} ·{' '}
                {w.status === 'uploading'
                  ? 'Uploading…'
                  : w.status === 'error'
                    ? w.error || 'Error'
                    : w.syncCount > 0
                      ? `Synced ×${w.syncCount}`
                      : 'Watching'}
                )
              </span>
              <button
                type="button"
                title="Stop watching & clean up temp file"
                onClick={() => void handleStopLocalEdit(w.id)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Transfer queue drawer */}
      <div className={`sftp-transfers ${transfersOpen ? 'open' : 'collapsed'}`}>
        <div
          className="sftp-transfers-header"
          onClick={() => setTransfersOpen((v) => !v)}
        >
          <div className="sftp-transfers-title">
            <span>Transfers</span>
            {activeCount > 0 && (
              <span className="sftp-transfer-badge running">
                {activeCount} active
              </span>
            )}
            {transfers.length > 0 && (
              <span className="sftp-transfer-count">{transfers.length}</span>
            )}
          </div>
          <div
            className="sftp-transfers-actions"
            onClick={(e) => e.stopPropagation()}
          >
            {canDiff && (
              <button
                type="button"
                className="sftp-chip-btn primary"
                onClick={() => setDiffOpen(true)}
                title="Compare left and right folders and sync only differences"
              >
                <LuArrowLeftRight size={12} /> Diff &amp; Sync
              </button>
            )}
            {transfers.some(
              (t) => t.status !== 'running' && t.status !== 'queued'
            ) && (
              <button
                type="button"
                className="sftp-chip-btn"
                onClick={clearCompleted}
              >
                Clear finished
              </button>
            )}
            <button
              type="button"
              className="sftp-icon-btn"
              onClick={() => setTransfersOpen((v) => !v)}
              title={transfersOpen ? 'Collapse transfers' : 'Expand transfers'}
            >
              {transfersOpen ? '▾' : '▴'}
            </button>
          </div>
        </div>

        {transfersOpen && (
          <div className="sftp-transfers-body">
            {transfers.length === 0 ? (
              <div className="sftp-transfers-empty">
                Drag files or folders between panes (or drop from Finder) to
                stream transfers over SFTP.
              </div>
            ) : (
              transfers.map((t) => {
                const pct =
                  t.totalBytes > 0
                    ? Math.min(
                        100,
                        Math.round((t.bytesTransferred / t.totalBytes) * 100)
                      )
                    : t.status === 'completed'
                      ? 100
                      : 0;
                return (
                  <div key={t.id} className={`sftp-transfer-row ${t.status}`}>
                    <div className="sftp-transfer-info">
                      <span className="sftp-transfer-name" title={t.name}>
                        {t.name}
                      </span>
                      <span className="sftp-transfer-route">
                        {t.sourceLabel} → {t.destLabel}
                      </span>
                    </div>
                    <div className="sftp-transfer-progress">
                      <div className="sftp-progress-track">
                        <div
                          className={`sftp-progress-bar ${t.status}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="sftp-transfer-meta">
                        {t.status === 'running'
                          ? `${formatBytes(t.bytesTransferred)} / ${formatBytes(t.totalBytes)} (${pct}%)${
                              t.speedBps ? ` · ${formatBytes(t.speedBps)}/s` : ''
                            }`
                          : t.status === 'completed'
                            ? `${formatBytes(t.totalBytes)} · Done`
                            : t.status === 'cancelled'
                              ? 'Cancelled'
                              : t.error || 'Failed'}
                      </span>
                    </div>
                    <div className="sftp-transfer-ctl">
                      {t.status === 'running' ? (
                        <button
                          type="button"
                          className="sftp-icon-btn danger"
                          title="Cancel transfer"
                          onClick={() => void cancelTransfer(t.id)}
                        >
                          <LuX size={13} />
                        </button>
                      ) : t.status === 'completed' ? (
                        <LuCheck size={14} className="sftp-ok-icon" />
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {editorState && (
        <RemoteEditorModal
          editorState={editorState}
          onClose={() => setEditorState(null)}
          onSaved={editorState.onSaved}
        />
      )}

      {diffOpen && canDiff && (
        <SftpDiffModal
          leftPane={paneState.left}
          rightPane={paneState.right}
          onSyncTransfer={handleStartTransfer}
          onClose={() => setDiffOpen(false)}
        />
      )}
    </div>
  );
}
