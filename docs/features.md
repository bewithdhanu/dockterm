# DockTerm Feature & Architecture Guide

DockTerm combines an OpenSSH host manager, an **app-isolated Tailscale + exit node** layer, a **dual-pane SFTP workspace**, a **multi-tab split terminal**, **snippets**, **command history**, and **remote ops tools** into one fast Electron desktop app.

---

## 1. SSH Hosts & `~/.ssh/config`

DockTerm treats your real `~/.ssh/config` as the source of truth — no proprietary database or vendor lock-in.

- **Supported directives**: `Host`, `HostName`, `User`, `Port`, `IdentityFile`, `ProxyJump`, `Include` (read-only badge for multi-host or included blocks), and custom directives preserved on edit.
- **Atomic writes with rolling backups**: Every config change writes to a temporary file and atomically replaces `~/.ssh/config`, pruning old `~/.ssh/config.bak.*` files automatically (keeping the latest 5).
- **Host editor & Save / Save and Connect**:
  - Pick an `IdentityFile` natively and inspect key metadata right inside the panel.
  - Choose key-based or password authentication; saved passwords are stored encrypted (see [Security Architecture](#7-security-architecture)).
  - Click **Save** to store and close the panel, or **Save and Connect** to store, close, and immediately launch the SSH session.
- **Hover-only two-button action strip**:
  - Available on both the **Hosts grid** and the **Session left sidebar** host rail.
  - Hovering any host card reveals a separated vertical strip on the right:
    - **Top button**: Launch SSH to that host **via Tailscale**.
    - **Bottom button (dropdown)**: Open **SFTP**, **SFTP (Tailscale)**, **Edit**, **Duplicate**, or **Delete**.
- **Consistent sorting & OS badges**:
  - Sort by **Name A–Z**, **Name Z–A**, or **Recent**. Your chosen sort order stays synced across the Hosts view, Session left sidebar, and SFTP host picker.
  - Remote OS icons (Ubuntu, Debian, Rocky, Alpine, RHEL, Fedora, Arch, Amazon Linux, macOS, Windows, Raspberry Pi, etc.) are detected automatically and cached locally.
- **Monaco raw config editor**: Click **Config** anytime to inspect or edit `~/.ssh/config` directly with syntax highlighting.

---

## 2. App-Isolated Tailscale & Exit Nodes

Most VPN setups switch traffic for your entire laptop. DockTerm embeds a strictly **app-isolated** Tailscale mode instead:

- **Userspace daemon (`tailscaled --tun=userspace-networking`)**:
  - DockTerm launches its own isolated `tailscaled` process with a dedicated state directory (`~/.config/dockterm/tailscale/`), Unix socket, and ephemeral localhost **SOCKS5** and **HTTP** proxies.
  - Your system VPN, OS routing tables, and browser/work apps remain completely untouched.
- **Per-session immutable routing**:
  - Every SSH session, local terminal, and SFTP tab records whether it was launched **Direct** or **via Tailscale**.
  - Direct tabs continue bypassing Tailscale even while Tailscale and an exit node are active in the top bar.
  - Launch via Tailscale using the Tailscale icon on any host card, left-rail row, Connect button, Terminal button, tab bar `+` button, or SFTP dropdown.
- **Exit node management**:
  - Click the top-bar **Tailscale** pill to toggle Tailscale on/off, sign in via browser or auth key, view your tailnet name and `100.x` node IP, and switch between available exit nodes (or *None (Tailnet direct)*).
  - Exit node preference is persisted and re-applied automatically on app startup.
- **Clear visual distinction**:
  - Tailscale-routed SSH and SFTP tabs display a Tailscale icon, a subtle blue border accent, and a `Tailscale` badge in the session status bar.

---

## 3. Dual-Pane SFTP Workspace

DockTerm includes a full **persistent SFTP file manager** built on `ssh2` — no shelling out to `scp` or re-authenticating on every click.

- **First-class SFTP tabs**:
  - Open SFTP from any host dropdown (`SFTP` or `SFTP (Tailscale)`), from the left navigation rail, or from the **SFTP** button in any active SSH session footer.
  - Run multiple SFTP tabs simultaneously alongside SSH tabs; duplicate, rename, or reopen closed tabs (`⇧⌘T`). Closing an SFTP tab cleanly disconnects its underlying SSH/SFTP session.
- **Dual-pane workflows**:
  - **Local ↔ Remote**: Browse your local machine on the left and a remote SSH host on the right.
  - **Remote ↔ Remote**: Connect both panes to different remote SSH servers and stream files directly from one server to the other through DockTerm without writing temp files to disk.
- **Full SSH transport support**:
  - Multi-hop **`ProxyJump`** chaining.
  - **Tailscale SOCKS5** tunneling when launched via Tailscale.
  - **`~/.ssh/known_hosts`** verification with an interactive host-key trust prompt on first connect.
  - Key auth, encrypted key passphrases, SSH agent, and encrypted saved passwords.
- **Streaming transfers & live queue**:
  - Drag and drop files or directories between panes, drop files directly from macOS Finder / Windows Explorer, or click the transfer arrow button.
  - Live WebSocket-backed **Transfers** drawer displays speed (`MB/s`), transferred/total bytes, percentage bar, completed status, and per-transfer cancellation.
- **File operations & inline Monaco editor**:
  - Breadcrumb navigation, instant folder filtering, hidden-file toggle, new folder, new file, rename, recursive delete, and an octal + checkbox **`chmod`** dialog.
  - Double-click or edit remote text/config files (up to **5 MB**) in an inline **Monaco editor** and save straight back over SFTP.

---

## 4. Snippets & Command History

### Snippets (`~/.ssh/shippets`)
- Stored as a plain JSON array in `~/.ssh/shippets` (permissions `0600`) for easy backup or dotfiles sync.
- Manage snippets from the **Snippets** section or run them directly from the collapsible **right drawer** inside any active terminal session.
- Running a snippet sends the command to the focused pane without polluting typed command history.

### Searchable Command History
- Records typed commands for 30 days with host alias, working directory, and timestamp.
- Search by keyword, inspect full multiline commands in the detail panel, and click **Run** or **Copy**.
- Automatically suppresses password prompts and full-screen interactive TUIs (`vim`, `nano`, `less`, `htop`, etc.) so secrets and TUI keystrokes are never stored.

---

## 5. Multi-Tab Terminal, Split Panes & Themes

- **xterm.js PTYs** powered by `node-pty` with `xterm-256color` / `truecolor`, clickable web links, and automatic resize fitting.
- **Drag-to-split panes**: Drag a terminal tab onto the right or bottom edge of another tab to create side-by-side or stacked split panes (up to 4 panes per tab).
- **Session persistence**: Open tabs and split layouts can restore cleanly across app restarts.
- **Themes**: Switch the app UI between **Light**, **Dark**, and **System**, and customize terminal color palettes per connection.

---

## 6. Remote Ops Tools

Every active terminal session includes an interactive footer bar:
- **Status & throughput**: Live connection dot, host label, Tailscale pill (when tunneled), and real-time RX/TX rates.
- **Stats**: Remote OS, hostname, architecture, CPU %, RAM usage, disk capacity, and egress public IP (queried through the session's own Direct or Tailscale route, cached for 10 minutes).
- **Procs & Ports**: Inspect remote/local processes and listening TCP/UDP ports.
- **pkill**: Terminate a process by PID or listening port out-of-band (with passwordless `sudo -n` support when configured on the remote host).

---

## 7. Security Architecture

DockTerm is designed for local-only developer and production operations:

1. **Loopback-only server**: The bundled Express + WebSocket backend binds exclusively to `127.0.0.1` on an ephemeral port.
2. **Per-launch authentication**: Electron generates a random `DOCKTERM_AUTH_TOKEN` per launch and injects it via an `HttpOnly` cookie / header; every `/api/*` and `/ws` request requires a valid token plus strict loopback `Host` and `Origin` validation.
3. **OS-keychain encrypted password vault**: Saved SSH passwords are encrypted with **AES-256-GCM** using a master key protected by Electron `safeStorage` (macOS Keychain, Windows DPAPI, Linux libsecret) and stored in `~/.config/dockterm/host-passwords.json` with `0600` permissions.
4. **Ephemeral `0600` identity files**: When OpenSSH needs a key whose source permissions might be too broad (e.g. synced PEM files), DockTerm writes key contents to an ephemeral `0600` session file and deletes it immediately when the session exits.
5. **No telemetry, no cloud sync**: All hosts, keys, snippets, history, and Tailscale state stay strictly on your machine.
