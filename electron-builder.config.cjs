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

const BASE_FILES = [
  'client/dist/**/*',
  'server/**/*',
  'electron/**/*',
  '!electron/*.check.cjs',
  'runtime/**/*',
  'build/icon.png',
  'build/icon.icns',
  'package.json',
  // Strip non-runtime metadata, source maps, typings, docs, and tests from node_modules
  '!**/*.map',
  '!**/*.d.ts',
  '!**/*.ts',
  '!**/*.md',
  '!**/*.markdown',
  '!**/CHANGELOG*',
  '!**/HISTORY*',
  '!**/README*',
  '!**/test/**',
  '!**/tests/**',
  '!**/__tests__/**',
  '!**/docs/**',
  '!**/example/**',
  '!**/examples/**',
  // Strip unused 32-bit Linux prebuilds from node-pty
  '!node_modules/@homebridge/node-pty-prebuilt-multiarch/prebuilds/linux-ia32/**',
  '!node_modules/@homebridge/node-pty-prebuilt-multiarch/prebuilds/linux-arm/**',
];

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
  files: BASE_FILES,
  asar: false,
  npmRebuild: false,
  buildDependenciesFromSource: false,
  mac: {
    icon: 'build/icon.icns',
    category: 'public.app-category.developer-tools',
    target: ['dmg', 'zip'],
    // Keep strict BASE_FILES whitelist and drop Linux native prebuilds on macOS
    files: [
      ...BASE_FILES,
      '!node_modules/@homebridge/node-pty-prebuilt-multiarch/prebuilds/linux-*/**',
    ],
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
  afterSign: 'scripts/notarize.cjs',
  protocols: [
    {
      name: 'DockTerm folder open',
      schemes: ['dockterm'],
    },
  ],
  win: {
    icon: 'build/icon.png',
    target: ['nsis'],
    files: [
      ...BASE_FILES,
      '!node_modules/@homebridge/node-pty-prebuilt-multiarch/prebuilds/linux-*/**',
    ],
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
