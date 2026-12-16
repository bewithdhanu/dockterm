<p align="center">
  <img src="docs/assets/icon-512.png" alt="DockTerm icon" width="84" height="84" />
</p>

<h1 align="center">DockTerm</h1>

<p align="center">
  <strong>Modern SSH, Dual-Pane SFTP, Fleet Health, Live Multi-Host Logs, Containers &amp; App-Isolated Tailscale workspace for macOS, Windows, and Linux.</strong><br />
  Manage <code>~/.ssh/config</code> hosts with groups &amp; environment badges, jump anywhere with <code>⌘K</code>, probe your fleet’s live CPU/RAM/Disk, stream logs across servers in persistent tabs (<code>systemd</code>, Docker, Apache, Laravel, PM2, wildcards), browse local &amp; remote Docker container files like FTP, manage Kubernetes pods, port forwards &amp; SSH keys, and open any remote host directly in Cursor or VS Code — all local-first.
</p>

<p align="center">
  <a href="https://github.com/bewithdhanu/dockterm/releases/latest"><img src="https://img.shields.io/github/v/release/bewithdhanu/dockterm?display_name=tag&sort=semver" alt="Latest Release" /></a>
  <a href="https://github.com/bewithdhanu/dockterm/actions/workflows/build-desktop.yml"><img src="https://img.shields.io/github/actions/workflows/bewithdhanu/dockterm/build-desktop.yml?label=build" alt="Build Status" /></a>
  <a href="https://bewithdhanu.github.io/dockterm/"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-0ea5e9" alt="Platforms" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT" /></a>
</p>

<p align="center">
  <a href="https://bewithdhanu.github.io/dockterm/"><strong>Product Page →</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/bewithdhanu/dockterm/releases/latest"><strong>Download Builds →</strong></a>
  &nbsp;·&nbsp;
  <a href="./docs/features.md"><strong>Feature Guide →</strong></a>
  &nbsp;·&nbsp;
  <a href="./docs/macos-signing.md"><strong>macOS Signing →</strong></a>
</p>

<p align="center">
  <img src="docs/assets/shot-ops.jpg" alt="DockTerm multi-tab SSH workspace with Production accent, Tailscale badge, Docker/Systemd Ops drawer, and Parameterized Snippets" width="960" />
</p>

<p align="center">
  <em>Real screenshots captured from DockTerm using synthetic demo hosts and data.</em>
</p>

---

## Visual Tour

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/shot-hosts.jpg" alt="DockTerm Hosts view with Favorites, Groups, PROD/STAGING badges, and hover action rail" />
      <p align="center"><strong>Hosts, Groups, Favorites &amp; Env Badges</strong><br /><sub>Filter pills, color-coded PROD/STAGING/DEV accents, hover Tailscale &amp; SFTP rail, and multi-select runner.</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/shot-palette.jpg" alt="DockTerm global Command Palette (⌘K)" />
      <p align="center"><strong>Global Command Palette (<code>⌘K</code>)</strong><br /><sub>Fuzzy-jump to any host (SSH, Tailscale, or SFTP), snippet, open tab, tunnel, or Tailscale exit node.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/shot-sftp.jpg" alt="DockTerm Dual-Pane SFTP workspace with Auto-Sync Local Edits, Diff & Sync, and SSH Here" />
      <p align="center"><strong>Dual-Pane SFTP, Auto-Sync Edit &amp; Folder Diff</strong><br /><sub>First-class SFTP tabs, VS Code/Cursor auto-upload, Folder Diff &amp; Sync, SSH Here, and live transfer queue.</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/shot-tunnels.jpg" alt="DockTerm Visual SSH Port Forwarding Manager" />
      <p align="center"><strong>Visual SSH Port Forwarding (Tunnels)</strong><br /><sub>Local (<code>-L</code>), Remote (<code>-R</code>), and SOCKS5 (<code>-D</code>) presets with one-click start/stop, Tailscale support, and browser launch.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/shot-tailscale.jpg" alt="DockTerm App-Only Tailscale and Exit Node switcher" />
      <p align="center"><strong>App-Isolated Tailscale &amp; Exit Nodes</strong><br /><sub>Userspace Tailscale scoped strictly to DockTerm — zero system VPN changes.</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/shot-ops.jpg" alt="DockTerm Docker & Systemd Ops inspector and Multi-Tab SSH session" />
      <p align="center"><strong>Docker/Systemd Ops, Search &amp; Transcripts</strong><br /><sub>Zero-agent Docker &amp; systemd inspector, <code>⌘F</code> scrollback search, smart reconnect, and Markdown export.</sub></p>
    </td>
  </tr>
</table>

---

## Everything Included

### 1. Fast Navigation, Hosts & `~/.ssh/config` Sync
- **Global Command Palette (`⌘K` / `Ctrl+K`)** — fuzzy-search across all SSH hosts (`↵` SSH, `⇧↵` Tailscale SSH, `⌥↵` SFTP), snippets, open tabs, port forwards, Tailscale exit nodes, and quick actions.
- **Native `~/.ssh/config` Sync** — reads and writes real OpenSSH config (`Host`, `HostName`, `User`, `Port`, `IdentityFile`, `ProxyJump`, `Include`) with atomic writes, rolling backups, **Save / Save and Connect**, OS auto-detection badges, and a full **Monaco config editor**.
- **Groups, Tags, Favorites & Environment Color Coding** — organize hosts into groups and `#tags`, pin favorites to the top, and tag environments (`PROD` red, `STAGING` amber, `DEV` green) for instant visual accents across cards, tabs, and terminal borders.
- **Hover-Only Two-Button Action Rail** — hover any host card or left-rail row for one-click **Tailscale SSH** and a quick dropdown (`SFTP`, `SFTP (Tailscale)`, `Pin/Unpin`, `Run Snippet`, `Edit`, `Duplicate`, `Delete`).

### 2. Visual SSH Port Forwarding (Tunnels) & SSH Key Manager
- **Port Forwarding GUI** — create, edit, start, and stop **Local (`-L`)**, **Remote (`-R`)**, and **Dynamic SOCKS5 (`-D`)** tunnels with keepalives, Tailscale routing, live active badge in the nav rail, copyable `ssh -N` CLI preview, and one-click **Open in Browser**.
- **Built-In SSH Key Manager** — inspect all keys in `~/.ssh` with algorithm/bits/SHA256 fingerprints, detect and fix overly broad permissions (`chmod 0600`) in one click, generate new **Ed25519 / RSA-4096** keys, and deploy public keys to any host via idempotent **`ssh-copy-id`**.

### 3. Production Safety Guardrails & Terminal Ergonomics
- **Multiline Paste Preview & Danger Command Guard** — intercepts multiline pastes (or destructive patterns like `rm -rf`, `DROP TABLE`, `reboot`, `systemctl stop` on `PROD` hosts) so you can inspect, edit, or paste without trailing Enter before execution.
- **In-Terminal Scrollback Search (`⌘F` / `Ctrl+Shift+F`)** — fast highlighted search powered by `@xterm/addon-search` with match count, Case-Sensitive (`Aa`), and Regex (`.*`) toggles.
- **Smart Reconnect & Keepalives** — SSH sessions run with `ServerAliveInterval=30`; unexpected drops (laptop sleep / Wi-Fi blip) preserve your full scrollback and show an inline **Reconnect** banner.
- **Broadcast Input across Split Panes** — toggle **Broadcast** in any split-pane tab to type or run snippets simultaneously across all panes in that split.
- **Session Transcript Export** — download any terminal scrollback as a clean Markdown (`.md`) transcript with host metadata and timestamp.

### 4. App-Isolated Tailscale & Exit Nodes
- **Strictly App-Scoped** — runs an isolated userspace `tailscaled --tun=userspace-networking` with its own state directory and localhost SOCKS5/HTTP proxies without touching your OS VPN or routing tables.
- **Per-Session Immutable Routing** — launch any SSH session, local shell, SFTP tab, or port forward **Direct** or **via Tailscale**, with clear blue Tailscale badges on tabs and footers.

### 5. Dual-Pane SFTP Workspace (Power Edition)
- **First-Class SFTP Tabs** — browse Local ↔ Remote or stream files directly Remote ↔ Remote via persistent `ssh2` sessions with `ProxyJump`, Tailscale SOCKS5, `~/.ssh/known_hosts` trust flow, drag-and-drop (including Finder/Explorer drops), `chmod`, and live transfer queue.
- **Edit in Local Editor with Auto-Upload** — open remote text/config files in **VS Code, Cursor, Zed, or your OS default app**; DockTerm watches the temp file and streams every `⌘S` save straight back over SFTP with a live sync status bar.
- **Inline Monaco Editor** — edit remote text/config files up to 5 MB right inside DockTerm.
- **Terminal ↔ SFTP Folder Sync** — open SFTP from any terminal to land in its current remote `pwd`, or click **SSH Here** from any SFTP folder to open an SSH terminal right inside that directory.
- **Folder Diff & Incremental Sync** — compare left and right directories (`Only Left`, `Only Right`, `Modified`, `Identical`) and sync only selected changes in either direction.

### 6. Fleet Health Dashboard, Persistent Multi-Host Logs & Containers/Pods
- **Fleet Health Dashboard** — probe up to 36 SSH hosts concurrently over SSH ControlMaster or Tailscale in a dense, sortable **Ops Table** (or **Cards** view) with live CPU load, RAM, Swap, Root Disk GB, Kernel/Arch, Uptime, Docker container counts, status filters (`Online`, `Attention`, `Offline`), and a right-edge **Host Inspector Drawer** with single-host re-probe and one-click SSH/SFTP/Logs/Cursor/VS Code actions.
- **Persistent Multi-Host Log Streamer** — stream live logs from **`systemd`**, **Docker**, **Files** (with wildcard globs like `laravel*` & directory auto-tailing), **Apache**, **Laravel**, and **PM2** across multiple SSH hosts simultaneously. Each started stream opens in a **persistent top-bar tab** so it stays live while you work elsewhere, remembers your previous selection, keeps a clickable **Recent Log Streams** history, and supports **Unified Timeline vs Split-by-Host Columns**, buffered Pause (`Jump to live`), regex highlighting, per-host mute/solo, and a JSON pretty-printing line inspector.
- **Local & Remote Containers + Kubernetes Pods (with FTP File Browser)** — manage **Local Docker**, **Remote SSH Docker** (over SSH or Tailscale), and **Kubernetes Pods** in a unified grouped table (Compose stacks & K8s namespaces) with `Show stopped`, clickable `localhost:port ↗` links, **Shell (`exec`)**, **Follow Logs**, **Start/Stop/Restart**, a right-edge Inspector with inline logs preview & multi-container pod picker, and **Dual-Pane Container File Browsing (FTP/SFTP)** to upload, download, edit in Monaco, or open a shell right inside any container directory.
- **Smart Terminal Notifications & Watch Triggers** — configure custom regex watch triggers (with cooldown) and long-running background command completion notifications that jump straight to the matching tab on click.
- **Open in Cursor / VS Code Here** — official Remote-SSH and local folder launch from right-click menus across Hosts, SFTP, Terminals, and Fleet Health.
- **Settings Screen & Built-In Update Checker** — centralized Settings for appearance, themes, terminal/safety triggers, Tailscale, SSH config/keys, and quiet GitHub Releases update checks.

### 7. Parameterized Snippets, Multi-Host Runner & Zero-Agent Remote Ops
- **Parameterized Snippets (`~/.ssh/shippets`)** — use `{{service}}` or `{{lines:100}}` placeholders to prompt for values with live command preview before executing; stays out of typed command history.
- **Multi-Host Snippet Runner** — `⌘`-click or marquee-select multiple host cards (or click **Run on Hosts…** on any snippet) to execute commands across up to 40 hosts in parallel with per-host exit codes, timing, and stdout/stderr viewer.
- **Docker & Systemd Quick Inspector (`Ops`)** — inspect remote Docker containers and `systemd` units directly from the session footer with one-click **Logs**, **Exec Shell**, **Restart**, **Start**, and **Stop** (zero server agents required; reuses ControlMaster SSH multiplexing).
- **Procs, Ports, `pkill` & Telemetry** — live RX/TX rates, CPU/RAM/Disk/Public IP stats, process & listening port tables, and out-of-band `pkill` by PID or port (`sudo -n`).
- **Secret-Safe Command History** — 30-day searchable host/CWD history that automatically filters out password prompts and full-screen TUIs (`vim`, `htop`, `less`).

### 8. Local-First Security Architecture
- **Loopback-Only Authenticated Backend** — binds exclusively to `127.0.0.1` with strict `Host`/`Origin` validation and a per-launch `DOCKTERM_AUTH_TOKEN`.
- **OS-Keychain Encrypted Password Vault** — saved SSH passwords are encrypted at rest with **AES-256-GCM** backed by Electron `safeStorage` (macOS Keychain, Windows DPAPI, Linux libsecret).
- **ControlMaster Multiplexing & Ephemeral `0600` Identities** — background ops reuse active authenticated SSH sessions seamlessly, and key contents are isolated to ephemeral `0600` temp files cleaned up on exit.

---

## Feature Matrix

| Category | Capabilities |
| --- | --- |
| **Navigation & Hosts** | `⌘K` Command Palette, `~/.ssh/config` sync, Groups/Tags/Favorites, `PROD`/`STAGING`/`DEV` badges, Save & Connect, OS badges, Monaco config editor |
| **Tunnels & Keys** | Local (`-L`) / Remote (`-R`) / SOCKS5 (`-D`) port forwards + browser launch; SSH key inspector, Ed25519/RSA keygen, `chmod 0600` fix, `ssh-copy-id` |
| **Fleet Health** | Dense sortable Ops Table + Cards view, live CPU/RAM/Swap/Disk/Kernel/Docker telemetry, Right-Edge Host Inspector, single-host re-probe |
| **Live Logs** | Persistent log tabs, `systemd` / Docker / File (wildcards & dirs) / Apache / Laravel / PM2, Unified & Split columns, buffered Pause, JSON inspector, saved history |
| **Containers & Pods** | Local & Remote SSH Docker (Compose grouped) + Kubernetes Pods (namespace grouped), **Container FTP File Browser**, Shell, Logs preview, Start/Stop/Restart, clickable ports |
| **SFTP & Editors** | First-class SFTP tabs (SSH & Docker containers), Auto-Upload Local Editor, Inline Monaco, Folder Diff & Sync, SSH/Shell Here, Open in Cursor / VS Code |
| **Terminal & Safety** | `⌘F` scrollback search, Smart Reconnect, Broadcast Input, Multiline & Prod Danger Paste Guard, Watch Triggers & completion alerts, Markdown transcript export |
| **Snippets & History** | `~/.ssh/shippets` with `{{var:default}}` parameters, Multi-Host Parallel Runner, 30-day searchable history with password/TUI filtering |
| **Remote Ops** | Docker & Systemd Inspector (Logs/Shell/Restart/Stop), CPU/RAM/Disk/Public IP stats, Procs/Ports explorer, `pkill` by PID or port |
| **Security** | `127.0.0.1` + per-launch auth token, `Host`/`Origin` guards, OS-keychain AES-256-GCM password vault, ControlMaster multiplexing |
| **Desktop** | macOS (arm64/x64, Developer ID notarized), Windows (x64/arm64), Linux (x64/arm64) — slim Electron embedded Node runtime (~88 MB `.dmg`), built-in Update Checker |

---

## Download & Install

Grab the latest prebuilt installer from **[GitHub Releases](https://github.com/bewithdhanu/dockterm/releases/latest)**:

| Platform | Architecture | Artifact |
| --- | --- | --- |
| **macOS** | Apple Silicon (`arm64`) / Intel (`x64`) | `.dmg` / `.zip` |
| **Windows** | `x64` / `arm64` | NSIS `.exe` installer |
| **Linux** | `x64` / `arm64` | `.AppImage` |

### macOS First Launch (Ad-Hoc Signed Releases)
Community macOS releases are ad-hoc signed. On first launch, macOS Gatekeeper may show a warning — do **not** click *Move to Trash*:
1. Open **System Settings → Privacy & Security**
2. Click **Open Anyway** next to **DockTerm**

Details: [docs/macos-signing.md](./docs/macos-signing.md).

### Open Any Folder from Finder (macOS)
1. Open DockTerm → **DockTerm → Install Finder Menu Items…**
2. Right-click any folder in Finder → **Quick Actions / Services** → **New DockTerm Tab at Folder** or **New DockTerm at Folder**.

```bash
open -na DockTerm.app --args --new-tab "/path/to/folder"
open -na DockTerm.app --args --new-window "/path/to/folder"
open "dockterm://new-tab?path=/path/to/folder"
open "dockterm://new-window?path=/path/to/folder"
```

---

## Development Quick Start

Requires **Node.js 20–24** for local development. Packaged desktop apps run the backend directly on Electron's embedded Node v22 runtime (`ELECTRON_RUN_AS_NODE=1`) — no duplicate Node binary required.

```bash
git clone https://github.com/bewithdhanu/dockterm.git
cd dockterm
npm install

npm run dev          # Vite frontend (http://localhost:5173) + Express/WS backend
npm run desktop      # Build client and launch Electron
npm run dist:dir     # Package an unpacked app for your current OS/arch
```

| Script | Purpose |
| --- | --- |
| `npm run dev` | Run Vite dev server + Express/WebSocket backend concurrently |
| `npm run build` | Build production React bundle into `client/dist/` |
| `npm run desktop` | Build UI and launch Electron desktop app |
| `npm run dist:mac` / `dist:win` / `dist:linux` | Build platform installers |
| `node scripts/capture-demo-shots.mjs` | Regenerate real Retina demo screenshots using 100% synthetic data |

---

## Configuration & Local Data

| Path | Purpose |
| --- | --- |
| `~/.ssh/config` | SSH hosts (read/write, atomic save with rolling backups) |
| `~/.ssh/shippets` | Command snippets (JSON array, supports `{{var:default}}` parameters) |
| `~/.ssh/known_hosts` | Host key verification for SSH & SFTP |
| `~/.config/dockterm/host-meta.json` | Host groups, tags, favorites, and environment badges (`0600`) |
| `~/.config/dockterm/tunnels.json` | Saved SSH port forwarding presets (`0600`) |
| `~/.config/dockterm/host-passwords.json` | AES-256-GCM encrypted saved SSH passwords (`0600`) |
| `~/.config/dockterm/tailscale/` | Isolated app-only Tailscale state & exit node preference (`0700`) |
| `~/Library/Logs/DockTerm/` (macOS) | Desktop startup & backend logs |

---

## Documentation & Support

- **[Feature & Architecture Guide](./docs/features.md)** — Deep dive into every feature, shortcut, and security mechanism.
- **[macOS Signing & Notarization](./docs/macos-signing.md)** — Ad-hoc vs Developer ID signing and GitHub Actions CI setup.
- **[Demo Screenshot Generator](./docs/mockups/README.md)** — How real app screenshots are captured safely without touching personal `~/.ssh` data.
- **[Product Landing Page](https://bewithdhanu.github.io/dockterm/)** — Live GitHub Pages site (`docs/index.html`).

DockTerm is free and open-source under the [MIT License](./LICENSE). Support development on [Ko-fi](https://ko-fi.com/bewithdhanu).
