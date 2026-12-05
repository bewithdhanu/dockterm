import { useEffect, useRef, useState } from 'react';
import { pickIdentityFile } from './pickIdentityFile.js';
import { IdentityFileField } from './IdentityFileField.jsx';
import { TabContextMenu } from './TabContextMenu.jsx';

export function Modal({ title, onClose, children, wide = false, footer = null }) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className={`modal ${wide ? 'wide' : ''}`}
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="modal-x" onClick={onClose} title="Close">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
}

function useHostFormState(initial, initialMeta = null) {
  const [alias, setAlias] = useState(initial?.alias || '');
  const [hostName, setHostName] = useState(initial?.hostName || '');
  const [user, setUser] = useState(initial?.user || '');
  const [port, setPort] = useState(initial?.port || '');
  const [identityFile, setIdentityFile] = useState(
    (initial?.identityFile || '').replace(/^["']|["']$/g, '')
  );
  const [auth, setAuth] = useState(
    initial?.auth === 'password' ? 'password' : 'key'
  );
  const [group, setGroup] = useState(initialMeta?.group || '');
  const [env, setEnv] = useState(initialMeta?.env || '');
  const [tagsText, setTagsText] = useState(
    Array.isArray(initialMeta?.tags) ? initialMeta.tags.join(', ') : ''
  );
  const [favorite, setFavorite] = useState(Boolean(initialMeta?.favorite));
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setAlias(initial?.alias || '');
    setHostName(initial?.hostName || '');
    setUser(initial?.user || '');
    setPort(initial?.port || '');
    setIdentityFile((initial?.identityFile || '').replace(/^["']|["']$/g, ''));
    setAuth(initial?.auth === 'password' ? 'password' : 'key');
    setGroup(initialMeta?.group || '');
    setEnv(initialMeta?.env || '');
    setTagsText(Array.isArray(initialMeta?.tags) ? initialMeta.tags.join(', ') : '');
    setFavorite(Boolean(initialMeta?.favorite));
    setError(null);
  }, [
    initial?.alias,
    initial?.hostName,
    initial?.user,
    initial?.port,
    initial?.identityFile,
    initial?.auth,
    initialMeta?.group,
    initialMeta?.env,
    initialMeta?.favorite,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    Array.isArray(initialMeta?.tags) ? initialMeta.tags.join(',') : '',
  ]);

  return {
    alias,
    setAlias,
    hostName,
    setHostName,
    user,
    setUser,
    port,
    setPort,
    identityFile,
    setIdentityFile,
    auth,
    setAuth,
    group,
    setGroup,
    env,
    setEnv,
    tagsText,
    setTagsText,
    favorite,
    setFavorite,
    saving,
    setSaving,
    picking,
    setPicking,
    error,
    setError,
  };
}

async function saveHost({ mode, initial, body }) {
  const res =
    mode === 'edit'
      ? await fetch(`/api/ssh-hosts/${encodeURIComponent(initial.alias)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      : await fetch('/api/ssh-hosts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function HostFormFields({
  alias,
  setAlias,
  hostName,
  setHostName,
  user,
  setUser,
  port,
  setPort,
  identityFile,
  setIdentityFile,
  auth,
  setAuth,
  group,
  setGroup,
  env,
  setEnv,
  tagsText,
  setTagsText,
  favorite,
  setFavorite,
  availableGroups = [],
  saving,
  picking,
  browseIdentity,
  error,
}) {
  return (
    <>
      {error && <div className="form-error">{error}</div>}
      <label>
        <span>Host alias</span>
        <input
          value={alias}
          onChange={(e) => setAlias(e.target.value)}
          placeholder="myserver"
          required
          autoFocus
        />
      </label>
      <label>
        <span>HostName</span>
        <input
          value={hostName}
          onChange={(e) => setHostName(e.target.value)}
          placeholder="example.com or 1.2.3.4"
        />
      </label>
      <label>
        <span>User</span>
        <input
          value={user}
          onChange={(e) => setUser(e.target.value)}
          placeholder="ubuntu"
        />
      </label>
      <label>
        <span>Port</span>
        <input
          value={port}
          onChange={(e) => setPort(e.target.value)}
          placeholder="22"
          inputMode="numeric"
        />
      </label>
      <label>
        <span>Authentication</span>
        <select
          value={auth}
          onChange={(e) => setAuth(e.target.value)}
          disabled={saving || picking}
        >
          <option value="key">SSH key</option>
          <option value="password">Password</option>
        </select>
      </label>
      {auth === 'password' ? (
        <p className="detail-hint">
          Password is typed in the terminal when you connect. It is not saved.
        </p>
      ) : (
        <IdentityFileField
          label="IdentityFile"
          value={identityFile}
          busy={saving || picking}
          onBrowse={browseIdentity}
          onChange={setIdentityFile}
          onClear={() => setIdentityFile('')}
        />
      )}
      <div className="host-meta-divider">Organization &amp; Safety</div>
      <label>
        <span>Group / Folder</span>
        <input
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          placeholder="e.g. Production, Staging, Client A"
          list="dockterm-host-groups"
        />
        <datalist id="dockterm-host-groups">
          {availableGroups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </label>
      <label>
        <span>Environment badge</span>
        <select
          value={env}
          onChange={(e) => setEnv(e.target.value)}
          disabled={saving}
        >
          <option value="">None</option>
          <option value="prod">Production (Red accent + Danger guard)</option>
          <option value="staging">Staging (Amber accent)</option>
          <option value="dev">Development (Green accent)</option>
        </select>
      </label>
      <label>
        <span>Tags (comma-separated)</span>
        <input
          value={tagsText}
          onChange={(e) => setTagsText(e.target.value)}
          placeholder="api, eu-west, docker"
        />
      </label>
      <label className="paste-guard-check">
        <input
          type="checkbox"
          checked={favorite}
          onChange={(e) => setFavorite(e.target.checked)}
        />
        <span>Pin to Favorites</span>
      </label>
    </>
  );
}

/** Right-side create / edit / duplicate panel for a host. */
export function HostDetailPanel({
  mode,
  initial,
  initialMeta = null,
  availableGroups = [],
  titleOverride,
  onClose,
  onSaved,
  onSaveMeta,
  onDuplicate,
  onDelete,
}) {
  const form = useHostFormState(initial, initialMeta);
  const [ctxMenu, setCtxMenu] = useState(null);
  const [savingAction, setSavingAction] = useState(null); // 'save' | 'connect' | null
  const formRef = useRef(null);

  const browseIdentity = async () => {
    form.setPicking(true);
    form.setError(null);
    try {
      const path = await pickIdentityFile();
      if (path) form.setIdentityFile(path);
    } catch (err) {
      form.setError(err instanceof Error ? err.message : String(err));
    } finally {
      form.setPicking(false);
    }
  };

  const runSave = async ({ connect = false } = {}) => {
    if (form.saving) return;
    form.setSaving(true);
    setSavingAction(connect ? 'connect' : 'save');
    form.setError(null);
    try {
      const data = await saveHost({
        mode: mode === 'duplicate' ? 'add' : mode,
        initial,
        body: {
          alias: form.alias.trim(),
          hostName: form.hostName.trim(),
          user: form.user.trim(),
          port: form.port.trim(),
          identityFile: form.auth === 'password' ? '' : form.identityFile.trim(),
          auth: form.auth,
        },
      });
      const savedAlias = data.host?.alias || form.alias.trim();
      const tags = form.tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await onSaveMeta?.(savedAlias, {
        group: form.group.trim(),
        env: form.env,
        tags,
        favorite: form.favorite,
      });
      onSaved?.(data.hosts || [], data.host || null, { connect });
    } catch (err) {
      form.setError(err instanceof Error ? err.message : String(err));
    } finally {
      form.setSaving(false);
      setSavingAction(null);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    void runSave({ connect: false });
  };

  const handleSaveAndConnect = () => {
    if (formRef.current && !formRef.current.reportValidity()) return;
    void runSave({ connect: true });
  };

  const title =
    titleOverride ||
    (mode === 'edit'
      ? `Edit ${initial?.alias || 'host'}`
      : mode === 'duplicate'
        ? `Duplicate ${initial?.alias || 'host'}`
        : 'New Host');

  const openMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const rect =
      e.currentTarget instanceof Element
        ? e.currentTarget.getBoundingClientRect()
        : null;
    setCtxMenu({
      x: rect ? rect.right - 8 : e.clientX,
      y: rect ? rect.bottom + 4 : e.clientY,
    });
  };

  const onCtxAction = (id) => {
    setCtxMenu(null);
    if (id === 'edit') return;
    if (id === 'duplicate') {
      onDuplicate?.({
        alias: form.alias,
        hostName: form.hostName,
        user: form.user,
        port: form.port,
        identityFile: form.identityFile,
        auth: form.auth,
        editable: true,
      });
      return;
    }
    if (id === 'delete' && mode === 'edit' && initial) {
      onDelete?.(initial);
    }
  };

  return (
    <>
      <aside
        className="right-drawer detail-panel host-detail-panel"
        aria-label="Host details"
      >
        <div className="right-drawer-body snippet-detail-body">
          <div className="snippet-side-form">
            <div className="detail-panel-header embedded side-form-header">
              <div>
                <div className="detail-panel-title">{title}</div>
                <div className="detail-panel-sub">
                  {mode === 'edit'
                    ? initial?.alias || 'SSH host'
                    : 'New host'}
                </div>
              </div>
              <div className="detail-panel-header-actions">
                <button
                  type="button"
                  className="host-card-menu snippet-detail-menu"
                  title="More"
                  aria-label="Host options"
                  onClick={openMenu}
                >
                  ⋯
                </button>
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

            <form
              ref={formRef}
              className="host-form snippet-side-form-body"
              onSubmit={submit}
            >
              <HostFormFields
                {...form}
                availableGroups={availableGroups}
                browseIdentity={browseIdentity}
              />
              <div className="side-form-actions">
                <button
                  type="submit"
                  className="btn ghost side-form-save"
                  disabled={form.saving}
                >
                  {form.saving && savingAction === 'save' ? 'Saving…' : 'Save'}
                </button>
                <button
                  type="button"
                  className="btn primary side-form-save"
                  disabled={form.saving}
                  onClick={handleSaveAndConnect}
                >
                  {form.saving && savingAction === 'connect'
                    ? 'Saving…'
                    : 'Save and Connect'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </aside>

      {ctxMenu && (
        <TabContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={[
            { id: 'edit', label: 'Edit' },
            {
              id: 'duplicate',
              label: 'Duplicate',
              disabled: !form.alias.trim(),
            },
            { separator: true },
            {
              id: 'delete',
              label: 'Delete',
              danger: true,
              disabled: mode !== 'edit' || initial?.editable === false,
            },
          ]}
          onAction={onCtxAction}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </>
  );
}

export function HostFormModal({
  mode,
  initial,
  onClose,
  onSaved,
  titleOverride,
}) {
  const form = useHostFormState(initial);

  const browseIdentity = async () => {
    form.setPicking(true);
    form.setError(null);
    try {
      const path = await pickIdentityFile();
      if (path) form.setIdentityFile(path);
    } catch (err) {
      form.setError(err instanceof Error ? err.message : String(err));
    } finally {
      form.setPicking(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    form.setSaving(true);
    form.setError(null);
    try {
      const data = await saveHost({
        mode,
        initial,
        body: {
          alias: form.alias.trim(),
          hostName: form.hostName.trim(),
          user: form.user.trim(),
          port: form.port.trim(),
          identityFile: form.auth === 'password' ? '' : form.identityFile.trim(),
          auth: form.auth,
        },
      });
      onSaved(data.hosts || []);
      onClose();
    } catch (err) {
      form.setError(err instanceof Error ? err.message : String(err));
    } finally {
      form.setSaving(false);
    }
  };

  const title =
    titleOverride ||
    (mode === 'edit' ? `Edit ${initial?.alias}` : 'Add SSH host');

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn ghost"
            onClick={onClose}
            disabled={form.saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="host-form"
            className="btn primary"
            disabled={form.saving}
          >
            {form.saving ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <form id="host-form" className="host-form" onSubmit={submit}>
        <HostFormFields {...form} browseIdentity={browseIdentity} />
      </form>
    </Modal>
  );
}
