import { execFile } from 'child_process';
import { promisify } from 'util';
import { withSshBatchSession } from './sshSessionIdentity.js';

const execFileAsync = promisify(execFile);

const DETECT_SCRIPT = `
set +e
ID=unknown
LIKE=
PRETTY=
RPI=
RPI_MODEL=
PVE=
SYNO=
KERNEL=\`uname -s 2>/dev/null || echo\`
if [ -r /etc/os-release ]; then
  . /etc/os-release 2>/dev/null
  ID=\${ID:-unknown}
  LIKE=\${ID_LIKE:-}
  PRETTY=\${PRETTY_NAME:-\${NAME:-}}
elif [ -r /etc.defaults/VERSION ] && grep -qi 'productversion' /etc.defaults/VERSION 2>/dev/null; then
  ID=synology
  SYNO=1
  PRETTY="Synology DSM"
elif command -v sw_vers >/dev/null 2>&1; then
  ID=macos
  PRETTY="macOS \`sw_vers -productVersion 2>/dev/null\`"
elif [ "\$KERNEL" = Darwin ]; then
  ID=macos
  PRETTY=macOS
elif [ "\$KERNEL" = FreeBSD ]; then
  ID=freebsd
  PRETTY=FreeBSD
elif [ "\$KERNEL" = OpenBSD ]; then
  ID=openbsd
  PRETTY=OpenBSD
elif echo "\$KERNEL" | grep -qiE 'mingw|msys|cygwin'; then
  ID=windows
  PRETTY=Windows
elif command -v powershell.exe >/dev/null 2>&1 || command -v powershell >/dev/null 2>&1; then
  ID=windows
  PRETTY=Windows
elif [ "\$KERNEL" = Linux ]; then
  ID=linux
  PRETTY=Linux
fi
if [ -r /etc/rpi-issue ]; then
  RPI=1
fi
if [ -r /proc/device-tree/model ]; then
  RPI_MODEL=\`tr -d '\\0' < /proc/device-tree/model 2>/dev/null\`
elif [ -r /sys/firmware/devicetree/base/model ]; then
  RPI_MODEL=\`tr -d '\\0' < /sys/firmware/devicetree/base/model 2>/dev/null\`
fi
if command -v pveversion >/dev/null 2>&1 || [ -d /etc/pve ]; then
  PVE=1
fi
if [ -r /etc.defaults/VERSION ] && [ -r /etc/synoinfo.conf ]; then
  SYNO=1
fi
printf 'ID=%s\\n' "\$ID"
printf 'LIKE=%s\\n' "\$LIKE"
printf 'PRETTY=%s\\n' "\$PRETTY"
printf 'KERNEL=%s\\n' "\$KERNEL"
printf 'RPI=%s\\n' "\$RPI"
printf 'RPI_MODEL=%s\\n' "\$RPI_MODEL"
printf 'PVE=%s\\n' "\$PVE"
printf 'SYNO=%s\\n' "\$SYNO"
`;

const LABEL = {
  ubuntu: 'Ubuntu',
  debian: 'Debian',
  fedora: 'Fedora',
  centos: 'CentOS',
  rhel: 'RHEL',
  rocky: 'Rocky Linux',
  alma: 'AlmaLinux',
  alpine: 'Alpine',
  amazon: 'Amazon Linux',
  arch: 'Arch',
  manjaro: 'Manjaro',
  endeavouros: 'EndeavourOS',
  nixos: 'NixOS',
  gentoo: 'Gentoo',
  void: 'Void Linux',
  slackware: 'Slackware',
  opensuse: 'openSUSE',
  suse: 'SUSE',
  macos: 'macOS',
  windows: 'Windows',
  freebsd: 'FreeBSD',
  openbsd: 'OpenBSD',
  kali: 'Kali',
  raspbian: 'Raspberry Pi OS',
  proxmox: 'Proxmox VE',
  openwrt: 'OpenWrt',
  synology: 'Synology DSM',
  pop: 'Pop!_OS',
  mint: 'Linux Mint',
  zorin: 'Zorin OS',
  elementary: 'elementary OS',
  linux: 'Linux',
  unknown: 'SSH',
};

function normalizeOsId(id, like, pretty, kernel, extra = {}) {
  const raw = String(id || '').toLowerCase().trim();
  const likes = String(like || '')
    .toLowerCase()
    .split(/[\s]+/)
    .filter(Boolean);
  const p = String(pretty || '').toLowerCase();
  const k = String(kernel || '').toLowerCase();
  const rpi = Boolean(extra?.rpi);
  const rpiModel = String(extra?.rpiModel || '').toLowerCase();
  const pve = Boolean(extra?.pve);
  const syno = Boolean(extra?.syno);

  if (syno) return 'synology';
  if (pve) return 'proxmox';

  // Official Raspberry Pi OS (including 64-bit arm64 where /etc/os-release reports ID=debian)
  if (rpi) return 'raspbian';
  if (
    rpiModel.includes('raspberry pi') &&
    (raw === '' || raw === 'unknown' || raw === 'debian' || raw === 'linux' || raw === 'raspbian')
  ) {
    return 'raspbian';
  }

  const aliases = {
    ubuntu: 'ubuntu',
    debian: 'debian',
    fedora: 'fedora',
    centos: 'centos',
    rhel: 'rhel',
    ol: 'rhel',
    rocky: 'rocky',
    almalinux: 'alma',
    alma: 'alma',
    alpine: 'alpine',
    amzn: 'amazon',
    amazon: 'amazon',
    arch: 'arch',
    manjaro: 'manjaro',
    endeavouros: 'endeavouros',
    nixos: 'nixos',
    gentoo: 'gentoo',
    void: 'void',
    slackware: 'slackware',
    opensuse: 'opensuse',
    'opensuse-leap': 'opensuse',
    'opensuse-tumbleweed': 'opensuse',
    sles: 'suse',
    suse: 'suse',
    macos: 'macos',
    darwin: 'macos',
    windows: 'windows',
    win32: 'windows',
    freebsd: 'freebsd',
    openbsd: 'openbsd',
    kali: 'kali',
    raspbian: 'raspbian',
    raspberry: 'raspbian',
    proxmox: 'proxmox',
    openwrt: 'openwrt',
    synology: 'synology',
    pop: 'pop',
    'pop-os': 'pop',
    linuxmint: 'mint',
    mint: 'mint',
    zorin: 'zorin',
    elementary: 'elementary',
    linux: 'linux',
  };

  if (aliases[raw]) return aliases[raw];

  for (const token of likes) {
    if (aliases[token]) return aliases[token];
  }

  if (p.includes('raspberry')) return 'raspbian';
  if (p.includes('proxmox')) return 'proxmox';
  if (p.includes('openwrt')) return 'openwrt';
  if (p.includes('synology')) return 'synology';
  if (p.includes('nixos')) return 'nixos';
  if (p.includes('manjaro')) return 'manjaro';
  if (p.includes('endeavouros')) return 'endeavouros';
  if (p.includes('gentoo')) return 'gentoo';
  if (p.includes('void')) return 'void';
  if (p.includes('slackware')) return 'slackware';
  if (p.includes('zorin')) return 'zorin';
  if (p.includes('elementary')) return 'elementary';
  if (p.includes('ubuntu')) return 'ubuntu';
  if (p.includes('debian')) return 'debian';
  if (p.includes('fedora')) return 'fedora';
  if (p.includes('centos')) return 'centos';
  if (p.includes('red hat') || p.includes('rhel') || p.includes('oracle linux')) return 'rhel';
  if (p.includes('rocky')) return 'rocky';
  if (p.includes('alma')) return 'alma';
  if (p.includes('alpine')) return 'alpine';
  if (p.includes('amazon')) return 'amazon';
  if (p.includes('arch')) return 'arch';
  if (p.includes('suse')) return 'opensuse';
  if (p.includes('kali')) return 'kali';
  if (p.includes('mint')) return 'mint';
  if (p.includes('pop')) return 'pop';
  if (k.includes('darwin') || p.includes('macos') || p.includes('mac os')) {
    return 'macos';
  }
  if (k.includes('win') || p.includes('windows')) return 'windows';
  if (k.includes('openbsd') || p.includes('openbsd')) return 'openbsd';
  if (k.includes('freebsd') || p.includes('freebsd')) return 'freebsd';
  if (k.includes('linux') || raw === 'linux') return 'linux';

  return 'unknown';
}

function parseDetectOutput(stdout) {
  const fields = {};
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i <= 0) continue;
    fields[line.slice(0, i)] = line.slice(i + 1);
  }
  const extra = {
    rpi: fields.RPI === '1',
    rpiModel: fields.RPI_MODEL || '',
    pve: fields.PVE === '1',
    syno: fields.SYNO === '1',
  };
  const id = normalizeOsId(
    fields.ID,
    fields.LIKE,
    fields.PRETTY,
    fields.KERNEL,
    extra
  );
  let pretty = fields.PRETTY || LABEL[id] || 'Unknown';
  if (id === 'raspbian') {
    if (extra.rpiModel && !pretty.toLowerCase().includes('raspberry')) {
      pretty = `${extra.rpiModel} · ${pretty}`;
    } else if (!pretty.toLowerCase().includes('raspberry')) {
      pretty = `Raspberry Pi OS (${pretty})`;
    }
  } else if (id === 'proxmox' && !pretty.toLowerCase().includes('proxmox')) {
    pretty = `Proxmox VE (${pretty})`;
  }
  return {
    id,
    label: LABEL[id] || LABEL.unknown,
    pretty,
    kernel: fields.KERNEL || null,
  };
}

function looksLikeWindowsShellError(text) {
  const s = String(text || '');
  return /is not recognized as an internal or external command|the syntax of the command is incorrect|unexpected token|cannot be loaded because|cmdlet|was unexpected at this time/i.test(
    s
  );
}

/**
 * Detect remote OS for an SSH config Host alias via a one-shot ssh command.
 * Does not touch the interactive PTY session.
 */
export async function detectHostOs(alias, { useTailscale = false } = {}) {
  return withSshBatchSession(
    alias,
    async ({ target, sshBin, identityArgs }) => {
      const baseArgs = [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=8',
        '-o',
        'ConnectionAttempts=1',
        '-o',
        'StrictHostKeyChecking=accept-new',
        ...identityArgs,
        target,
      ];

      const execOpts = {
        timeout: 15000,
        encoding: 'utf8',
        maxBuffer: 256 * 1024,
        env: process.env,
      };

      try {
        const { stdout, stderr } = await execFileAsync(
          sshBin,
          [...baseArgs, DETECT_SCRIPT],
          execOpts
        );
        if (stdout && /ID=/.test(stdout)) {
          return parseDetectOutput(stdout);
        }
        if (looksLikeWindowsShellError(`${stdout || ''}\n${stderr || ''}`)) {
          const win = await execFileAsync(sshBin, [...baseArgs, 'ver'], execOpts).catch(() => null);
          const winOut = String(win?.stdout || '').trim();
          if (/microsoft windows/i.test(winOut)) {
            return {
              id: 'windows',
              label: LABEL.windows,
              pretty: winOut,
              kernel: 'Windows',
            };
          }
        }
        if (!stdout || !String(stdout).trim()) {
          throw new Error(
            stderr ? String(stderr).trim() : 'Empty OS detection response'
          );
        }
        return parseDetectOutput(stdout);
      } catch (err) {
        const combined = `${err?.stdout || ''}\n${err?.stderr || ''}\n${err?.message || ''}`;
        // Windows OpenSSH servers with default cmd.exe or PowerShell reject POSIX sh syntax.
        if (looksLikeWindowsShellError(combined)) {
          try {
            const win = await execFileAsync(
              sshBin,
              [...baseArgs, 'cmd /c ver'],
              execOpts
            );
            const winOut = String(win?.stdout || '').trim();
            if (/microsoft windows/i.test(winOut)) {
              return {
                id: 'windows',
                label: LABEL.windows,
                pretty: winOut,
                kernel: 'Windows',
              };
            }
          } catch {
            /* fall through to original error */
          }
        }
        const msg =
          err?.stderr ||
          err?.message ||
          (err instanceof Error ? err.message : String(err));
        throw new Error(String(msg).trim() || 'OS detection failed');
      }
    },
    { useTailscale }
  );
}

export { LABEL as OS_LABELS, normalizeOsId, parseDetectOutput };
