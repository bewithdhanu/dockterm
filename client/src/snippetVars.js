/**
 * Parameterized snippet helpers.
 * Syntax: {{variable}} or {{variable:default value}}
 */

const VAR_RE = /\{\{\s*([A-Za-z0-9_.-]+)(?::([^}]*))?\s*\}\}/g;

/**
 * Extract unique ordered variable definitions from a command template.
 * @param {string} template
 * @returns {Array<{ name: string, defaultValue: string }>}
 */
export function extractSnippetVars(template) {
  const text = String(template || '');
  const seen = new Map();
  let match;
  VAR_RE.lastIndex = 0;
  while ((match = VAR_RE.exec(text)) !== null) {
    const name = match[1];
    const defaultValue = match[2] != null ? match[2] : '';
    if (!seen.has(name)) {
      seen.set(name, { name, defaultValue });
    } else if (!seen.get(name).defaultValue && defaultValue) {
      seen.set(name, { name, defaultValue });
    }
  }
  return [...seen.values()];
}

export function hasSnippetVars(template) {
  return extractSnippetVars(template).length > 0;
}

/**
 * Render a command template by replacing {{var}} and {{var:default}} tokens.
 * @param {string} template
 * @param {Record<string, string>} values
 */
export function renderSnippetCommand(template, values = {}) {
  return String(template || '').replace(VAR_RE, (_full, name, defVal) => {
    const v = values[name];
    if (v != null && String(v).length > 0) return String(v);
    return defVal != null ? String(defVal) : '';
  });
}
