# DockTerm Feature & Architecture Guide

DockTerm is a standalone, local-first SSH, Dual-Pane SFTP, Port Forwarding, and App-Isolated Tailscale desktop workspace for macOS, Windows, and Linux.

---

## 1. Fast Navigation & Host Organization

### Global Command Palette (`⌘K` / `Ctrl+K`)
Press **`⌘K`** (macOS) or **`Ctrl+K`** (Windows/Linux) from anywhere in DockTerm to fuzzy-search:
- **SSH Hosts**: `Enter` connects via SSH · `⇧Enter` connects via Tailscale · `⌥Enter` opens Dual-Pane SFTP · `⇧⌥Enter` opens SFTP via Tailscale
- **Snippets**: Run any snippet into the active terminal (triggers parameter modal when `{{variables}}` are present)
- **Open Tabs**: Jump immediately to any terminal, SFTP, or config tab
- **Port Forwards (Tunnels)**: Start or stop any saved tunnel
- **Tailscale Exit Nodes**: Switch active exit node or return to Tailnet Direct
- **Quick Actions**: New Host, New Local Terminal, SFTP, Fleet Health, Live Logs, Containers & Pods, Port Forwards, SSH Key Manager, Settings, Edit `~/.ssh/config`

### Groups, Tags, Favorites & Environment Badges
Host organization metadata is stored locally in `~/.config/dockterm/host-meta.json` (`0600`) without cluttering your OpenSSH `~/.ssh/config`:
- **Favorites**: Pin important hosts to the top of the Hosts grid, left Session rail, and Command Palette.
- **Groups & `#tags`**: Organize hosts into logical groups (`Production`, `Edge`, `Web Apps`, `Client A`, `Homelab`) and filter with one click from the top filter pill bar.
- **Environment Color Coding**: Assign `Production` (red), `Staging` (amber), or `Development` (green) to display subtle color accents on host cards, left-rail entries, active tabs, and terminal top borders.

### Native `~/.ssh/config` Sync
- Reads and writes `~/.ssh/config` atomically with rolling backups (keeps the latest 5 `.bak` files).
- Supports `Host`, `HostName`, `User`, `Port`, `IdentityFile`, `ProxyJump`, and `Include`.
- Edit/Create panel provides **Save** and **Save and Connect** (both auto-close on completion), native key picker + preview, and a full **Monaco raw config editor**.
- Hovering any host card or left-rail row reveals the separated two-button vertical rail: **Tailscale SSH** on top, and a dropdown (`SFTP`, `SFTP (Tailscale)`, `Pin/Unpin`, `Run Snippet`, `Edit`, `Duplicate`, `Delete`) below.

---

## 2. Visual SSH Port Forwarding (Tunnels)

Open **Tunnels** from the left navigation rail (shows a live green badge with your active tunnel count):
- **Local Forward (`-L`)**: Access a remote service locally (e.g., `127.0.0.1:15432 → db-primary → 127.0.0.1:5432` or internal Grafana on `:8080`).
- **Remote Forward (`-R`)**: Expose a local development port on a remote server.
- **Dynamic SOCKS5 (`-D`)**: Spin up a local SOCKS5 proxy over any SSH bastion.
- Presets persist in `~/.config/dockterm/tunnels.json` (`0600`), reuse active ControlMaster sockets or Tailscale routing, enable `ServerAliveInterval=30` keepalives, show live status (`active` / `starting` / `error` / `stopped`) over WebSocket, copy the equivalent `ssh -N ...` CLI command, and offer a one-click **Open** browser button for local HTTP forwards.

---

## 3. Built-In SSH Key Manager

Open **Keys** from the left navigation rail:
- Lists all key pairs in `~/.ssh` with algorithm, key length, **SHA256 fingerprint** (`ssh-keygen -lf`), comment, and file permissions.
- Automatically flags private keys with overly broad permissions (e.g., `0644`) and provides a one-click **Fix 0600** button.
- **Generate Key**: Create new **Ed25519** or **RSA 4096-bit** key pairs with optional comment and passphrase.
- **Deploy (`ssh-copy-id`)**: Idempotently append a public key to remote `~/.ssh/authorized_keys` (over Direct SSH or Tailscale) without duplicating existing entries.

---

## 4. Terminal Ergonomics & Production Safety Guardrails

### Multiline Paste Preview & Danger Command Guard
- Intercepts terminal pastes containing multiple lines or trailing newlines so accidental newlines don't execute half a script prematurely.
- Detects destructive patterns (`rm -rf`, `DROP TABLE`, `DROP DATABASE`, `TRUNCATE`, `mkfs`, `dd if=`, `shutdown`, `reboot`, `systemctl stop`, `chmod -R 777 /`) — especially on hosts tagged **`Production`** — and prompts with a clear warning, an editable preview box, **Paste without trailing Enter**, and **Send anyway** / **Cancel**.

### In-Terminal Scrollback Search (`⌘F` / `Ctrl+Shift+F`)
- Powered by `@xterm/addon-search`.
- Supports live highlighted matches, match index (`3/12`), Case-Sensitive (`Aa`), Regex (`.*`), and `Enter` / `⇧Enter` navigation.

### Smart Reconnect & Keepalives
- All SSH PTY sessions configure `-o ServerAliveInterval=30 -o ServerAliveCountMax=3`.
- Typing `exit` (`exitCode === 0`) closes the tab cleanly as expected; unexpected drops (laptop sleep, Wi-Fi switch, broken pipe) keep your terminal and scrollback open with an inline **Reconnect** banner that restores the session in-place.

### Broadcast Input across Split Panes
- Drag tabs to split horizontally or vertically (up to 3–4 panes).
- Multi-pane tabs show a **Broadcast Input** toggle bar: when ON (highlighted in amber across all panes), typing, pasting, or running a snippet sends input simultaneously to every active pane in that split.

### Smart Terminal Notifications & Watch Triggers
- Configure custom regex watch triggers (e.g., `OOMKilled`, `deploy complete`, `FATAL`) with automatic cooldown and long-running background command completion notifications in **Settings → Terminal & Safety**.
- Clicking a desktop notification immediately focuses the tab that triggered it.

### Open in Cursor & VS Code Here
- Right-click any host, SFTP folder, terminal pane, or Fleet host to launch **Cursor** or **VS Code** directly via official Remote-SSH (`--folder-uri vscode-remote://ssh-remote+<alias><path>`) or local folder CLI.

### Session Transcript Export
- Click the **Download** button in any terminal footer to save the clean terminal buffer as a Markdown (`.md`) transcript with host metadata and timestamp.

---

## 5. App-Isolated Tailscale & Exit Nodes

- Runs an isolated userspace `tailscaled --tun=userspace-networking` with its own state directory (`~/.config/dockterm/tailscale/`), Unix socket, and localhost SOCKS5/HTTP proxies.
- Zero modifications to your OS routing tables or system VPN.
- Per-session immutable routing: run Direct and Tailscale tabs/tunnels/SFTP sessions side by side in the same window.

---

## 6. Dual-Pane SFTP Workspace

- **First-Class SFTP Tabs**: Built on persistent `ssh2` sessions with `ProxyJump` multi-hop chaining, Tailscale SOCKS5 tunneling, `~/.ssh/known_hosts` verification/trust prompt, drag-and-drop (including Finder/Explorer drops), `chmod`, and a live WebSocket transfer queue.
- **Edit in Local Editor (Auto-Upload on Save)**: Open remote text/config files in **VS Code, Cursor, Zed, or your OS default editor**; DockTerm watches the `0600` temp file and streams every save straight back over SFTP while displaying a live **Auto-Sync Local Edits** status bar.
- **Inline Monaco Editor**: Edit remote text/config files up to 5 MB right inside DockTerm.
- **Terminal ↔ SFTP Folder Sync**: Clicking **SFTP** from a terminal opens directly in the terminal's current remote `pwd`; clicking **SSH Here** in SFTP (or right-clicking any remote folder) opens an SSH terminal already `cd`'d into that folder.
- **Folder Diff & Incremental Sync**: Click **Diff & Sync** to compare Left vs Right folders (Local ↔ Remote or Remote ↔ Remote), filter by status (`Only Left`, `Only Right`, `Modified`, `Identical`), and sync only selected changes in either direction.

---

## 7. Parameterized Snippets, Multi-Host Runner & Remote Ops

### Parameterized Snippets (`~/.ssh/shippets`)
- Include `{{var}}` or `{{var:default}}` placeholders (e.g., `journalctl -u {{service:cloud-api}} -n {{lines:100}} -f`).
- Running a parameterized snippet opens a clean modal prefilled with defaults and a live rendered preview before execution.

### Multi-Host Parallel Snippet Runner
- `⌘`-click or marquee-select multiple host cards in the Hosts grid and click **Run Snippet (N)** — or click **Run on Hosts…** from any snippet detail panel.
- Executes in parallel across up to 40 hosts (concurrency 6, optional Tailscale toggle) and displays per-host pass/fail status, exit code, duration, and copyable stdout/stderr.

### Zero-Agent Remote Ops Inspector (`Ops`, `Procs`, `pkill`, `Stats`)
- **Ops (Docker & Systemd)**: List remote Docker containers and `systemd` services over ControlMaster-multiplexed SSH with one-click **Logs**, **Exec Shell** (`docker exec -it`), **Restart**, **Start**, and **Stop** (`sudo -n` aware).
- **Procs & Ports**: Inspect top CPU/RAM processes and listening TCP/UDP ports, and terminate processes by PID or port out-of-band.
- **Stats**: Remote OS, architecture, CPU %, RAM, disk capacity, and egress public IP (respecting each session's Direct vs Tailscale route).

---

## 8. Fleet Health Dashboard

Open **Fleet** from the left navigation rail:
- **Dense Ops Table & Bento Cards**: Sort by severity (offline & high-utilization hosts pinned to top), alias, CPU, RAM, Disk, latency, or uptime; switch between Table and Cards layouts anytime.
- **Flexible Scope & Selection**: Filter by All, Favorites, `PROD`/`STAGING`/`DEV`, or custom Groups, select specific hosts with checkboxes, and probe up to 36 hosts concurrently via SSH ControlMaster or Tailscale with optional auto-refresh (`15s` / `30s` / `60s`).
- **Right-Edge Host Inspector Drawer**: Click any row for full telemetry (1/5/15m load averages, CPU cores, Memory & Swap, Root Disk GB, Kernel/Arch, Docker running count, SSH latency), single-host re-probe, and one-click SSH, SFTP, Logs, Cursor, and VS Code launch.

---

## 9. Persistent Multi-Host Live Log Streamer

Open **Logs** from the left navigation rail:
- **6 Built-In Log Sources**:
  - **`systemd`** (`journalctl -f` all units or specific unit)
  - **`Docker`** (`docker logs -f --timestamps`)
  - **`File`** (exact path, wildcard globs like `laravel*.log`, or directory auto-tailing of the newest matching files)
  - **`Apache`** (auto-detects `/var/log/apache2` & `/var/log/httpd` error/access logs or custom paths)
  - **`Laravel`** (auto-detects `storage/logs` and daily rotated `laravel*.log` / `error*.log` / worker logs)
  - **`PM2`** (resolves `pm2` across nvm/volta/fnm/homebrew paths with ANSI stripping and automatic `~/.pm2/logs` fallback)
- **Persistent Stream Tabs**: Starting a stream promotes it into its own top-bar tab (`<host> · <source>:<target>`) so it keeps streaming in the background while you navigate elsewhere in DockTerm.
- **Saved Selection & Stream History**: Automatically remembers your previous host/source/target selection and maintains a clickable **Recent Log Streams** history (click any entry to immediately open and start streaming in a new tab).
- **Pro-Grade Log Canvas**: Collapsible searchable host rail (handles 80+ hosts) with per-host color badges & Mute/Solo eye toggles, **Unified Timeline | Split-by-Host Columns** toggle, buffered Pause (`Jump to live (+N new)` without dropping lines), regex match highlighting, line-wrap & timestamp toggles, click-to-inspect **JSON pretty-printer**, and `.log` export.

---

## 10. Local & Remote Containers + Kubernetes Pods (with FTP File Browser)

Open **Containers** from the left navigation rail:
- **Local & Remote SSH Docker**: Switch the target dropdown between **Local Machine** and any SSH host (with optional Tailscale routing) to inspect and manage Docker containers running locally or on remote Linux servers.
- **Unified Grouped Table**: Docker containers are grouped by Compose project (`Compose · <stack>` / `Standalone`) with a `Show stopped` toggle and clickable `localhost:port ↗` pills; Kubernetes pods are grouped by namespace with **Context** and **Namespace** selectors.
- **Dual-Pane Container File Browser (FTP/SFTP)**: Click the folder icon (**Browse Files**) on any running Docker container (or select the **Docker** tab inside any SFTP pane) to open DockTerm's full dual-pane file manager inside the container's `WORKDIR` — supporting upload/download of files & folders, inline Monaco editing, Auto-Sync Local Editor, `chmod`, rename, recursive delete, Folder Diff, and **Shell Here** (`docker exec -it -w <cwd>`).
- **Right-Edge Inspector & Quick Actions**: One-click **Shell**, **Browse Files**, **Follow Logs**, **Start/Stop/Restart**, multi-container pod picker for K8s sidecars, and an embedded **Recent Logs** preview right in the inspector.

---

## 11. Settings & Built-In Update Checker

- Centralized **Settings** screen (`⌘,` / `Ctrl+,`) covering Appearance & Themes, Terminal & Safety (paste guard, watch triggers, notifications), Tailscale, SSH Config & Keys, and About / Updates.
- Quiet startup check against GitHub Releases surfaces a subtle indicator on Settings when a newer release is available, with manual re-check anytime.

---

## 12. Security Architecture

1. **Loopback-only backend**: Express + WebSocket binds strictly to `127.0.0.1` on an ephemeral port.
2. **Per-launch authentication**: Electron generates a random `DOCKTERM_AUTH_TOKEN` per launch and enforces strict loopback `Host` and `Origin` checks on `/api/*` and `/ws`.
3. **OS-keychain encrypted password vault**: Saved SSH passwords are encrypted with **AES-256-GCM** using Electron `safeStorage` (macOS Keychain, Windows DPAPI, Linux libsecret).
4. **ControlMaster multiplexing & ephemeral `0600` identities**: Background probes multiplex over active SSH sessions cleanly, and temporary key files are scoped strictly to session lifetime.
5. **100% Local-First**: Zero telemetry, zero cloud accounts, zero vendor lock-in.
