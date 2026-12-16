import { execFileWithInput, withSshBatchSession } from './sshSessionIdentity.js';

/**
 * Lightweight, POSIX-compatible single-shot remote probe script.
 * Outputs key=value lines for hostname, OS, kernel, arch, uptime, load, CPU cores/usage, RAM, swap, root disk, and Docker count.
 */
const PROBE_SCRIPT = `
HN=$(hostname 2>/dev/null || uname -n)
OS=$(. /etc/os-release 2>/dev/null && printf '%s' "$PRETTY_NAME" || uname -srm)
KERN=$(uname -r 2>/dev/null || echo "")
ARCH=$(uname -m 2>/dev/null || echo "")
UP=$(awk '{print int($1)}' /proc/uptime 2>/dev/null || echo "")
LOAD=$(awk '{print $1" "$2" "$3}' /proc/loadavg 2>/dev/null || uptime 2>/dev/null | sed 's/.*load average[s]*: //')
CORES=$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1)
MEM=$(free -m 2>/dev/null | awk '/^Mem:/ {print $3" "$2}')
SWAP=$(free -m 2>/dev/null | awk '/^Swap:/ {print $3" "$2}')
DISK=$(df -Pk / 2>/dev/null | awk 'NR==2 {gsub("%","",$5); print $5" "$3" "$2}')
CPU=$(awk '/^cpu / {u=$2+$4; t=$2+$4+$5; if(t>0) printf "%.0f", u*100/t}' /proc/stat 2>/dev/null || echo "")
DOCK=$(docker ps -q 2>/dev/null | wc -l | tr -d ' ' || echo "")
printf 'HN=%s\nOS=%s\nKERN=%s\nARCH=%s\nUP=%s\nLOAD=%s\nCORES=%s\nMEM=%s\nSWAP=%s\nDISK=%s\nCPU=%s\nDOCK=%s\n' "$HN" "$OS" "$KERN" "$ARCH" "$UP" "$LOAD" "$CORES" "$MEM" "$SWAP" "$DISK" "$CPU" "$DOCK"
`;

function parseProbeOutput(stdout) {
  const kv = {};
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    kv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  const [load1, load5, load15] = String(kv.LOAD || '')
    .replace(/,/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const [ramUsed, ramTotal] = String(kv.MEM || '').split(/\s+/).map(Number);
  const [swapUsed, swapTotal] = String(kv.SWAP || '').split(/\s+/).map(Number);
  const [diskPct, diskUsedKb, diskTotalKb] = String(kv.DISK || '').split(/\s+/).map(Number);
  const cores = Number(kv.CORES) || null;
  const uptimeSec = kv.UP ? Number(kv.UP) : null;
  const l1 = load1 != null ? Number(load1) : null;
  const cpuEst =
    Number.isFinite(l1) && cores
      ? Math.min(100, Math.round((l1 / cores) * 100))
      : kv.CPU
        ? Number(kv.CPU)
        : null;

  return {
    hostname: kv.HN || '',
    os: kv.OS || '',
    kernel: kv.KERN || '',
    arch: kv.ARCH || '',
    uptimeSec: Number.isFinite(uptimeSec) ? uptimeSec : null,
    load1: Number.isFinite(l1) ? l1 : null,
    load5: load5 != null && Number.isFinite(Number(load5)) ? Number(load5) : null,
    load15: load15 != null && Number.isFinite(Number(load15)) ? Number(load15) : null,
    cores,
    cpuPercent: Number.isFinite(cpuEst) ? cpuEst : null,
    ramUsedMb: Number.isFinite(ramUsed) ? ramUsed : null,
    ramTotalMb: Number.isFinite(ramTotal) ? ramTotal : null,
    ramPercent:
      Number.isFinite(ramUsed) && Number.isFinite(ramTotal) && ramTotal > 0
        ? Math.round((ramUsed / ramTotal) * 100)
        : null,
    swapUsedMb: Number.isFinite(swapUsed) ? swapUsed : null,
    swapTotalMb: Number.isFinite(swapTotal) ? swapTotal : null,
    diskPercent: Number.isFinite(diskPct) ? diskPct : null,
    diskUsedGb:
      Number.isFinite(diskUsedKb) && diskUsedKb >= 0
        ? Math.round((diskUsedKb / (1024 * 1024)) * 10) / 10
        : null,
    diskTotalGb:
      Number.isFinite(diskTotalKb) && diskTotalKb > 0
        ? Math.round((diskTotalKb / (1024 * 1024)) * 10) / 10
        : null,
    dockerRunning:
      kv.DOCK !== '' && kv.DOCK != null && Number.isFinite(Number(kv.DOCK))
        ? Number(kv.DOCK)
        : null,
  };
}

async function probeSingleHost(alias, { useTailscale = false, timeoutMs = 12000 } = {}) {
  const started = Date.now();
  try {
    const stdout = await withSshBatchSession(
      alias,
      async ({ target, sshBin, identityArgs }) => {
        const { stdout: out } = await execFileWithInput(
          sshBin,
          [
            '-o',
            'BatchMode=yes',
            '-o',
            'ConnectTimeout=8',
            '-o',
            'StrictHostKeyChecking=accept-new',
            ...identityArgs,
            target,
            'sh -s',
          ],
          {
            timeout: timeoutMs,
            input: `${PROBE_SCRIPT}\n`,
            maxBuffer: 256 * 1024,
          }
        );
        return out;
      },
      { useTailscale }
    );
    return {
      alias,
      ok: true,
      latencyMs: Date.now() - started,
      checkedAt: Date.now(),
      ...parseProbeOutput(stdout),
    };
  } catch (err) {
    const raw = String(err?.message || err?.stderr || 'Probe failed').trim();
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^Warning: Permanently added /i.test(l));
    const firstLine = (lines.length ? lines : [raw]).slice(-2).join(' · ').slice(0, 220);
    return {
      alias,
      ok: false,
      latencyMs: Date.now() - started,
      checkedAt: Date.now(),
      error: firstLine || 'Unreachable',
    };
  }
}

export async function probeFleetHosts({ aliases = [], useTailscale = false } = {}) {
  const unique = [
    ...new Set(
      (Array.isArray(aliases) ? aliases : [])
        .map((a) => String(a || '').trim())
        .filter(Boolean)
    ),
  ].slice(0, 36);

  if (!unique.length) {
    return { results: [], total: 0, online: 0, offline: 0 };
  }

  const results = new Array(unique.length);
  let cursor = 0;
  const limit = Math.min(6, unique.length);

  async function worker() {
    while (cursor < unique.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await probeSingleHost(unique[idx], {
        useTailscale: Boolean(useTailscale),
      });
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  const online = results.filter((r) => r.ok).length;
  return {
    total: results.length,
    online,
    offline: results.length - online,
    results,
  };
}
