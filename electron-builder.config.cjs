/**
 * Unsigned macOS releases use ad-hoc signing (identity "-").
 * That produces a sealed signature so Gatekeeper shows "could not verify"
 * / Open Anyway — not the unrecoverable "damaged, Move to Trash" dialog.
 *
 * When CSC_LINK is set, Developer ID signing + notarization apply.
 */
const hasDeveloperId = Boolean(
  process.env.CSC_LINK && String(process.env.CSC_LINK).trim()
);

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'app.dockterm.desktop',
  productName: 'DockTerm',
  copyright: 'Copyright © DockTerm',
  compression: 'maximum',
  electronLanguages: ['en'],
  directories: {
    output: 'release',
  },
  files: [
    'client/dist/**/*',
    'server/**/*',
    'electron/**/*',
    '!electron/*.check.cjs',
    'build/icon.png',
    'package.json',
    // Strip non-runtime metadata, C++ build headers, source maps, typings, docs, and tests
    '!**/*.map',
    '!**/*.d.ts',
    '!**/*.ts',
    '!**/*.h',
    '!**/*.hpp',
    '!**/*.cc',
    '!**/*.cpp',
    '!**/*.gyp*',
    '!**/*.md',
    '!**/*.markdown',
    '!**/CHANGELOG*',
    '!**/HISTORY*',
    '!**/README*',
    '!**/LICENSE*',
    '!**/test/**',
    '!**/tests/**',
    '!**/__tests__/**',
    '!**/docs/**',
    '!**/example/**',
    '!**/examples/**',
    '!node_modules/node-addon-api/**',
    // Strip unused 32-bit Linux prebuilds from node-pty
    '!node_modules/@homebridge/node-pty-prebuilt-multiarch/prebuilds/linux-ia32/**',
    '!node_modules/@homebridge/node-pty-prebuilt-multiarch/prebuilds/linux-arm/**',
  ],
  asar: false,
  npmRebuild: false,
  buildDependenciesFromSource: false,
  afterPack: 'scripts/after-pack.cjs',
  afterSign: 'scripts/notarize.cjs',
  mac: {
    icon: 'build/icon.icns',
    category: 'public.app-category.developer-tools',
    target: ['dmg', 'zip'],
    // "-" = ad-hoc; omit identity when CSC_LINK imports a Developer ID cert
    ...(hasDeveloperId ? {} : { identity: '-' }),
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize: false,
    extendInfo: {
      LSMultipleInstancesProhibited: true,
      CFBundleURLTypes: [
        {
          CFBundleURLName: 'DockTerm folder open',
          CFBundleURLSchemes: ['dockterm'],
        },
      ],
    },
  },
  protocols: [
    {
      name: 'DockTerm folder open',
      schemes: ['dockterm'],
    },
  ],
  win: {
    icon: 'build/icon.png',
    target: ['nsis'],
  },
  linux: {
    icon: 'build/icon.png',
    target: ['AppImage'],
    category: 'TerminalEmulator',
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
  },
};
