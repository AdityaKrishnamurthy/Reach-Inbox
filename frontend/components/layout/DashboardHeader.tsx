'use client';

// Shared header used at the top of each email list view (Scheduled/Sent/
// Archived/Trash/Starred). Provides a debounced search input, a status/sort
// filter popover, and a manual refresh button, reporting changes back up via
// callback props rather than owning any list data itself.

import React, { useCallback, useState, useEffect, useRef } from 'react';
import { useDismiss } from '@/lib/use-dismiss';
import { Search, SlidersHorizontal, RotateCw, X, Check } from 'lucide-react';

export interface FilterOptions {
  status?: string;
  sort?: 'asc' | 'desc';
}

interface DashboardHeaderProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  filterOptions?: FilterOptions;
  onFilterChange?: (filters: FilterOptions) => void;
  allowedStatuses?: { label: string; value: string }[];
  /** The page's natural order; only a different order counts as an active filter. */
  defaultSort?: 'asc' | 'desc';
}

export const DashboardHeader: React.FC<DashboardHeaderProps> = ({
  searchValue,
  onSearchChange,
  onRefresh,
  isRefreshing = false,
  filterOptions = { status: 'all', sort: 'desc' },
  onFilterChange,
  defaultSort = 'desc',
  allowedStatuses = [
    { label: 'All Statuses', value: 'all' },
    { label: 'Sent Only', value: 'sent' },
    { label: 'Failed Only', value: 'failed' },
  ],
}) => {
  const [localValue, setLocalValue] = useState(searchValue);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const filterDropdownRef = useRef<HTMLDivElement>(null);

  // Sync external search value if changed from outside
  useEffect(() => {
    setLocalValue(searchValue);
  }, [searchValue]);

  // Click outside or Escape closes the filter popover
  const closeFilter = useCallback(() => setIsFilterOpen(false), []);
  useDismiss(filterDropdownRef, isFilterOpen, closeFilter);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setLocalValue(val);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      onSearchChange(val);
    }, 250);
  };

  const handleClear = () => {
    setLocalValue('');
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    onSearchChange('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      onSearchChange(localValue);
    } else if (e.key === 'Escape') {
      handleClear();
    }
  };

  const isFilterActive =
    (filterOptions.status && filterOptions.status !== 'all') ||
    (filterOptions.sort || defaultSort) !== defaultSort;

  return (
    <header className="h-16 px-6 border-b border-gray-200 bg-white flex items-center justify-between gap-4 select-none relative z-20">
      {/* Search Input */}
      <div className="flex-1 max-w-lg">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={localValue}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            placeholder="Search emails, recipients, subjects..."
            className="w-full pl-10 pr-9 py-2 bg-gray-50 hover:bg-gray-100/80 focus:bg-white border border-gray-200 rounded-full text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500 transition-all"
          />
          {localValue && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1 text-gray-400 hover:text-gray-600 rounded-full absolute right-3 top-1/2 -translate-y-1/2 transition-colors"
              title="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Action Affordances */}
      <div className="flex items-center gap-2">
        {/* Filter Button & Dropdown */}
        <div className="relative" ref={filterDropdownRef}>
          <button
            type="button"
            onClick={() => setIsFilterOpen(!isFilterOpen)}
            aria-label="Filter and sort"
            aria-haspopup="true"
            aria-expanded={isFilterOpen}
            className={`p-2 rounded-full transition-colors relative ${
              isFilterOpen || isFilterActive
                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100'
            }`}
            title="Filter and Sort"
          >
            <SlidersHorizontal className="w-4 h-4" />
            {isFilterActive && (
              <span className="w-2 h-2 rounded-full bg-emerald-600 absolute top-1 right-1" />
            )}
          </button>

          {isFilterOpen && onFilterChange && (
            <div className="absolute right-0 mt-2 w-60 bg-white border border-gray-200 rounded-xl shadow-[0_12px_32px_-12px_rgba(16,24,40,0.22),0_2px_6px_-2px_rgba(16,24,40,0.08)] p-1 z-30 text-xs pop-in">
              <div className="px-2.5 pt-1.5 pb-2 font-semibold text-gray-900 border-b border-gray-100 flex items-center justify-between">
                <span>Filter & Sort</span>
                {isFilterActive && (
                  <button
                    onClick={() => {
                      onFilterChange({ status: 'all', sort: defaultSort });
                    }}
                    className="text-[11px] text-emerald-600 hover:underline font-normal"
                  >
                    Reset
                  </button>
                )}
              </div>

              {/* Status Filter */}
              <div className="py-1 border-b border-gray-100">
                <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-gray-500">
                  Status
                </div>
                {allowedStatuses.map((st) => {
                  const isSelected = (filterOptions.status || 'all') === st.value;
                  return (
                    <button
                      key={st.value}
                      onClick={() => {
                        onFilterChange({ ...filterOptions, status: st.value });
                      }}
                      className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 hover:bg-gray-100 transition-colors text-left ${
                        isSelected ? 'text-emerald-800 font-medium bg-emerald-50' : 'text-gray-700'
                      }`}
                    >
                      <span>{st.label}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-emerald-600" />}
                    </button>
                  );
                })}
              </div>

              {/* Sort Order */}
              <div className="pt-1">
                <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-gray-500">
                  Sort by time
                </div>
                <button
                  onClick={() => onFilterChange({ ...filterOptions, sort: 'desc' })}
                  className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 hover:bg-gray-100 transition-colors text-left ${
                    (filterOptions.sort || defaultSort) === 'desc'
                      ? 'text-emerald-800 font-medium bg-emerald-50'
                      : 'text-gray-700'
                  }`}
                >
                  <span>Newest First</span>
                  {(filterOptions.sort || defaultSort) === 'desc' && (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  )}
                </button>
                <button
                  onClick={() => onFilterChange({ ...filterOptions, sort: 'asc' })}
                  className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 hover:bg-gray-100 transition-colors text-left ${
                    (filterOptions.sort || defaultSort) === 'asc'
                      ? 'text-emerald-800 font-medium bg-emerald-50'
                      : 'text-gray-700'
                  }`}
                >
                  <span>Oldest First</span>
                  {(filterOptions.sort || defaultSort) === 'asc' && (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  )}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Reload / Refresh Button */}
        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          aria-label="Refresh"
          className="p-2 rounded-full text-gray-500 hover:text-gray-900 hover:bg-gray-100 transition-colors disabled:opacity-50 active:scale-95"
          title="Refresh List & Statuses"
        >
          <RotateCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-emerald-600' : ''}`} />
        </button>
      </div>
    </header>
  );
};
