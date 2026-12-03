import { useMemo, useRef, useState } from 'react';
import { LuChevronDown, LuSearch } from 'react-icons/lu';
import { HostOsBadge } from './HostOsBadge.jsx';
import { SortDropdown } from './SortDropdown.jsx';
import { TabContextMenu } from './TabContextMenu.jsx';
import { nextCopyAlias } from './useSshHosts.js';
import { MarqueeBox, useMarqueeSelect } from './useMarqueeSelect.jsx';
import { TailscaleIcon, useTailscaleStatus } from './TailscaleIcon.jsx';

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
  } = hostsApi;

  const [query, setQuery] = useState('');
  const [ctxMenu, setCtxMenu] = useState(null);
  const tsStatus = useTailscaleStatus();
  const tsReady = Boolean(tsStatus?.routingActive);
  const gridWrapRef = useRef(null);
  const { selectedIds, selectOnly, toggle, box } = useMarqueeSelect({
    containerRef: gridWrapRef,
  });

  const list = useMemo(() => filterSort(query), [filterSort, query]);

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
            placeholder="Find a host or ssh user@hostname…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') tryConnectQuery();
            }}
          />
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
        </div>
        <div className="hosts-toolbar-right">
          <SortDropdown
            value={sort}
            onChange={onSortChange}
            label="Sort hosts"
          />
        </div>
      </div>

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
                    selected ? 'selected marquee-selected' : ''
                  } ${menuOpen ? 'menu-open' : ''}`}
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
                      <div className="host-card-name" title={host.alias}>
                        {host.alias}
                      </div>
                      <div className="host-card-meta" title={hostMeta(host)}>
                        {hostMeta(host)}
                      </div>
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
