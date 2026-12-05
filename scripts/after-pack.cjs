const fs = require('fs');
const path = require('path');

/**
 * Strip foreign-platform node-pty prebuilds after electron-builder unpacks
 * app files — avoids duplicating `files` arrays across platform blocks
 * (which causes parallel EBUSY copyfile collisions on Windows).
 */
exports.default = async function afterPack(context) {
  const { electronPlatformName, arch, appOutDir } = context;
  const appDir =
    electronPlatformName === 'darwin'
      ? path.join(
          appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          'Contents',
          'Resources',
          'app'
        )
      : path.join(appOutDir, 'resources', 'app');

  const prebuildsDir = path.join(
    appDir,
    'node_modules',
    '@homebridge',
    'node-pty-prebuilt-multiarch',
    'prebuilds'
  );
  if (!fs.existsSync(prebuildsDir)) return;

  // electron-builder Arch enum: 0=ia32, 1=x64, 2=armv7l, 3=arm64
  const archName =
    arch === 3 ? 'arm64' : arch === 1 ? 'x64' : arch === 2 ? 'arm' : 'ia32';
  const keepDir =
    electronPlatformName === 'linux' ? `linux-${archName}` : null;

  for (const entry of fs.readdirSync(prebuildsDir)) {
    if (!entry.startsWith('linux-')) continue;
    if (keepDir && entry === keepDir) continue;
    const full = path.join(prebuildsDir, entry);
    try {
      fs.rmSync(full, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
};
