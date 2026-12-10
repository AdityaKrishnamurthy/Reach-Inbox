'use client';

// Accessible single-select dropdown that replaces native <select> where the
// OS popup (square corners, system font) clashes with the rounded controls.
// Keyboard: Enter/Space/ArrowDown opens, arrows move, Enter picks, Escape
// closes, and typing a letter jumps to the next matching option.

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useDismiss } from '@/lib/use-dismiss';

export interface ListboxOption {
  value: string;
  label: React.ReactNode;
  /** Plain text used for type-ahead and the trigger's accessible name. */
  text?: string;
  /** Rendered after a separator, e.g. an "Add new…" action. */
  isAction?: boolean;
}

interface ListboxProps {
  value: string;
  options: ListboxOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  size?: 'sm' | 'md';
  align?: 'start' | 'end';
  className?: string;
  buttonClassName?: string;
  /** Keeps the editor selection alive while picking (rich-text toolbars). */
  preserveFocus?: boolean;
}

export const Listbox: React.FC<ListboxProps> = ({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = 'Select…',
  size = 'md',
  align = 'start',
  className = '',
  buttonClassName = '',
  preserveFocus = false,
}) => {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);

  useEffect(() => {
    if (open) {
      setActive(selectedIndex >= 0 ? selectedIndex : 0);
    }
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open]);

  const pick = (index: number) => {
    const option = options[index];
    if (!option) return;
    setOpen(false);
    if (!preserveFocus) buttonRef.current?.focus();
    onChange(option.value);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(options.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Tab') {
      setOpen(false);
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      const ch = e.key.toLowerCase();
      const start = active + 1;
      for (let k = 0; k < options.length; k++) {
        const idx = (start + k) % options.length;
        const text = (options[idx].text ?? String(options[idx].label)).toLowerCase();
        if (text.startsWith(ch)) {
          setActive(idx);
          break;
        }
      }
    }
  };

  const isSm = size === 'sm';

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={selected?.text ? `${ariaLabel}: ${selected.text}` : ariaLabel}
        onMouseDown={preserveFocus ? (e) => e.preventDefault() : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKeyDown}
        className={`group flex w-full items-center justify-between gap-2 rounded-lg text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
          isSm ? 'px-1.5 py-1 text-xs hover:bg-gray-200/70' : 'px-2 py-1.5 text-sm hover:bg-gray-50'
        } ${open ? (isSm ? 'bg-gray-200/70' : 'bg-gray-50') : ''} ${buttonClassName}`}
      >
        <span className={`min-w-0 truncate ${selected ? 'text-gray-900' : 'text-gray-400'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`shrink-0 text-gray-400 transition-transform duration-150 ${isSm ? 'h-3 w-3' : 'h-4 w-4'} ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          aria-activedescendant={`${listId}-${active}`}
          tabIndex={-1}
          onMouseDown={preserveFocus ? (e) => e.preventDefault() : undefined}
          className={`absolute z-40 mt-1.5 max-h-72 min-w-full overflow-y-auto overscroll-contain rounded-xl border border-gray-200 bg-white p-1 shadow-[0_12px_32px_-12px_rgba(16,24,40,0.22),0_2px_6px_-2px_rgba(16,24,40,0.08)] pop-in ${
            align === 'end' ? 'right-0' : 'left-0'
          } ${isSm ? 'w-40' : ''}`}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value;
            const isActive = index === active;
            return (
              <React.Fragment key={option.value}>
                {option.isAction && index > 0 && (
                  <li role="presentation" className="my-1 h-px bg-gray-100" />
                )}
                <li
                  id={`${listId}-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => pick(index)}
                  className={`flex cursor-pointer select-none items-center justify-between gap-3 rounded-lg ${
                    isSm ? 'px-2 py-1.5 text-xs' : 'px-2.5 py-2 text-sm'
                  } ${isActive ? 'bg-gray-100' : ''} ${
                    option.isAction
                      ? 'font-medium text-emerald-700'
                      : isSelected
                      ? 'font-medium text-gray-900'
                      : 'text-gray-700'
                  }`}
                >
                  <span className="min-w-0 truncate">{option.label}</span>
                  {isSelected && <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-600" />}
                </li>
              </React.Fragment>
            );
          })}
        </ul>
      )}
    </div>
  );
};
