import { useMemo, useState } from 'react';
import { LuChevronDown, LuPanelLeftClose, LuStar } from 'react-icons/lu';
import { HostOsBadge } from './HostOsBadge.jsx';
import { SortDropdown } from './SortDropdown.jsx';
import { TabContextMenu } from './TabContextMenu.jsx';
import { nextCopyAlias } from './useSshHosts.js';
import { TailscaleIcon, useTailscaleStatus } from './TailscaleIcon.jsx';
import { openInExternalEditor, useInstalledEditors } from './externalEditors.js';
import { getHostTags } from './hostTags.js';
import { TagEditorModal, TagPill } from './HostTagsUI.jsx';

function hostMeta(host) {
  const user = host.user ? `${host.user}@` : '';
  const port = host.port && host.port !== '22' ? `:${host.port}` : '';
  return `${user}${host.hostName || ''}${port}`;
}

/**
 * Compact host list for the terminal session left rail.
 */
export function SessionHostsRail({
  hostsApi,
  hostStatuses,
  activeHostAlias = null,
  hostOsByAlias,
  onConnect,
  onOpenSftp,
  onCollapse,
  onOpenEditHost,
  onOpenDuplicateHost,
}) {
  const {
    hosts,
    loading,
    error,
    sort,
    onSortChange,
    filterSort,
    deleteHost,
    markRecent,
    hostMeta: hostMetaMap = {},
    saveHostMeta,
    toggleFavorite,
    allTags = [],
  } = hostsApi;

  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [tagModalAlias, setTagModalAlias] = useState(null);
  const [ctxMenu, setCtxMenu] = useState(null);
  const editors = useInstalledEditors();
  const tsStatus = useTailscaleStatus();
  const tsReady = Boolean(tsStatus?.routingActive);

  const list = useMemo(
    () => filterSort(query, { tagFilters: tagFilter ? [tagFilter] : [] }),
    [filterSort, query, tagFilter]
  );

  const hostStatus = (alias) => {
    if (!hostStatuses) return null;
    if (hostStatuses instanceof Map) return hostStatuses.get(alias) || null;
    return hostStatuses[alias] || null;
  };

  const connect = (host, { useTailscale = false } = {}) => {
    markRecent(host.alias);
    onConnect?.(host, { useTailscale });
  };

  const openHostMenu = (e, host) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({
      x: e.clientX,
      y: e.clientY,
      host,
    });
  };

  const openHostDropdown = (e, host) => {
    e.preventDefault();
    e.stopPropagation();
    const rect =
      e.currentTarget instanceof Element
        ? e.currentTarget.getBoundingClientRect()
        : null;
    setCtxMenu({
      x: rect ? rect.right - 12 : e.clientX,
      y: rect ? rect.bottom + 4 : e.clientY,
      host,
    });
  };

  const onCtxAction = (actionId) => {
    const host = ctxMenu?.host;
    setCtxMenu(null);
    if (!host) return;
    if (actionId === 'connect') {
      connect(host, { useTailscale: false });
      return;
    }
    if (actionId === 'connect-ts') {
      connect(host, { useTailscale: true });
      return;
    }
    if (actionId === 'sftp') {
      onOpenSftp?.(host, { useTailscale: false });
      return;
    }
    if (actionId === 'sftp-ts') {
      onOpenSftp?.(host, { useTailscale: true });
      return;
    }
    if (actionId === 'open-cursor' || actionId === 'open-vscode') {
      const editor = actionId === 'open-cursor' ? 'cursor' : 'vscode';
      void openInExternalEditor({
        editor,
        alias: host.sshAlias || host.alias,
      }).catch((err) => alert(err instanceof Error ? err.message : String(err)));
      return;
    }
    if (actionId === 'toggle-fav') {
      void toggleFavorite?.(host.alias);
      return;
    }
    if (actionId === 'edit-tags') {
      setTagModalAlias(host.alias);
      return;
    }
    if (actionId === 'edit') {
      if (!host.editable) {
        alert(
          'This host comes from an Include file or a multi-host entry. Use Config instead.'
        );
        return;
      }
      onOpenEditHost?.(host);
    }
    if (actionId === 'duplicate') {
      onOpenDuplicateHost?.(
        { ...host, alias: nextCopyAlias(host.alias, hosts) },
        host.alias
      );
    }
    if (actionId === 'delete') deleteHost(host);
  };

  return (
    <>
      <aside className="session-hosts-rail" aria-label="Hosts">
        <div className="session-hosts-header">
          <div className="detail-panel-title">
            Hosts
            <span className="sidebar-count">{hosts.length}</span>
          </div>
          <button
            type="button"
            className="detail-panel-collapse"
            onClick={onCollapse}
            title="Hide hosts sidebar"
            aria-label="Hide hosts sidebar"
          >
            <LuPanelLeftClose size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="session-hosts-tools">
          <input
            className="detail-search"
            type="search"
            placeholder="Search hosts or groups…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <SortDropdown
            className="session-hosts-sort"
            value={sort}
            onChange={onSortChange}
            label="Sort hosts"
          />
        </div>

        {allTags.length > 0 && (
          <div className="session-hosts-tags">
            <button
              type="button"
              className={`dt-tag-pill size-xs clickable ${!tagFilter ? 'active-neutral' : 'neutral'}`}
              onClick={() => setTagFilter('')}
            >
              All
            </button>
            {allTags.map((t) => {
              const active = tagFilter.toLowerCase() === t.tag.toLowerCase();
              return (
                <TagPill
                  key={t.tag}
                  tag={t.tag}
                  size="xs"
                  active={active}
                  onClick={() => setTagFilter(active ? '' : t.tag)}
                />
              );
            })}
          </div>
        )}

        <div className="session-hosts-list">
          {loading && <div className="hosts-empty">Loading…</div>}
          {!loading && error && (
            <div className="hosts-empty error">{error}</div>
          )}
          {!loading && !error && list.length === 0 && (
            <div className="hosts-empty">No matches</div>
          )}
          {!loading &&
            !error &&
            list.map((host) => {
              const hostKey = host.sshAlias || host.alias;
              const status = hostStatus(hostKey);
              const isActiveTab = Boolean(
                activeHostAlias &&
                  (activeHostAlias === hostKey || activeHostAlias === host.alias)
              );
              const os = hostOsByAlias?.[hostKey];
              const metaObj = hostMetaMap[host.alias] || {};
              const meta = hostMeta(host);
              const menuOpen = ctxMenu?.host?.alias === host.alias;
              return (
                <div
                  key={host.alias}
                  className={`session-host-row ${status ? `status-${status}` : ''} ${
                    isActiveTab ? 'is-active' : ''
                  } ${metaObj.env ? `host-env-${metaObj.env}` : ''} ${
                    menuOpen ? 'menu-open' : ''
                  }`}
                  role="button"
                  tabIndex={0}
                  onClick={() => connect(host)}
                  onContextMenu={(e) => openHostMenu(e, host)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      connect(host);
                    }
                  }}
                >
                  <div className="session-host-main">
                    <HostOsBadge
                      osId={os?.id}
                      status={status}
                      size={16}
                      title={os?.pretty || os?.label || 'SSH'}
                    />
                    <div className="session-host-text">
                      <div className="session-host-name-row">
                        <span className="session-host-name" title={host.alias}>
                          {host.alias}
                        </span>
                        {status === 'error' ? (
                          <span className="session-host-status-badge error" title="Connection failed">
                            Failed
                          </span>
                        ) : status === 'disconnected' ? (
                          <span className="session-host-status-badge disconnected" title="Disconnected">
                            Closed
                          </span>
                        ) : null}
                        {metaObj.favorite ? (
                          <LuStar size={10} className="host-fav-star" title="Favorite" />
                        ) : null}
                        {metaObj.env ? (
                          <span className={`env-dot env-${metaObj.env}`} title={metaObj.env.toUpperCase()} />
                        ) : null}
                      </div>
                      <div className="session-host-meta" title={meta}>
                        {meta}
                      </div>
                    </div>
                  </div>
                  <div
                    className="host-card-rail session-host-rail"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className={`host-card-rail-btn ts ${tsReady ? 'ready' : ''}`}
                      title={
                        tsReady
                          ? `Connect to ${host.alias} via Tailscale`
                          : `Connect to ${host.alias} via Tailscale (connects Tailscale first)`
                      }
                      aria-label={`Connect to ${host.alias} via Tailscale`}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        connect(host, { useTailscale: true });
                      }}
                    >
                      <TailscaleIcon size={12} />
                    </button>
                    <button
                      type="button"
                      className={`host-card-rail-btn more ${menuOpen ? 'open' : ''}`}
                      title="More actions (SFTP, Edit, Delete)"
                      aria-label={`More actions for ${host.alias}`}
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                      onClick={(e) => openHostDropdown(e, host)}
                      onContextMenu={(e) => openHostMenu(e, host)}
                    >
                      <LuChevronDown size={12} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
        </div>
      </aside>

      {ctxMenu && (
        <TabContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={[
            { id: 'sftp', label: 'SFTP' },
            { id: 'sftp-ts', label: 'SFTP (Tailscale)' },
            ...(editors.cursor || editors.vscode ? [{ separator: true }] : []),
            ...(editors.cursor
              ? [{ id: 'open-cursor', label: 'Open in Cursor (Remote-SSH)' }]
              : []),
            ...(editors.vscode
              ? [{ id: 'open-vscode', label: 'Open in VS Code (Remote-SSH)' }]
              : []),
            { separator: true },
            {
              id: 'toggle-fav',
              label: hostMetaMap[ctxMenu.host?.alias]?.favorite
                ? 'Unpin from Favorites'
                : 'Pin to Favorites',
            },
            { id: 'edit-tags', label: 'Edit Groups…' },
            { separator: true },
            { id: 'edit', label: 'Edit', disabled: !ctxMenu.host?.editable },
            { id: 'duplicate', label: 'Duplicate' },
            { separator: true },
            {
              id: 'delete',
              label: 'Delete',
              danger: true,
              disabled: !ctxMenu.host?.editable,
            },
          ]}
          onAction={onCtxAction}
          onClose={() => setCtxMenu(null)}
        />
      )}
      {tagModalAlias && (
        <TagEditorModal
          aliases={[tagModalAlias]}
          hostMeta={hostMetaMap}
          allTags={allTags}
          onSaveSingle={(alias, nextTags) =>
            saveHostMeta?.(alias, { group: '', tags: nextTags })
          }
          onClose={() => setTagModalAlias(null)}
        />
      )}
    </>
  );
}
