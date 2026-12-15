import { useMemo, useRef, useState } from 'react';
import { LuChevronDown, LuPlay, LuSearch, LuStar } from 'react-icons/lu';
import { HostOsBadge } from './HostOsBadge.jsx';
import { SortDropdown } from './SortDropdown.jsx';
import { TabContextMenu } from './TabContextMenu.jsx';
import { nextCopyAlias } from './useSshHosts.js';
import { MarqueeBox, useMarqueeSelect } from './useMarqueeSelect.jsx';
import { TailscaleIcon, useTailscaleStatus } from './TailscaleIcon.jsx';
import { openInExternalEditor, useInstalledEditors } from './externalEditors.js';

function hostMeta(host) {
  const user = host.user ? `${host.user}@` : '';
  const port = host.port && host.port !== '22' ? `:${host.port}` : '';
  return `${user}${host.hostName || ''}${port}`;
}

export function HostsView({
  hostsApi,
  hostStatuses,
  hostOsByAlias,
  onConnect,
  onOpenSftp,
  onOpenTerminal,
  onOpenConfig,
  onOpenNewHost,
  onOpenEditHost,
  onOpenDuplicateHost,
  onOpenMultiRun,
  onOpenCommandPalette,
  selectedAlias,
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
    toggleFavorite,
    groups = [],
  } = hostsApi;

  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [envFilter, setEnvFilter] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [ctxMenu, setCtxMenu] = useState(null);
  const editors = useInstalledEditors();
  const tsStatus = useTailscaleStatus();
  const tsReady = Boolean(tsStatus?.routingActive);
  const gridWrapRef = useRef(null);
  const { selectedIds, selectOnly, toggle, clear, box } = useMarqueeSelect({
    containerRef: gridWrapRef,
  });

  const hasFavorites = useMemo(
    () => Object.values(hostMetaMap).some((m) => m?.favorite),
    [hostMetaMap]
  );
  const hasEnvs = useMemo(
    () => ({
      prod: Object.values(hostMetaMap).some((m) => m?.env === 'prod'),
      staging: Object.values(hostMetaMap).some((m) => m?.env === 'staging'),
      dev: Object.values(hostMetaMap).some((m) => m?.env === 'dev'),
    }),
    [hostMetaMap]
  );

  const list = useMemo(
    () => filterSort(query, { groupFilter, envFilter, favoritesOnly }),
    [filterSort, query, groupFilter, envFilter, favoritesOnly]
  );

  const hostStatus = (alias) => {
    if (!hostStatuses) return null;
    if (hostStatuses instanceof Map) return hostStatuses.get(alias) || null;
    return hostStatuses[alias] || null;
  };

  const hostOs = (alias) => hostOsByAlias?.[alias] || null;

  const connect = (host, { useTailscale = false } = {}) => {
    markRecent(host.alias);
    onConnect?.(host, { useTailscale });
  };

  const tryConnectQuery = ({ useTailscale = false } = {}) => {
    const q = query.trim();
    if (!q) return;
    const exact = hosts.find(
      (h) => h.alias.toLowerCase() === q.toLowerCase()
    );
    if (exact) {
      connect(exact, { useTailscale });
      return;
    }
    if (list[0]) {
      connect(list[0], { useTailscale });
      return;
    }
    alert('No matching host. Add it with New Host, or pick a card.');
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
    if (actionId === 'multi-run') {
      const targets = selectedIds.size > 1 && selectedIds.has(host.alias)
        ? [...selectedIds]
        : [host.alias];
      onOpenMultiRun?.(targets);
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
      onOpenDuplicateHost?.({
        ...host,
        alias: nextCopyAlias(host.alias, hosts),
      }, host.alias);
    }
    if (actionId === 'delete') deleteHost(host);
  };

  return (
    <div className="hosts-view">
      <div className="hosts-search-row">
        <div className="hosts-search">
          <LuSearch
            className="hosts-search-icon"
            size={16}
            aria-hidden="true"
          />
          <input
            type="search"
            placeholder="Find a host, group, tag, or ssh user@hostname…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') tryConnectQuery();
            }}
          />
          {onOpenCommandPalette ? (
            <button
              type="button"
              className="hosts-cmdk-btn"
              onClick={onOpenCommandPalette}
              title="Open Command Palette (⌘K)"
            >
              ⌘K
            </button>
          ) : null}
          <div className="ts-split-btn hosts-connect-split">
            <button
              type="button"
              className="hosts-connect-btn"
              onClick={() => tryConnectQuery({ useTailscale: false })}
              title="Connect directly (without Tailscale)"
            >
              Connect
            </button>
            <button
              type="button"
              className={`ts-inner-btn hosts-connect-ts ${tsReady ? 'ready' : ''}`}
              title={
                tsReady
                  ? 'Connect via Tailscale'
                  : 'Connect via Tailscale (connects Tailscale first)'
              }
              aria-label="Connect via Tailscale"
              onClick={() => tryConnectQuery({ useTailscale: true })}
            >
              <TailscaleIcon size={13} />
            </button>
          </div>
        </div>
      </div>

      <div className="hosts-toolbar">
        <div className="hosts-toolbar-left">
          <button
            type="button"
            className="hosts-tool-btn primary"
            onClick={() => onOpenNewHost?.()}
          >
            New Host
          </button>
          <div className="ts-split-btn">
            <button
              type="button"
              className="hosts-tool-btn ts-split-main"
              onClick={() => onOpenTerminal?.({ useTailscale: false })}
              title="New local terminal (direct)"
            >
              Terminal
            </button>
            <button
              type="button"
              className={`hosts-tool-btn ts-split-ts ${tsReady ? 'ready' : ''}`}
              title={
                tsReady
                  ? 'New local terminal via Tailscale'
                  : 'New local terminal via Tailscale (connects Tailscale first)'
              }
              aria-label="New local terminal via Tailscale"
              onClick={() => onOpenTerminal?.({ useTailscale: true })}
            >
              <TailscaleIcon size={13} />
            </button>
          </div>
          <button
            type="button"
            className="hosts-tool-btn"
            onClick={() => onOpenConfig?.()}
          >
            Config
          </button>
          {selectedIds.size >= 2 && onOpenMultiRun ? (
            <div className="hosts-multi-bar">
              <button
                type="button"
                className="hosts-tool-btn primary"
                onClick={() => onOpenMultiRun([...selectedIds])}
              >
                <LuPlay size={12} aria-hidden="true" /> Run Snippet ({selectedIds.size})
              </button>
              <button
                type="button"
                className="hosts-tool-btn"
                onClick={() => clear?.()}
              >
                Clear
              </button>
            </div>
          ) : null}
        </div>
        <div className="hosts-toolbar-right">
          <SortDropdown
            value={sort}
            onChange={onSortChange}
            label="Sort hosts"
          />
        </div>
      </div>

      {(hasFavorites || groups.length > 0 || hasEnvs.prod || hasEnvs.staging || hasEnvs.dev) && (
        <div className="hosts-filter-pills" role="toolbar" aria-label="Filter hosts">
          <button
            type="button"
            className={`filter-pill ${!favoritesOnly && !groupFilter && !envFilter ? 'active' : ''}`}
            onClick={() => {
              setFavoritesOnly(false);
              setGroupFilter('');
              setEnvFilter('');
            }}
          >
            All ({hosts.length})
          </button>
          {hasFavorites && (
            <button
              type="button"
              className={`filter-pill fav ${favoritesOnly ? 'active' : ''}`}
              onClick={() => setFavoritesOnly((v) => !v)}
            >
              <LuStar size={11} /> Favorites
            </button>
          )}
          {hasEnvs.prod && (
            <button
              type="button"
              className={`filter-pill env-prod ${envFilter === 'prod' ? 'active' : ''}`}
              onClick={() => setEnvFilter((cur) => (cur === 'prod' ? '' : 'prod'))}
            >
              Prod
            </button>
          )}
          {hasEnvs.staging && (
            <button
              type="button"
              className={`filter-pill env-staging ${envFilter === 'staging' ? 'active' : ''}`}
              onClick={() => setEnvFilter((cur) => (cur === 'staging' ? '' : 'staging'))}
            >
              Staging
            </button>
          )}
          {hasEnvs.dev && (
            <button
              type="button"
              className={`filter-pill env-dev ${envFilter === 'dev' ? 'active' : ''}`}
              onClick={() => setEnvFilter((cur) => (cur === 'dev' ? '' : 'dev'))}
            >
              Dev
            </button>
          )}
          {groups.map((g) => (
            <button
              key={g}
              type="button"
              className={`filter-pill ${groupFilter === g ? 'active' : ''}`}
              onClick={() => setGroupFilter((cur) => (cur === g ? '' : g))}
            >
              {g}
            </button>
          ))}
        </div>
      )}

      <div className="hosts-grid-wrap" ref={gridWrapRef}>
        {loading && <div className="hosts-empty">Loading hosts…</div>}
        {!loading && error && (
          <div className="hosts-empty error">{error}</div>
        )}
        {!loading && !error && list.length === 0 && (
          <div className="hosts-empty">
            {hosts.length === 0
              ? 'No hosts in ~/.ssh/config — click New Host'
              : 'No matches'}
          </div>
        )}
        {!loading && !error && (
          <div className="hosts-grid">
            {list.map((host) => {
              const status = hostStatus(host.sshAlias || host.alias);
              const os = hostOs(host.sshAlias || host.alias);
              const meta = hostMetaMap[host.alias] || {};
              const selected =
                selectedAlias === host.alias || selectedIds.has(host.alias);
              const menuOpen = ctxMenu?.host?.alias === host.alias;
              return (
                <div
                  key={host.alias}
                  role="button"
                  tabIndex={0}
                  data-select-id={host.alias}
                  className={`host-card ${status ? `status-${status}` : ''} ${
                    meta.env ? `host-env-${meta.env}` : ''
                  } ${selected ? 'selected marquee-selected' : ''} ${
                    menuOpen ? 'menu-open' : ''
                  }`}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey) {
                      e.preventDefault();
                      toggle(host.alias);
                      return;
                    }
                    selectOnly(host.alias);
                    connect(host);
                  }}
                  onContextMenu={(e) => openHostMenu(e, host)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      connect(host);
                    }
                  }}
                >
                  <div className="host-card-main">
                    <HostOsBadge
                      osId={os?.id}
                      status={status}
                      title={os?.pretty || os?.label || 'SSH'}
                    />
                    <div className="host-card-body">
                      <div className="host-card-name-row">
                        <span className="host-card-name" title={host.alias}>
                          {host.alias}
                        </span>
                        {meta.favorite ? (
                          <LuStar size={11} className="host-fav-star" title="Favorite" />
                        ) : null}
                        {meta.env ? (
                          <span className={`env-badge env-${meta.env}`}>
                            {meta.env.toUpperCase()}
                          </span>
                        ) : null}
                      </div>
                      <div className="host-card-meta" title={hostMeta(host)}>
                        {hostMeta(host)}
                      </div>
                      {(meta.group || (meta.tags && meta.tags.length > 0)) ? (
                        <div className="host-card-tags">
                          {meta.group ? (
                            <span className="host-group-chip">{meta.group}</span>
                          ) : null}
                          {(meta.tags || []).slice(0, 2).map((t) => (
                            <span key={t} className="host-tag-chip">#{t}</span>
                          ))}
                        </div>
                      ) : null}
                      {!host.editable ? (
                        <div className="host-card-lock">
                          Include / multi-host
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <div
                    className="host-card-rail"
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
                        selectOnly(host.alias);
                        connect(host, { useTailscale: true });
                      }}
                    >
                      <TailscaleIcon size={13} />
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
                      <LuChevronDown size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <MarqueeBox box={box} />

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
            { id: 'multi-run', label: 'Run Snippet / Command…' },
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
    </div>
  );
}
