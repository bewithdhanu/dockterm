import { sftpList } from './sftpManager.js';

/**
 * Compare two directories (Local <-> Remote or Remote <-> Remote) and categorize
 * differences for incremental one-way sync.
 */

const MTIME_TOLERANCE_MS = 2000;

export async function diffSftpDirectories({
  leftSessionId = null,
  leftPath,
  rightSessionId = null,
  rightPath,
  includeHidden = false,
} = {}) {
  if (!leftPath || !rightPath) {
    throw new Error('Both left and right paths are required');
  }

  const [leftRes, rightRes] = await Promise.all([
    sftpList({ sessionId: leftSessionId || null, path: leftPath }),
    sftpList({ sessionId: rightSessionId || null, path: rightPath }),
  ]);

  const filterFn = (e) => includeHidden || !e.name.startsWith('.');
  const leftMap = new Map();
  for (const e of (leftRes.entries || []).filter(filterFn)) {
    leftMap.set(e.name, e);
  }
  const rightMap = new Map();
  for (const e of (rightRes.entries || []).filter(filterFn)) {
    rightMap.set(e.name, e);
  }

  const allNames = [...new Set([...leftMap.keys(), ...rightMap.keys()])].sort(
    (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })
  );

  const items = [];
  const summary = {
    onlyLeft: 0,
    onlyRight: 0,
    leftNewer: 0,
    rightNewer: 0,
    different: 0,
    identical: 0,
  };

  for (const name of allNames) {
    const l = leftMap.get(name) || null;
    const r = rightMap.get(name) || null;
    const isDirectory = Boolean(l?.isDirectory || r?.isDirectory);

    let status = 'identical';
    if (l && !r) {
      status = 'only-left';
      summary.onlyLeft += 1;
    } else if (!l && r) {
      status = 'only-right';
      summary.onlyRight += 1;
    } else if (l.isDirectory !== r.isDirectory) {
      status = 'different';
      summary.different += 1;
    } else if (l.isDirectory && r.isDirectory) {
      status = 'identical';
      summary.identical += 1;
    } else {
      const sizeDiff = Number(l.size || 0) !== Number(r.size || 0);
      const mtimeDelta = Number(l.modified || 0) - Number(r.modified || 0);
      if (sizeDiff || Math.abs(mtimeDelta) > MTIME_TOLERANCE_MS) {
        if (mtimeDelta > MTIME_TOLERANCE_MS) {
          status = 'left-newer';
          summary.leftNewer += 1;
        } else if (mtimeDelta < -MTIME_TOLERANCE_MS) {
          status = 'right-newer';
          summary.rightNewer += 1;
        } else {
          status = 'different';
          summary.different += 1;
        }
      } else {
        status = 'identical';
        summary.identical += 1;
      }
    }

    items.push({
      name,
      isDirectory,
      status,
      left: l
        ? { path: l.path, size: l.size, modified: l.modified, mode: l.mode }
        : null,
      right: r
        ? { path: r.path, size: r.size, modified: r.modified, mode: r.mode }
        : null,
    });
  }

  return {
    leftPath: leftRes.path,
    rightPath: rightRes.path,
    summary,
    items,
  };
}
