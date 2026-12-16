import { useEffect, useMemo, useRef, useState } from 'react';
import { TagPill } from './HostTagsUI.jsx';
import {
  LuArrowRightLeft,
  LuCode,
  LuFolderSync,
  LuGlobe,
  LuKeyRound,
  LuLayoutGrid,
  LuPlus,
  LuSearch,
  LuServer,
  LuSettings,
  LuStar,
  LuTerminal,
} from 'react-icons/lu';
import { TailscaleIcon } from './TailscaleIcon.jsx';

function fuzzyScore(query, text) {
  const q = query.toLowerCase();
  const t = String(text || '').toLowerCase();
  if (!q) return 1;
  const idx = t.indexOf(q);
  if (idx >= 0) return 100 - idx * 0.5 + (idx === 0 ? 40 : 0);
  // Subsequence match
  let qi = 0;
  let score = 0;
  for (let i = 0; i < t.length && qi < q.length; i += 1) {
    if (t[i] === q[qi]) {
      qi += 1;
      score += 4;
    }
  }
  return qi === q.length ? score : 0;
}

export function CommandPalette({
  open,
  onClose,
  hosts = [],
  hostMeta = {},
  snippets = [],
  tabs = [],
  tunnels = [],
  tsStatus = null,
  onConnectHost,
  onOpenSftpHost,
  onRunSnippet,
  onSelectTab,
  onToggleTunnel,
  onSelectExitNode,
  onAction,
}) {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIdx(0);
    setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim();
    const out = [];

    // 1. Open tabs
    for (const tab of tabs) {
      const hay = `${tab.title || ''} ${tab.kind || ''}`;
      const score = fuzzyScore(q, hay);
      if (score > 0) {
        out.push({
          id: `tab:${tab.id}`,
          kind: 'tab',
          section: 'Open Tabs',
          title: tab.title || 'Tab',
          subtitle: tab.kind === 'sftp' ? 'SFTP tab' : tab.kind === 'editor' ? 'Config editor' : 'Terminal tab',
          icon: tab.kind === 'sftp' ? <LuFolderSync size={15} /> : <LuTerminal size={15} />,
          score: score + (q ? 25 : 40),
          tab,
        });
      }
    }

    // 2. SSH Hosts
    for (const host of hosts) {
      const meta = hostMeta[host.alias] || {};
      const hay = `${host.alias} ${host.hostName || ''} ${host.user || ''} ${meta.group || ''} ${(meta.tags || []).join(' ')} ${meta.env || ''}`;
      const score = fuzzyScore(q, hay);
      if (score > 0) {
        const hostDesc = [
          host.user ? `${host.user}@${host.hostName || ''}` : host.hostName || '',
          meta.group ? `[${meta.group}]` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        out.push({
          id: `host:${host.alias}`,
          kind: 'host',
          section: meta.favorite ? 'Favorites & Hosts' : 'SSH Hosts',
          title: host.alias,
          subtitle: hostDesc,
          badge: meta.env ? meta.env.toUpperCase() : null,
          badgeKind: meta.env || null,
          tags: Array.isArray(meta.tags) ? meta.tags.slice(0, 3) : [],
          favorite: Boolean(meta.favorite),
          icon: meta.favorite ? <LuStar size={15} /> : <LuServer size={15} />,
          score: score + (meta.favorite ? 35 : 20),
          host,
        });
      }
    }

    // 3. Snippets
    for (const snippet of snippets) {
      const hay = `${snippet.name} ${snippet.command}`;
      const score = fuzzyScore(q, hay);
      if (score > 0) {
        out.push({
          id: `snippet:${snippet.id}`,
          kind: 'snippet',
          section: 'Snippets',
          title: snippet.name,
          subtitle: String(snippet.command || '').split('\n')[0].slice(0, 72),
          icon: <LuCode size={15} />,
          score: score + 10,
          snippet,
        });
      }
    }

    // 4. Tunnels
    for (const t of tunnels) {
      const hay = `${t.name} ${t.alias} ${t.localPort} ${t.remotePort || ''} ${t.type}`;
      const score = fuzzyScore(q, hay);
      if (score > 0) {
        const running = t.status === 'active' || t.status === 'starting';
        out.push({
          id: `tunnel:${t.id}`,
          kind: 'tunnel',
          section: 'Port Forwards',
          title: t.name,
          subtitle: `${running ? 'Stop' : 'Start'} · ${t.cliPreview || t.alias}`,
          badge: running ? 'ACTIVE' : null,
          badgeKind: running ? 'dev' : null,
          icon: <LuArrowRightLeft size={15} />,
          score: score + 8,
          tunnel: t,
        });
      }
    }

    // 5. Tailscale Exit Nodes
    if (tsStatus?.routingActive && Array.isArray(tsStatus.exitNodes)) {
      const directScore = fuzzyScore(q, 'tailscale exit node direct none');
      if (directScore > 0 && tsStatus.activeExitNode) {
        out.push({
          id: 'ts-exit:none',
          kind: 'exit-node',
          section: 'Tailscale Exit Nodes',
          title: 'Disable Exit Node (Tailnet Direct)',
          subtitle: 'Switch Tailscale to direct routing',
          icon: <TailscaleIcon size={14} />,
          score: directScore + 5,
          exitIp: null,
        });
      }
      for (const node of tsStatus.exitNodes) {
        if (!node.online) continue;
        const hay = `tailscale exit ${node.hostName} ${node.location || ''} ${node.ip || ''}`;
        const score = fuzzyScore(q, hay);
        if (score > 0) {
          out.push({
            id: `ts-exit:${node.id}`,
            kind: 'exit-node',
            section: 'Tailscale Exit Nodes',
            title: `Exit Node: ${node.hostName}`,
            subtitle: [node.location, node.ip].filter(Boolean).join(' · '),
            badge: node.active ? 'ACTIVE' : null,
            badgeKind: node.active ? 'ts' : null,
            icon: <LuGlobe size={15} />,
            score: score + 6,
            exitIp: node.ip,
          });
        }
      }
    }

    // 6. Quick Actions
    const actions = [
      { id: 'new-host', title: 'New SSH Host', subtitle: 'Add a host to ~/.ssh/config', icon: <LuPlus size={15} /> },
      { id: 'new-terminal', title: 'New Local Terminal', subtitle: 'Open a direct local shell tab', icon: <LuTerminal size={15} /> },
      { id: 'new-terminal-ts', title: 'New Local Terminal (Tailscale)', subtitle: 'Open a Tailscale-routed local shell', icon: <TailscaleIcon size={14} /> },
      { id: 'open-sftp', title: 'Open Dual-Pane SFTP', subtitle: 'Launch a new SFTP workspace tab', icon: <LuFolderSync size={15} /> },
      { id: 'nav-fleet', title: 'Open Fleet Health Dashboard', subtitle: 'Live CPU, RAM, Disk, and uptime across your servers', icon: <LuLayoutGrid size={15} /> },
      { id: 'nav-logs', title: 'Open Live Multi-Host Log Streamer', subtitle: 'Stream journalctl, Docker, or file logs from multiple hosts', icon: <LuTerminal size={15} /> },
      { id: 'nav-containers', title: 'Attach to Local Docker / Kubernetes', subtitle: 'Quick-attach interactive shell to local containers & pods', icon: <LuTerminal size={15} /> },
      { id: 'nav-tunnels', title: 'Open Port Forwards (Tunnels)', subtitle: 'Manage Local, Remote, and SOCKS tunnels', icon: <LuArrowRightLeft size={15} /> },
      { id: 'nav-keys', title: 'Open SSH Key Manager', subtitle: 'Generate, inspect, and deploy SSH keys', icon: <LuKeyRound size={15} /> },
      { id: 'nav-hosts', title: 'Go to Hosts', subtitle: 'Browse all SSH hosts', icon: <LuLayoutGrid size={15} /> },
      { id: 'open-settings', title: 'Open Settings', subtitle: 'Theme, accent color, terminal palette, Tailscale, safety (⌘,)', icon: <LuSettings size={15} /> },
      { id: 'open-settings-tailscale', title: 'Tailscale Settings & Exit Nodes', subtitle: 'Manage app-only Tailscale connection and exit nodes', icon: <TailscaleIcon size={14} /> },
      { id: 'open-config', title: 'Edit ~/.ssh/config (Monaco)', subtitle: 'Open raw OpenSSH config editor', icon: <LuSettings size={15} /> },
    ];
    for (const act of actions) {
      const score = fuzzyScore(q, `${act.title} ${act.subtitle}`);
      if (score > 0) {
        out.push({
          id: `action:${act.id}`,
          kind: 'action',
          section: 'Actions',
          ...act,
          score: score + 4,
          actionId: act.id,
        });
      }
    }

    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 40);
  }, [query, hosts, hostMeta, snippets, tabs, tunnels, tsStatus]);

  useEffect(() => {
    setSelectedIdx((prev) => Math.min(prev, Math.max(0, items.length - 1)));
  }, [items.length]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-cp-idx="${selectedIdx}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIdx]);

  if (!open) return null;

  const executeItem = (item, e = null) => {
    if (!item) return;
    const shift = Boolean(e?.shiftKey);
    const alt = Boolean(e?.altKey);
    onClose?.();
    if (item.kind === 'host') {
      if (alt) {
        onOpenSftpHost?.(item.host, { useTailscale: shift });
      } else {
        onConnectHost?.(item.host, { useTailscale: shift });
      }
      return;
    }
    if (item.kind === 'snippet') {
      onRunSnippet?.(item.snippet);
      return;
    }
    if (item.kind === 'tab') {
      onSelectTab?.(item.tab.id);
      return;
    }
    if (item.kind === 'tunnel') {
      onToggleTunnel?.(item.tunnel);
      return;
    }
    if (item.kind === 'exit-node') {
      onSelectExitNode?.(item.exitIp);
      return;
    }
    if (item.kind === 'action') {
      onAction?.(item.actionId);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose?.();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => (items.length ? (i + 1) % items.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) =>
        items.length ? (i - 1 + items.length) % items.length : 0
      );
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      executeItem(items[selectedIdx], e);
    }
  };

  return (
    <div className="cp-backdrop" onMouseDown={onClose}>
      <div
        className="cp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="cp-input-row">
          <LuSearch size={16} className="cp-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="cp-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            placeholder="Jump to host, snippet, tab, tunnel, or exit node…"
            spellCheck={false}
          />
          <kbd className="cp-kbd">ESC</kbd>
        </div>

        <div className="cp-list" ref={listRef}>
          {items.length === 0 ? (
            <div className="cp-empty">No matching hosts, snippets, or actions</div>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                data-cp-idx={idx}
                className={`cp-item ${idx === selectedIdx ? 'active' : ''}`}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={(e) => executeItem(item, e)}
              >
                <span className={`cp-item-icon ${item.favorite ? 'fav' : ''}`}>
                  {item.icon}
                </span>
                <span className="cp-item-body">
                  <span className="cp-item-title">{item.title}</span>
                  {item.subtitle ? (
                    <span className="cp-item-sub">{item.subtitle}</span>
                  ) : null}
                </span>
                {item.tags?.length > 0 && (
                  <span style={{ display: 'inline-flex', gap: 4, flexShrink: 0 }}>
                    {item.tags.map((t) => (
                      <TagPill key={t} tag={t} size="xs" />
                    ))}
                  </span>
                )}
                {item.badge ? (
                  <span className={`env-badge env-${item.badgeKind || 'default'}`}>
                    {item.badge}
                  </span>
                ) : null}
                <span className="cp-item-sec">{item.section}</span>
              </button>
            ))
          )}
        </div>

        <div className="cp-footer">
          <span><kbd>↵</kbd> SSH / Run</span>
          <span><kbd>⇧↵</kbd> via Tailscale</span>
          <span><kbd>⌥↵</kbd> SFTP</span>
          <span><kbd>↑↓</kbd> Navigate</span>
        </div>
      </div>
    </div>
  );
}
