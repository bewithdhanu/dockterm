import { execFile } from 'child_process';
import { promisify } from 'util';
import { withSshBatchSession } from './sshSessionIdentity.js';

const execFileAsync = promisify(execFile);

/**
 * Run a command or snippet across multiple SSH hosts in parallel
 * with bounded concurrency and per-host stdout/stderr/exitCode reporting.
 */

const MAX_CONCURRENCY = 6;
const MAX_HOSTS = 40;

async function runSingleHost(alias, command, { useTailscale = false, timeoutMs = 30000 } = {}) {
  const startedAt = Date.now();
  try {
    const result = await withSshBatchSession(
      alias,
      async ({ target, sshBin, identityArgs }) => {
        try {
          const { stdout, stderr } = await execFileAsync(
            sshBin,
            [
              '-o',
              'BatchMode=yes',
              '-o',
              'ConnectTimeout=12',
              ...identityArgs,
              target,
              'sh -s',
            ],
            {
              timeout: timeoutMs,
              maxBuffer: 2 * 1024 * 1024,
              input: `${command}\n`,
            }
          );
          return {
            ok: true,
            exitCode: 0,
            stdout: String(stdout || ''),
            stderr: String(stderr || ''),
          };
        } catch (err) {
          const code = typeof err?.code === 'number' ? err.code : 1;
          return {
            ok: false,
            exitCode: code,
            stdout: String(err?.stdout || ''),
            stderr: String(err?.stderr || err?.message || 'Command failed'),
          };
        }
      },
      { useTailscale }
    );
    return {
      alias,
      ...result,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      alias,
      ok: false,
      exitCode: -1,
      stdout: '',
      stderr: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - startedAt,
    };
  }
}

export async function runMultiHostCommand({
  aliases = [],
  command = '',
  useTailscale = false,
  timeoutMs = 30000,
} = {}) {
  const cleanAliases = [
    ...new Set(
      (Array.isArray(aliases) ? aliases : [])
        .map((a) => String(a || '').trim())
        .filter(Boolean)
    ),
  ].slice(0, MAX_HOSTS);

  const cmd = String(command || '').replace(/\r\n/g, '\n');
  if (cleanAliases.length === 0) {
    throw new Error('Select at least one SSH host');
  }
  if (!cmd.trim()) {
    throw new Error('Command is required');
  }

  const safeTimeout = Math.max(3000, Math.min(120000, Number(timeoutMs) || 30000));
  const results = new Array(cleanAliases.length);
  let cursor = 0;

  async function worker() {
    while (cursor < cleanAliases.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await runSingleHost(cleanAliases[idx], cmd, {
        useTailscale: Boolean(useTailscale),
        timeoutMs: safeTimeout,
      });
    }
  }

  const workerCount = Math.min(MAX_CONCURRENCY, cleanAliases.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const succeeded = results.filter((r) => r.ok).length;
  return {
    total: results.length,
    succeeded,
    failed: results.length - succeeded,
    results,
  };
}
