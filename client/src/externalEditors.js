import { useEffect, useState } from 'react';

let cachedEditors = null;
let inflight = null;

export async function getInstalledEditors() {
  if (cachedEditors) return cachedEditors;
  if (!inflight) {
    inflight = fetch('/api/editors')
      .then((r) => r.json())
      .then((d) => {
        cachedEditors = {
          cursor: Boolean(d?.cursor),
          vscode: Boolean(d?.vscode),
        };
        return cachedEditors;
      })
      .catch(() => ({ cursor: false, vscode: false }));
  }
  return inflight;
}

export function useInstalledEditors() {
  const [editors, setEditors] = useState(
    () => cachedEditors || { cursor: false, vscode: false }
  );
  useEffect(() => {
    let cancelled = false;
    void getInstalledEditors().then((res) => {
      if (!cancelled) setEditors(res);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return editors;
}

export async function openInExternalEditor({
  editor,
  alias = null,
  remotePath = null,
  localPath = null,
}) {
  const res = await fetch('/api/open-editor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ editor, alias, remotePath, localPath }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Failed to open ${editor}`);
  }
  return data;
}
