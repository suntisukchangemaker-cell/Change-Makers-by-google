import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search } from 'lucide-react';

export interface SearchableSelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface SearchableSelectProps {
  value: string;
  options: SearchableSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyOptionLabel?: string;
  disabled?: boolean;
  allowCreate?: boolean;
  createLabel?: (query: string) => string;
  onCreate?: (query: string) => void | Promise<void>;
  ariaLabel?: string;
  id?: string;
}

/**
 * Accessible searchable dropdown (combobox-lite) used for categories and
 * linked events in the CMS. Click the trigger, type to filter, pick an option.
 */
export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  options,
  onChange,
  placeholder = '-- เลือก --',
  searchPlaceholder = 'ค้นหา...',
  emptyOptionLabel,
  disabled = false,
  allowCreate = false,
  createLabel,
  onCreate,
  ariaLabel,
  id,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || (o.hint || '').toLowerCase().includes(q)
    );
  }, [options, query]);

  const canCreate =
    allowCreate &&
    query.trim().length >= 2 &&
    !options.some((o) => o.label.trim().toLowerCase() === query.trim().toLowerCase());

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={wrapperRef} className="relative">
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="mt-1 flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 text-left text-sm text-slate-900 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
      >
        <span className={selected ? 'truncate' : 'truncate text-slate-400'}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {open && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              autoFocus
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="min-h-[40px] w-full rounded-md border border-slate-300 bg-white pl-8 pr-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <ul role="listbox" className="mt-1.5 max-h-60 overflow-y-auto">
            {emptyOptionLabel !== undefined && (
              <li>
                <button
                  type="button"
                  role="option"
                  aria-selected={value === ''}
                  onClick={() => pick('')}
                  className="flex min-h-[40px] w-full items-center justify-between rounded px-2 text-left text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {emptyOptionLabel}
                  {value === '' && <Check className="h-4 w-4 text-blue-600" />}
                </button>
              </li>
            )}
            {filtered.map((o) => (
              <li key={o.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={o.value === value}
                  onClick={() => pick(o.value)}
                  className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded px-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.hint && (
                    <span className="shrink-0 text-[11px] text-slate-400">{o.hint}</span>
                  )}
                  {o.value === value && <Check className="h-4 w-4 shrink-0 text-blue-600" />}
                </button>
              </li>
            ))}
            {filtered.length === 0 && !canCreate && (
              <li className="px-2 py-3 text-center text-xs text-slate-500">ไม่พบรายการที่ค้นหา</li>
            )}
            {canCreate && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    const result = onCreate?.(query.trim());
                    void Promise.resolve(result).finally(() => {
                      setOpen(false);
                      setQuery('');
                    });
                  }}
                  className="flex min-h-[40px] w-full items-center gap-1.5 rounded px-2 text-left text-sm font-medium text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
                >
                  <Plus className="h-4 w-4" />
                  {createLabel
                    ? createLabel(query.trim())
                    : `เพิ่ม "${query.trim()}"`}
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
};
