<p align="center">
  <img src="docs/assets/icon-512.png" alt="DockTerm icon" width="84" height="84" />
</p>

<h1 align="center">DockTerm</h1>

<p align="center">
  <strong>Modern SSH, Dual-Pane SFTP &amp; App-Isolated Tailscale workspace for macOS, Windows, and Linux.</strong><br />
  Manage <code>~/.ssh/config</code> hosts, route individual sessions through Tailscale exit nodes, transfer &amp; edit remote files over SFTP, replay snippets, inspect remote processes, and split panes — all in one fast desktop app.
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
  <img src="docs/assets/shot-session.jpg" alt="DockTerm multi-tab SSH workspace with Tailscale badge, Snippets drawer, and remote Ops footer" width="960" />
</p>

<p align="center">
  <em>Real screenshots captured from DockTerm using synthetic demo hosts and data.</em>
</p>

---

## Visual Tour

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/shot-hosts.jpg" alt="DockTerm Hosts view with hover action rail and dropdown" />
      <p align="center"><strong>SSH Hosts &amp; Quick Actions</strong><br /><sub>OS badges, synced sorting, and hover-only Tailscale &amp; SFTP/Edit/Delete rail.</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/shot-sftp.jpg" alt="DockTerm Dual-Pane SFTP workspace with live transfer queue" />
      <p align="center"><strong>Dual-Pane SFTP Workspace</strong><br /><sub>First-class SFTP tabs, streaming transfers, drag-and-drop, chmod, and Monaco remote editing.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/shot-tailscale.jpg" alt="DockTerm App-Only Tailscale and Exit Node switcher" />
      <p align="center"><strong>App-Isolated Tailscale &amp; Exit Nodes</strong><br /><sub>Userspace Tailscale scoped strictly to DockTerm — zero system VPN changes.</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/shot-session.jpg" alt="DockTerm Multi-Tab SSH session with Snippets and Ops footer" />
      <p align="center"><strong>Multi-Tab Terminal, Snippets &amp; Ops</strong><br /><sub>Per-tab Tailscale indicators, one-click snippets, and remote stats/procs/pkill tools.</sub></p>
    </td>
  </tr>
</table>

---

## Everything Included

### 1. Custom SSH Hosts & `~/.ssh/config` Sync
- **Native OpenSSH config integration** — reads and writes `~/.ssh/config` directly (`Host`, `HostName`, `User`, `Port`, `IdentityFile`, `ProxyJump`, `Include`, and custom options) with atomic writes and automatic rolling backups.
- **Fast Host Editor** — add, edit, or duplicate hosts with a native identity-file picker, public/private key preview, encrypted saved password support, and both **Save** and **Save and Connect** actions.
- **Hover-Only Action Strip** — hovering any host card or left-rail entry smoothly reveals a separated two-button vertical rail: **Tailscale SSH connect** on top and a **quick-action dropdown** (`SFTP`, `SFTP (Tailscale)`, `Edit`, `Duplicate`, `Delete`) below.
- **Consistent Sorting & OS Badges** — auto-detects remote OS (Ubuntu, Debian, Rocky, Alpine, Fedora, Arch, RHEL, Amazon Linux, macOS, Raspberry Pi, and more) and keeps host sort order synced across the Hosts grid, Session left sidebar, and SFTP host picker.
- **Full Monaco Config Editor** — open raw `~/.ssh/config` in a syntax-highlighted Monaco editor whenever you want direct OpenSSH control.

### 2. App-Isolated Tailscale & Exit Nodes
- **Strictly App-Scoped** — runs an isolated userspace `tailscaled --tun=userspace-networking` with its own state directory and localhost SOCKS5/HTTP proxies. Your OS routing table, system VPN, and other apps are never touched.
- **Per-Session Routing Control** — choose **Direct** or **via Tailscale** when launching any SSH session, local terminal, or SFTP tab. Routing is immutable per session so you can run direct and exit-node tabs side by side in the same window.
- **One-Click Exit Node Switching** — toggle Tailscale, sign in via browser or auth key, view your tailnet & `100.x` node IP, and switch exit nodes straight from the top bar.
- **Visual Indicators** — Tailscale-routed SSH and SFTP tabs carry a Tailscale badge, subtle blue accent border, and footer pill so you always know which sessions are tunneled.

### 3. Dual-Pane SFTP Workspace
- **First-Class SFTP Tabs** — open multiple concurrent SFTP sessions as tabs right next to your SSH terminals (with duplicate, rename, `⇧⌘T` reopen, and automatic cleanup on tab close).
- **Local ↔ Remote & Remote ↔ Remote** — browse your local machine alongside any SSH host, or connect two different remote servers side by side and stream files straight between them.
- **Full SSH Compatibility** — powered by persistent `ssh2` sessions supporting `ProxyJump` multi-hop chains, Tailscale SOCKS5 tunneling, `~/.ssh/known_hosts` verification/trust prompts, SSH agent, key passphrases, and saved passwords.
- **Streaming Transfers & Live Queue** — drag and drop files or folders between panes (or straight from Finder/Explorer) with a collapsible Transfers queue showing live speed, byte progress, and per-transfer cancellation.
- **Remote File Tools & Inline Monaco Editor** — create files/folders, rename, delete, inspect/edit octal & checkbox `chmod` permissions, and open remote text/config files up to 5 MB in an inline **Monaco editor** with direct save-back.

### 4. Snippets & Searchable Command History
- **Named Snippets (`~/.ssh/shippets`)** — save frequently used deploy/debug commands as plain JSON, filter them in the collapsible right drawer, and replay into the active terminal with one click (snippet runs stay out of typed history).
- **Host-Aware Command History** — keeps typed commands with host alias, working directory, and timestamp for instant search, inspection, copy, or re-run.
- **Smart Secret Redaction** — automatically skips password prompts and full-screen interactive TUIs (`vim`, `htop`, `less`, etc.) so sensitive input never lands in command history.

### 5. Multi-Tab Workspace, Split Panes & Themes
- **Flexible Splits** — drag any terminal tab onto the right or bottom edge of another tab to create side-by-side or stacked split panes (up to 4 panes per tab) for comparing prod, staging, and bastion logs live.
- **Appearance & Terminal Themes** — Light, Dark, and System app themes plus multiple built-in xterm.js color palettes saved per connection, clickable URLs, and session restore across restarts.

### 6. Built-In Remote Ops Tools
- **Live Session Footer** — shows connection status, Tailscale badge, live RX/TX throughput, and one-click access to **SFTP**, **Files**, **Procs**, **pkill**, and **Stats**.
- **Remote System Telemetry** — view remote OS, CPU usage, RAM, disk capacity, and egress public IP (respecting each session's Direct vs Tailscale route).
- **Processes, Listening Ports & `pkill`** — inspect running processes and open TCP/UDP ports, and terminate processes by PID or port out-of-band (with passwordless `sudo -n` support when permitted).

### 7. Local-First Security Architecture
- **Loopback-Only Authenticated Backend** — the bundled Express/WebSocket server binds to `127.0.0.1` only, enforces strict `Host` and `Origin` checks, and authenticates every API/WebSocket request with a per-launch `DOCKTERM_AUTH_TOKEN`.
- **Encrypted Password Vault** — saved SSH passwords are encrypted at rest with **AES-256-GCM** using a key protected by the OS keychain via Electron `safeStorage` (Keychain on macOS, DPAPI on Windows, libsecret on Linux).
- **Safe Session Identity Handling** — private keys are materialized to `0600` ephemeral files scoped to the session lifetime so OpenSSH never rejects permissions, and cleaned up immediately on exit.

---

## Feature Matrix

| Category | Capabilities |
| --- | --- |
| **SSH Hosts** | `~/.ssh/config` read/write, `Include` & `ProxyJump`, Save & Connect, OS badges, hover 2-button rail, Monaco raw editor |
| **Tailscale** | App-isolated userspace `tailscaled`, SOCKS5/HTTP local proxies, exit node switcher, per-session Direct vs Tailscale routing |
| **SFTP** | First-class SFTP tabs, dual-pane Local↔Remote & Remote↔Remote, streaming transfers, drag-and-drop, `chmod`, inline Monaco editor |
| **Snippets** | Named commands in `~/.ssh/shippets`, searchable right drawer, one-click run into active pane |
| **History** | Searchable 30-day host/CWD command log, detail pane, re-run/copy, password & TUI prompt filtering |
| **Terminal** | Multi-tab xterm.js, drag-to-split panes, clickable links, Light/Dark/System UI, per-host color themes |
| **Remote Ops** | CPU/RAM/Disk/Public IP stats, process & port explorer, out-of-band `pkill` by PID or port (`sudo -n`) |
| **Security** | `127.0.0.1` + per-launch auth token, `Host`/`Origin` guards, OS-keychain AES-256-GCM password encryption |
| **Desktop** | macOS (arm64/x64), Windows (x64), Linux (x64/arm64) — bundled Node runtime, Finder Quick Actions & `dockterm://` URLs |

---

## Download & Install

Grab the latest prebuilt installer from **[GitHub Releases](https://github.com/bewithdhanu/dockterm/releases/latest)**:

| Platform | Architecture | Artifact |
| --- | --- | --- |
| **macOS** | Apple Silicon (`arm64`) | `.dmg` / `.zip` |
| **macOS** | Intel (`x64`) | `.dmg` / `.zip` |
| **Windows** | `x64` | NSIS `.exe` installer |
| **Linux** | `x64` / `arm64` | `.AppImage` |

### macOS First Launch (Ad-Hoc Signed Releases)
Community macOS releases are ad-hoc signed. On first launch, macOS Gatekeeper may show a warning — do **not** click *Move to Trash*:
1. Open **System Settings → Privacy & Security**
2. Click **Open Anyway** next to **DockTerm**

For full Developer ID signing and notarization instructions, see [docs/macos-signing.md](./docs/macos-signing.md).

### Open Any Folder from Finder (macOS)
1. In DockTerm, click **DockTerm → Install Finder Menu Items…** (installs Quick Actions into `~/Library/Services`).
2. Right-click any folder in Finder → **Quick Actions / Services**:
   - **New DockTerm Tab at Folder** — opens a local shell tab in your existing DockTerm window.
   - **New DockTerm at Folder** — opens a fresh DockTerm window at that folder.

CLI and URL scheme equivalents:

```bash
open -na DockTerm.app --args --new-tab "/path/to/folder"
open -na DockTerm.app --args --new-window "/path/to/folder"
open "dockterm://new-tab?path=/path/to/folder"
open "dockterm://new-window?path=/path/to/folder"
```

### App-Isolated Tailscale Prerequisite
To enable the top-bar **Tailscale** switcher, install the `tailscale` / `tailscaled` CLI binaries on your system (e.g. `brew install tailscale` on macOS, or via your Linux package manager / Tailscale Windows installer). You do **not** need to run the system Tailscale daemon — DockTerm launches and manages its own isolated userspace instance automatically.

---

## Development Quick Start

Requires **Node.js 20–24** for local development. Packaged desktop apps bundle their own Node runtime.

```bash
git clone https://github.com/bewithdhanu/dockterm.git
cd dockterm
npm install

npm run dev          # Vite frontend (http://localhost:5173) + Express/WS backend
npm run desktop      # Build client, ensure bundled Node runtime, launch Electron
npm run dist:dir     # Package an unpacked app for your current OS/arch
```

### Scripts Reference

| Script | Purpose |
| --- | --- |
| `npm run dev` | Run Vite dev server + Express/WebSocket backend concurrently |
| `npm run build` | Build production React bundle into `client/dist/` |
| `npm run desktop` | Build UI, fetch bundled Node runtime, and launch Electron |
| `npm run dist:mac` / `dist:win` / `dist:linux` | Build platform installers |
| `npm run runtime:node` | Fetch the official Node binary into `runtime/` |
| `node scripts/capture-demo-shots.mjs` | Regenerate real Retina demo screenshots using 100% synthetic data |

---

## Architecture

```text
DockTerm.app (Electron)
├── Main Process (electron/main.cjs)
│   ├── OS keychain password encryption key (safeStorage)
│   ├── Per-launch DOCKTERM_AUTH_TOKEN & loopback port binding
│   ├── Native menus, Finder Quick Actions, dockterm:// URLs
│   └── Child process supervisor for bundled Node backend
├── Renderer (client/ — React + Vite)
│   ├── xterm.js terminal panes (fit, serialize, web-links)
│   ├── Dual-pane SFTP workspace & live transfer queue
│   ├── Monaco Editor (~/.ssh/config + inline remote SFTP files)
│   └── App-only Tailscale control, Hosts, Snippets, History, Ops
└── Backend (server/ — Bundled Node + Express + ws)
    ├── node-pty local & SSH PTY sessions
    ├── ssh2 persistent SFTP sessions & streaming transfers
    ├── Isolated userspace tailscaled + SOCKS5/HTTP proxy controller
    └── ~/.ssh/config parser, AES-256-GCM password store, remote stats/procs
```

---

## Configuration & Local Data

| Path | Purpose |
| --- | --- |
| `~/.ssh/config` | SSH hosts (read/write, atomic save with rolling backups) |
| `~/.ssh/shippets` | Command snippets (JSON array) |
| `~/.ssh/known_hosts` | Host key verification for SSH & SFTP |
| `~/.config/dockterm/host-passwords.json` | AES-256-GCM encrypted saved SSH passwords (`0600`) |
| `~/.config/dockterm/tailscale/` | Isolated app-only Tailscale state & exit node preference (`0700`) |
| `~/Library/Logs/DockTerm/` (macOS) | Desktop startup & backend logs |

---

## Documentation

- **[Feature & Architecture Guide](./docs/features.md)** — Deep dive into SFTP, App-Isolated Tailscale, SSH config handling, and security internals.
- **[macOS Signing & Notarization](./docs/macos-signing.md)** — Ad-hoc vs Developer ID signing and GitHub Actions CI setup.
- **[Demo Screenshot Generator](./docs/mockups/README.md)** — How real app screenshots are captured safely without reading personal `~/.ssh` data.
- **[Product Landing Page](https://bewithdhanu.github.io/dockterm/)** — Live GitHub Pages site (`docs/index.html`).

---

## Contributing & Support

Issues and pull requests are welcome! For packaging changes, verify with `npm run dist:dir` on your platform before opening a PR.

DockTerm is free and open-source under the [MIT License](./LICENSE). If it saves you time every day, you can support development on [Ko-fi](https://ko-fi.com/bewithdhanu).
