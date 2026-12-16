import { useEffect, useMemo, useRef, useState } from 'react';
import { LuCheck, LuChevronDown, LuFolder, LuPlus, LuSearch, LuServer, LuX } from 'react-icons/lu';
import {
  collectAllTags,
  getHostTags,
  groupHostsByTag,
  hostHasTag,
  normalizeTagList,
  tagColor,
} from './hostTags.js';

/** Crisp colored #tag badge used consistently across DockTerm. */
export function TagPill({
  tag,
  count = null,
  active = false,
  onClick = null,
  onRemove = null,
  size = 'sm', // 'xs' | 'sm'
  title = null,
}) {
  const color = tagColor(tag);
  const style = { '--tag-color': color };

  if (onClick && !onRemove) {
    return (
      <button
        type="button"
        className={`dt-tag-pill colored size-${size} clickable ${active ? 'active' : ''}`}
        style={style}
        onClick={onClick}
        title={title || tag}
      >
        <span>{tag}</span>
        {count != null && <strong className="dt-tag-count">{count}</strong>}
      </button>
    );
  }

  return (
    <span
      className={`dt-tag-pill colored size-${size} ${active ? 'active' : ''}`}
      style={style}
      title={title || tag}
      onClick={onClick || undefined}
    >
      <span>{tag}</span>
      {count != null && <strong className="dt-tag-count">{count}</strong>}
      {onRemove && (
        <button
          type="button"
          className="dt-tag-remove"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(tag);
          }}
          aria-label={`Remove group ${tag}`}
        >
          <LuX size={10} />
        </button>
      )}
    </span>
  );
}

/**
 * Interactive tag chip editor with Enter/comma creation, backspace deletion,
 * and one-click suggestions from all existing workspace tags.
 */
export function TagChipInput({
  value = [],
  onChange,
  suggestions = [],
  placeholder = 'Add group (Enter or comma)…',
  autoFocus = false,
}) {
  const [draft, setDraft] = useState('');
  const inputRef = useRef(null);
  const tags = useMemo(() => normalizeTagList(value), [value]);
  const lowerSet = useMemo(() => new Set(tags.map((t) => t.toLowerCase())), [tags]);

  const addTag = (raw) => {
    const incoming = normalizeTagList(raw);
    if (!incoming.length) return;
    const next = normalizeTagList([...tags, ...incoming]);
    onChange?.(next);
    setDraft('');
  };

  const removeTag = (tagToRemove) => {
    const target = tagToRemove.toLowerCase();
    onChange?.(tags.filter((t) => t.toLowerCase() !== target));
  };

  const filteredSuggestions = useMemo(() => {
    const q = draft.trim().replace(/^#+/, '').toLowerCase();
    return suggestions
      .map((s) => (typeof s === 'string' ? { tag: s, count: null } : s))
      .filter((s) => !lowerSet.has(s.tag.toLowerCase()))
      .filter((s) => (!q ? true : s.tag.toLowerCase().includes(q)))
      .slice(0, 12);
  }, [suggestions, lowerSet, draft]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      if (draft.trim()) {
        e.preventDefault();
        addTag(draft);
      } else if (e.key === ',') {
        e.preventDefault();
      }
    } else if (e.key === 'Backspace' && !draft && tags.length > 0) {
      removeTag(tags[tags.length - 1]);
    }
  };

  return (
    <div className="dt-tag-input-wrap">
      <div
        className="dt-tag-input-box"
        onClick={() => inputRef.current?.focus()}
      >
        {tags.map((t) => (
          <TagPill key={t} tag={t} onRemove={removeTag} size="sm" />
        ))}
        <input
          ref={inputRef}
          type="text"
          className="dt-tag-draft"
          value={draft}
          autoFocus={autoFocus}
          onChange={(e) => {
            const val = e.target.value;
            if (val.includes(',')) {
              const parts = val.split(',');
              const rest = parts.pop() || '';
              addTag(parts.join(','));
              setDraft(rest);
            } else {
              setDraft(val);
            }
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (draft.trim()) addTag(draft);
          }}
          placeholder={tags.length === 0 ? placeholder : 'Add another…'}
        />
      </div>

      {filteredSuggestions.length > 0 && (
        <div className="dt-tag-suggestions">
          <span className="dt-tag-sugg-label">Existing:</span>
          {filteredSuggestions.map((s) => (
            <button
              key={s.tag}
              type="button"
              className="dt-tag-sugg-btn"
              onMouseDown={(e) => {
                e.preventDefault();
                addTag(s.tag);
              }}
            >
              <LuPlus size={10} />
              <span>{s.tag}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Searchable, tag-grouped SSH host dropdown selector.
 * Replaces plain <select> everywhere hosts are picked (Containers, Tunnels, Keys, etc.).
 */
export function HostSelect({
  value = '',
  onChange,
  hosts = [],
  hostMeta = {},
  extraTopOptions = [], // e.g. [{ value: '', label: 'Local Machine', sub: 'Local Docker & kubectl' }]
  valueKey = 'alias', // 'alias' | 'sshAlias'
  placeholder = 'Select SSH host…',
  compact = false,
  disabled = false,
  className = '',
  ariaLabel = 'Select SSH host',
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState(''); // '' | tag | '__untagged__'
  const wrapRef = useRef(null);
  const searchRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    requestAnimationFrame(() => searchRef.current?.focus());
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const allTags = useMemo(() => collectAllTags(hosts, hostMeta), [hosts, hostMeta]);

  const getVal = (h) => (valueKey === 'sshAlias' ? h.sshAlias || h.alias : h.alias);

  const selectedExtra = useMemo(
    () => extraTopOptions.find((o) => o.value === value) || null,
    [extraTopOptions, value]
  );
  const selectedHost = useMemo(
    () => (selectedExtra ? null : hosts.find((h) => getVal(h) === value || h.alias === value) || null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hosts, value, valueKey, selectedExtra]
  );
  const selectedTags = selectedHost ? getHostTags(selectedHost, hostMeta) : [];

  const filteredHosts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return hosts.filter((h) => {
      const tags = getHostTags(h, hostMeta);
      if (tagFilter === '__untagged__' && tags.length > 0) return false;
      if (tagFilter && tagFilter !== '__untagged__' && !hostHasTag(h, hostMeta, tagFilter)) {
        return false;
      }
      if (!q) return true;
      const hay = `${h.alias} ${h.hostName || ''} ${h.user || ''} ${tags.join(' ')} ${hostMeta[h.alias]?.group || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [hosts, hostMeta, query, tagFilter]);

  const grouped = useMemo(() => {
    if (tagFilter) {
      return [
        {
          tag: tagFilter === '__untagged__' ? 'Ungrouped' : tagFilter,
          color: tagFilter === '__untagged__' ? null : tagColor(tagFilter),
          untagged: tagFilter === '__untagged__',
          hosts: filteredHosts,
        },
      ];
    }
    return groupHostsByTag(filteredHosts, hostMeta);
  }, [filteredHosts, hostMeta, tagFilter]);

  const pick = (nextVal) => {
    onChange?.(nextVal);
    setOpen(false);
    setQuery('');
  };

  return (
    <div
      ref={wrapRef}
      className={`dt-host-select ${compact ? 'compact' : ''} ${open ? 'open' : ''} ${className}`}
    >
      <button
        type="button"
        className="dt-host-select-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="dt-host-select-val">
          {selectedExtra ? (
            <span className="dt-host-select-label">{selectedExtra.label}</span>
          ) : selectedHost ? (
            <>
              <span className="dt-host-select-label">{selectedHost.alias}</span>
              {selectedTags.slice(0, 2).map((t) => (
                <TagPill key={t} tag={t} size="xs" />
              ))}
            </>
          ) : value ? (
            <span className="dt-host-select-label">{value}</span>
          ) : (
            <span className="dt-host-select-placeholder">{placeholder}</span>
          )}
        </span>
        <LuChevronDown size={13} className="dt-host-select-chev" />
      </button>

      {open && (
        <div className="dt-host-select-menu" role="listbox">
          <div className="dt-host-select-search">
            <LuSearch size={12} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${hosts.length} SSH hosts or groups…`}
            />
          </div>

          {allTags.length > 0 && (
            <div className="dt-host-select-tags">
              <button
                type="button"
                className={`dt-tag-pill size-xs clickable ${tagFilter === '' ? 'active-neutral' : 'neutral'}`}
                onClick={() => setTagFilter('')}
              >
                All ({hosts.length})
              </button>
              {allTags.map((t) => (
                <TagPill
                  key={t.tag}
                  tag={t.tag}
                  count={t.count}
                  size="xs"
                  active={tagFilter.toLowerCase() === t.tag.toLowerCase()}
                  onClick={() =>
                    setTagFilter((cur) =>
                      cur.toLowerCase() === t.tag.toLowerCase() ? '' : t.tag
                    )
                  }
                />
              ))}
            </div>
          )}

          <div className="dt-host-select-list">
            {extraTopOptions.length > 0 && !query.trim() && !tagFilter && (
              <div className="dt-host-select-group">
                {extraTopOptions.map((opt) => (
                  <button
                    key={opt.value || '__top__'}
                    type="button"
                    role="option"
                    aria-selected={value === opt.value}
                    className={`dt-host-select-opt ${value === opt.value ? 'selected' : ''}`}
                    onClick={() => pick(opt.value)}
                  >
                    <div className="dt-host-opt-main">
                      <span className="dt-host-opt-name">{opt.label}</span>
                      {opt.sub && <span className="dt-host-opt-sub">{opt.sub}</span>}
                    </div>
                    {value === opt.value && <LuCheck size={13} className="dt-host-opt-check" />}
                  </button>
                ))}
              </div>
            )}

            {filteredHosts.length === 0 ? (
              <div className="dt-host-select-empty">No matching SSH hosts</div>
            ) : (
              grouped.map((g) => (
                <div key={g.tag} className="dt-host-select-group">
                  <div className="dt-host-select-group-head">
                    <LuFolder size={10} style={g.color ? { color: g.color } : undefined} />
                    <span style={g.color ? { color: g.color } : undefined}>
                      {g.untagged ? 'Ungrouped' : g.tag}
                    </span>
                    <span className="dt-host-group-cnt">{g.hosts.length}</span>
                  </div>
                  {g.hosts.map((h) => {
                    const optVal = getVal(h);
                    const isSel = optVal === value || h.alias === value;
                    const hTags = getHostTags(h, hostMeta);
                    return (
                      <button
                        key={`${g.tag}-${h.alias}`}
                        type="button"
                        role="option"
                        aria-selected={isSel}
                        className={`dt-host-select-opt ${isSel ? 'selected' : ''}`}
                        onClick={() => pick(optVal)}
                      >
                        <LuServer size={12} className="dt-host-opt-ico" />
                        <div className="dt-host-opt-main">
                          <div className="dt-host-opt-top">
                            <span className="dt-host-opt-name">{h.alias}</span>
                            {hTags.slice(0, 3).map((t) => (
                              <TagPill key={t} tag={t} size="xs" />
                            ))}
                          </div>
                          <span className="dt-host-opt-sub">
                            {h.user ? `${h.user}@` : ''}
                            {h.hostName || h.alias}
                          </span>
                        </div>
                        {isSel && <LuCheck size={13} className="dt-host-opt-check" />}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Quick Tag / Bulk Tag modal for editing tags on 1 or multiple SSH hosts at once.
 */
export function TagEditorModal({
  aliases = [],
  hostMeta = {},
  allTags = [],
  onSaveSingle,
  onBulkUpdate,
  onClose,
}) {
  const isBulk = aliases.length > 1;
  const singleAlias = aliases[0] || '';
  const [singleTags, setSingleTags] = useState(() =>
    isBulk ? [] : getHostTags(singleAlias, hostMeta)
  );
  const [addTags, setAddTags] = useState([]);
  const [removeTags, setRemoveTags] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const existingOnSelection = useMemo(() => {
    const map = new Map();
    for (const a of aliases) {
      for (const t of getHostTags(a, hostMeta)) {
        const k = t.toLowerCase();
        map.set(k, (map.get(k) || { tag: t, count: 0 }));
        map.get(k).count += 1;
      }
    }
    return [...map.values()];
  }, [aliases, hostMeta]);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!isBulk) {
        await onSaveSingle?.(singleAlias, singleTags);
      } else {
        await onBulkUpdate?.({ aliases, addTags, removeTags });
      }
      onClose?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal dt-tag-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <LuFolder size={15} />
            <h3>
              {isBulk
                ? `Manage Groups (${aliases.length} hosts)`
                : `Groups · ${singleAlias}`}
            </h3>
          </div>
          <button type="button" className="icon-btn-xs" onClick={onClose} aria-label="Close">
            <LuX size={15} />
          </button>
        </div>

        <form className="dt-tag-modal-body" onSubmit={submit}>
          {error && <div className="form-error">{error}</div>}

          {!isBulk ? (
            <div className="dt-tag-field">
              <label>Groups for {singleAlias}</label>
              <TagChipInput
                value={singleTags}
                onChange={setSingleTags}
                suggestions={allTags}
                autoFocus
              />
            </div>
          ) : (
            <>
              <div className="dt-tag-field">
                <label>Add groups to all {aliases.length} selected hosts</label>
                <TagChipInput
                  value={addTags}
                  onChange={setAddTags}
                  suggestions={allTags}
                  placeholder="Type groups to add (Enter or comma)…"
                  autoFocus
                />
              </div>
              {existingOnSelection.length > 0 && (
                <div className="dt-tag-field">
                  <label>Remove groups from selected hosts (click to mark)</label>
                  <div className="dt-tag-remove-list">
                    {existingOnSelection.map((item) => {
                      const marked = removeTags.some(
                        (r) => r.toLowerCase() === item.tag.toLowerCase()
                      );
                      return (
                        <button
                          key={item.tag}
                          type="button"
                          className={`dt-tag-rem-chip ${marked ? 'marked' : ''}`}
                          onClick={() =>
                            setRemoveTags((prev) =>
                              marked
                                ? prev.filter((r) => r.toLowerCase() !== item.tag.toLowerCase())
                                : [...prev, item.tag]
                            )
                          }
                        >
                          <span>{item.tag}</span>
                          <span className="dt-tag-count">{item.count}</span>
                          {marked && <LuX size={11} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="dt-tag-modal-foot">
            <button type="button" className="hosts-tool-btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="hosts-tool-btn primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Groups'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
