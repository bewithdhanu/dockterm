# Real Demo Screenshot Generator

Marketing and README screenshots (`docs/assets/shot-*.jpg`) are captured directly from the **real built DockTerm frontend** (`client/dist/`) backed by an isolated, in-memory synthetic demo server (`scripts/capture-demo-shots.mjs`).

## Privacy Guarantee

Running the capture script **never reads any real machine or work data**:
- Does **not** read `~/.ssh/config`, `~/.ssh/shippets`, `~/.ssh/known_hosts`, or `~/.config/dockterm`
- Does **not** connect to real SSH hosts or your real Tailscale tailnet
- Uses only synthetic RFC 5737 / RFC 6598 IP addresses (`198.51.100.*`, `203.0.113.*`, `192.0.2.*`, `100.64.*`) and fictional hosts, files, snippets, and terminal output

## Regenerating Screenshots

1. Build the frontend if you changed any UI code:
   ```bash
   npm run build
   ```
2. Run the capture script (uses headless Google Chrome / Chromium at 2× Retina scale):
   ```bash
   node scripts/capture-demo-shots.mjs
   ```

This updates:
- `docs/assets/shot-hosts.jpg` — Hosts grid with OS badges, hover 2-button vertical rail, and open action dropdown
- `docs/assets/shot-session.jpg` — Multi-tab SSH session with Tailscale badge, colored xterm.js output, Snippets drawer, and Ops footer
- `docs/assets/shot-sftp.jpg` — Dual-pane SFTP workspace tab with live Transfers queue
- `docs/assets/shot-tailscale.jpg` — Top-bar App-Only Tailscale & Exit Node popover over a live session

> Note: `hosts.html` and `session.html` in this folder are legacy static mockups kept only for historical reference. All active marketing and README images are generated from the real app via `scripts/capture-demo-shots.mjs`.
