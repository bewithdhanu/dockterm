import { useEffect, useMemo, useState } from 'react';
import { Modal } from './SshModals.jsx';
import { extractSnippetVars, renderSnippetCommand } from './snippetVars.js';

export function SnippetVarsModal({ snippet, onRun, onClose }) {
  const vars = useMemo(
    () => extractSnippetVars(snippet?.command || ''),
    [snippet?.command]
  );

  const [values, setValues] = useState(() => {
    const init = {};
    for (const v of vars) init[v.name] = v.defaultValue || '';
    return init;
  });

  useEffect(() => {
    const init = {};
    for (const v of vars) init[v.name] = v.defaultValue || '';
    setValues(init);
  }, [vars]);

  const preview = useMemo(
    () => renderSnippetCommand(snippet?.command || '', values),
    [snippet?.command, values]
  );

  const missingRequired = vars.some(
    (v) => !String(values[v.name] || '').trim()
  );

  const submit = (e) => {
    e.preventDefault();
    if (missingRequired) return;
    onRun?.(preview);
    onClose?.();
  };

  return (
    <Modal
      title={`Run snippet · ${snippet?.name || 'Parameters'}`}
      onClose={onClose}
      wide
    >
      <form className="host-form snippet-vars-form" onSubmit={submit}>
        <p className="detail-hint" style={{ marginTop: 0 }}>
          Fill in the parameters below before sending this snippet to the terminal.
        </p>

        <div className="snippet-vars-grid">
          {vars.map((v, idx) => (
            <label key={v.name}>
              <span>
                <code>{`{{${v.name}}}`}</code>
              </span>
              <input
                value={values[v.name] ?? ''}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [v.name]: e.target.value }))
                }
                placeholder={v.defaultValue || `Enter ${v.name}`}
                autoFocus={idx === 0}
                required
              />
            </label>
          ))}
        </div>

        <div className="snippet-vars-preview-wrap">
          <div className="snippet-vars-preview-label">Rendered command</div>
          <pre className="snippet-vars-preview allow-text-select">{preview}</pre>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={missingRequired}
          >
            Run command
          </button>
        </div>
      </form>
    </Modal>
  );
}
