# Real Demo Screenshot Generator

Marketing and README screenshots (`docs/assets/shot-*.jpg`) are captured directly from the **real built DockTerm frontend** (`client/dist/`) backed by an isolated, in-memory synthetic demo server (`scripts/capture-demo-shots.mjs`).

## Privacy Guarantee

Running the capture script **never reads any real machine or work data**:
- Does **not** read `~/.ssh/config`, `~/.ssh/shippets`, `~/.ssh/known_hosts`, or `~/.config/dockterm`
- Does **not** connect to real SSH hosts or your real Tailscale tailnet
- Uses only synthetic RFC 5737 / RFC 6598 IP addresses (`198.51.100.*`, `203.0.113.*`, `192.0.2.*`, `100.64.*`) and fictional hosts, files, snippets, tunnels, keys, containers, and terminal output

## Regenerating Screenshots

1. Build the frontend if you changed any UI code:
   ```bash
   npm run build
   ```
2. Run the capture script (uses headless Google Chrome / Chromium at 2× Retina scale and verifies zero browser runtime errors):
   ```bash
   node scripts/capture-demo-shots.mjs
   ```

This updates:
- `docs/assets/shot-hosts.jpg` — Hosts grid with Groups/Favorites/Env filter pills, `PROD`/`STAGING`/`DEV` badges, `⌘K` shortcut, hover 2-button vertical rail, and open action dropdown
- `docs/assets/shot-session.jpg` — Multi-tab SSH session with Tailscale badge, `PROD` accent, colored xterm.js output, parameterized Snippets drawer, and Ops footer
- `docs/assets/shot-ops.jpg` — Live SSH session with the Docker & Systemd **Ops** drawer open
- `docs/assets/shot-palette.jpg` — Global **`⌘K` Command Palette** floating over a live workspace
- `docs/assets/shot-tunnels.jpg` — Visual **Port Forwards (Tunnels)** view with active Local (`-L`), Remote (`-R`), and SOCKS5 (`-D`) tunnels
- `docs/assets/shot-sftp.jpg` — Dual-pane SFTP workspace tab with Auto-Sync Local Edits bar, **Diff & Sync**, **SSH Here**, and live Transfers queue
- `docs/assets/shot-tailscale.jpg` — Top-bar App-Only Tailscale & Exit Node popover over a live session
