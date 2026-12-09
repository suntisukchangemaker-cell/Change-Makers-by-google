import React, { useId, useMemo, useRef, useState } from 'react';
import { AtSign, X } from 'lucide-react';
import type { OrgMember } from '../types';
import { sanitizePlainText } from '../lib/sanitize';

interface MentionInputProps {
  id?: string;
  label: string;
  hint?: string;
  members: OrgMember[];
  value: string[];
  onChange: (uids: string[]) => void;
  max?: number;
  placeholder?: string;
  error?: string;
}

/**
 * Pick org members by typing "@" followed by a name or email.
 * The stored value is a list of uids; chips show the member names.
 */
export const MentionInput: React.FC<MentionInputProps> = ({
  id,
  label,
  hint,
  members,
  value,
  onChange,
  max = 50,
  placeholder = 'พิมพ์ @ ตามด้วยชื่อหรืออีเมล...',
  error,
}) => {
  const autoId = useId();
  const inputId = id || `mention-${autoId}`;
  const listboxId = `${inputId}-listbox`;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState('');
  const [query, setQuery] = useState<string | null>(null);

  const memberByUid = useMemo(() => {
    const map = new Map<string, OrgMember>();
    for (const m of members) {
      if (!map.has(m.uid)) map.set(m.uid, m);
    }
    return map;
  }, [members]);

  const normalizedQuery = (query ?? '').trim().toLowerCase();
  const suggestions = useMemo(() => {
    if (query === null) return [];
    return members
      .filter((m, idx, all) => all.findIndex((x) => x.uid === m.uid) === idx)
      .filter((m) => !value.includes(m.uid))
      .filter((m) => {
        if (!normalizedQuery) return true;
        const name = (m.displayName || '').toLowerCase();
        const email = (m.email || '').toLowerCase();
        return name.includes(normalizedQuery) || email.includes(normalizedQuery);
      })
      .slice(0, 8);
  }, [members, value, query, normalizedQuery]);

  const addMember = (uid: string) => {
    if (value.includes(uid) || value.length >= max) return;
    onChange([...value, uid]);
    setText('');
    setQuery(null);
    inputRef.current?.focus();
  };

  const removeMember = (uid: string) => {
    onChange(value.filter((x) => x !== uid));
  };

  const handleTextChange = (next: string) => {
    setText(next);
    const at = next.lastIndexOf('@');
    setQuery(at === -1 ? null : next.slice(at + 1));
  };

  return (
    <div>
      <label htmlFor={inputId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
        {label}
      </label>
      <div className="mt-1 rounded-lg border border-slate-300 bg-white p-2 focus-within:border-blue-500 dark:border-slate-700 dark:bg-slate-950">
        {value.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {value.map((uid) => {
              const member = memberByUid.get(uid);
              return (
                <span
                  key={uid}
                  className="inline-flex max-w-full items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
                >
                  <span className="truncate">
                    {sanitizePlainText(member?.displayName || uid)}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeMember(uid)}
                    className="shrink-0 rounded-full p-0.5 text-blue-600 hover:bg-blue-100 hover:text-rose-600 dark:hover:bg-blue-900"
                    aria-label={`เอา ${sanitizePlainText(member?.displayName || uid)} ออก`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        <div className="relative flex items-center gap-1.5">
          <AtSign className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            value={text}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && suggestions.length > 0) {
                e.preventDefault();
                addMember(suggestions[0].uid);
              } else if (e.key === 'Escape') {
                setQuery(null);
              } else if (e.key === 'Backspace' && text === '' && value.length > 0) {
                removeMember(value[value.length - 1]);
              }
            }}
            role="combobox"
            aria-expanded={query !== null && suggestions.length > 0}
            aria-controls={listboxId}
            aria-autocomplete="list"
            autoComplete="off"
            placeholder={placeholder}
            className="min-h-[36px] min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
          {query !== null && suggestions.length > 0 && (
            <ul
              id={listboxId}
              role="listbox"
              className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
            >
              {suggestions.map((m, idx) => (
                <li key={m.uid} role="option" aria-selected={idx === 0}>
                  <button
                    type="button"
                    onClick={() => addMember(m.uid)}
                    className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-blue-50 dark:hover:bg-slate-800"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {sanitizePlainText(m.displayName || m.uid)}
                    </span>
                    {m.email && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">{m.email}</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {hint && <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>}
      {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
    </div>
  );
};
