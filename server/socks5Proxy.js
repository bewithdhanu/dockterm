#!/usr/bin/env node
/**
 * Minimal cross-platform SOCKS5 stdio tunnel for OpenSSH ProxyCommand.
 * Usage: node socks5Proxy.js <socksPort> <targetHost> <targetPort>
 *
 * Uses SOCKS5 domain resolution (ATYP=0x03) for hostnames so DNS resolves
 * inside Tailscale (MagicDNS / exit-node DNS) with zero local DNS leak.
 */
import net from 'net';
import { fileURLToPath } from 'url';
import path from 'path';

function buildConnectRequest(host, port) {
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(port, 0);

  const ipVer = net.isIP(host);
  if (ipVer === 4) {
    const octets = host.split('.').map((n) => Number(n) & 0xff);
    return Buffer.concat([
      Buffer.from([0x05, 0x01, 0x00, 0x01, ...octets]),
      portBuf,
    ]);
  }
  if (ipVer === 6) {
    // Expand IPv6 into 16 bytes
    const addrBuf = parseIpv6(host);
    if (addrBuf) {
      return Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00, 0x04]),
        addrBuf,
        portBuf,
      ]);
    }
  }
  const hostBuf = Buffer.from(host, 'utf8');
  if (hostBuf.length === 0 || hostBuf.length > 255) {
    throw new Error('Target host length out of range for SOCKS5');
  }
  return Buffer.concat([
    Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
    hostBuf,
    portBuf,
  ]);
}

function parseIpv6(addr) {
  const clean = addr.replace(/^\[|\]$/g, '').split('%')[0];
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const parts =
    halves.length === 2
      ? [...left, ...Array(missing).fill('0'), ...right]
      : left;
  if (parts.length !== 8) return null;
  const out = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    const v = parseInt(parts[i] || '0', 16);
    if (!Number.isFinite(v) || v < 0 || v > 0xffff) return null;
    out.writeUInt16BE(v, i * 2);
  }
  return out;
}

function replyErrorMessage(rep) {
  const map = {
    0x01: 'general SOCKS server failure',
    0x02: 'connection not allowed by ruleset',
    0x03: 'network unreachable',
    0x04: 'host unreachable',
    0x05: 'connection refused',
    0x06: 'TTL expired',
    0x07: 'command not supported',
    0x08: 'address type not supported',
  };
  return map[rep] || `SOCKS5 error code 0x${rep.toString(16)}`;
}

function connectViaSocks5(socksPort, targetHost, targetPort) {
  const socket = net.createConnection({ host: '127.0.0.1', port: socksPort });
  socket.setNoDelay(true);

  let phase = 'greeting'; // greeting | connect | relay
  let buf = Buffer.alloc(0);

  const fail = (msg) => {
    process.stderr.write(`dockterm-socks5: ${msg}\n`);
    try {
      socket.destroy();
    } catch {
      /* ignore */
    }
    process.exit(1);
  };

  socket.on('error', (err) => fail(err?.message || String(err)));

  socket.on('connect', () => {
    // SOCKS5 greeting: version 5, 1 auth method, 0x00 (no auth)
    socket.write(Buffer.from([0x05, 0x01, 0x00]));
  });

  socket.on('data', (chunk) => {
    if (phase === 'relay') {
      if (!process.stdout.write(chunk)) {
        socket.pause();
        process.stdout.once('drain', () => socket.resume());
      }
      return;
    }

    buf = Buffer.concat([buf, chunk]);

    if (phase === 'greeting') {
      if (buf.length < 2) return;
      const ver = buf[0];
      const method = buf[1];
      buf = buf.subarray(2);
      if (ver !== 0x05 || method !== 0x00) {
        fail(`SOCKS5 auth negotiation failed (ver=${ver}, method=${method})`);
        return;
      }
      phase = 'connect';
      try {
        socket.write(buildConnectRequest(targetHost, targetPort));
      } catch (err) {
        fail(err?.message || String(err));
        return;
      }
    }

    if (phase === 'connect') {
      if (buf.length < 4) return;
      const ver = buf[0];
      const rep = buf[1];
      const atyp = buf[3];
      if (ver !== 0x05) {
        fail(`Invalid SOCKS5 reply version: ${ver}`);
        return;
      }
      if (rep !== 0x00) {
        fail(`${targetHost}:${targetPort} — ${replyErrorMessage(rep)}`);
        return;
      }

      let headerLen = 0;
      if (atyp === 0x01) headerLen = 4 + 4 + 2;
      else if (atyp === 0x04) headerLen = 4 + 16 + 2;
      else if (atyp === 0x03) {
        if (buf.length < 5) return;
        headerLen = 4 + 1 + buf[4] + 2;
      } else {
        fail(`Unsupported SOCKS5 address type: ${atyp}`);
        return;
      }

      if (buf.length < headerLen) return;
      const leftover = buf.subarray(headerLen);
      buf = Buffer.alloc(0);
      phase = 'relay';

      if (leftover.length > 0) {
        process.stdout.write(leftover);
      }

      process.stdin.on('data', (inChunk) => {
        if (!socket.destroyed) {
          if (!socket.write(inChunk)) {
            process.stdin.pause();
            socket.once('drain', () => process.stdin.resume());
          }
        }
      });
      process.stdin.on('end', () => {
        try {
          socket.end();
        } catch {
          /* ignore */
        }
      });
      process.stdin.on('error', () => {
        try {
          socket.destroy();
        } catch {
          /* ignore */
        }
      });
      process.stdin.resume();
    }
  });

  socket.on('end', () => {
    try {
      process.stdout.end();
    } catch {
      /* ignore */
    }
  });

  socket.on('close', () => {
    process.exit(0);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [socksPortRaw, targetHost, targetPortRaw] = process.argv.slice(2);
  if (socksPortRaw === '--self-check') {
    const req4 = buildConnectRequest('100.64.0.1', 22);
    if (req4[3] !== 0x01 || req4.length !== 10) {
      throw new Error('IPv4 SOCKS5 build failed');
    }
    const reqDomain = buildConnectRequest('prod.tail.ts.net', 2222);
    if (reqDomain[3] !== 0x03 || reqDomain.readUInt16BE(reqDomain.length - 2) !== 2222) {
      throw new Error('Domain SOCKS5 build failed');
    }
    const req6 = buildConnectRequest('fd7a:115c:a1e0::1', 22);
    if (req6[3] !== 0x04 || req6.length !== 22) {
      throw new Error('IPv6 SOCKS5 build failed');
    }
    console.log('socks5Proxy self-check ok');
    process.exit(0);
  }

  const socksPort = Number(socksPortRaw);
  const targetPort = Number(targetPortRaw);
  if (
    !Number.isInteger(socksPort) ||
    socksPort <= 0 ||
    socksPort > 65535 ||
    !targetHost ||
    !Number.isInteger(targetPort) ||
    targetPort <= 0 ||
    targetPort > 65535
  ) {
    process.stderr.write(
      'Usage: socks5Proxy.js <socksPort> <targetHost> <targetPort>\n'
    );
    process.exit(2);
  }
  connectViaSocks5(socksPort, targetHost, targetPort);
}
