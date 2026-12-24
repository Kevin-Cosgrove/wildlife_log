import { Search, X } from 'lucide-react';
import { CATEGORY_LABELS, CATEGORY_ORDER } from './labels';
import type {
  CategoryFilter,
  HabitatFilter,
  LockStatusFilter,
} from './types';

export interface DexFilterBarProps {
  habitat: HabitatFilter;
  onHabitatChange: (value: HabitatFilter) => void;
  category: CategoryFilter;
  onCategoryChange: (value: CategoryFilter) => void;
  status: LockStatusFilter;
  onStatusChange: (value: LockStatusFilter) => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  visibleCount: number;
  totalCount: number;
}

const HABITAT_OPTIONS: { value: HabitatFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'water', label: 'Water' },
  { value: 'land', label: 'Land' },
];

const STATUS_OPTIONS: { value: LockStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unlocked', label: 'Unlocked' },
  { value: 'locked', label: 'Locked' },
];

export function DexFilterBar({
  habitat,
  onHabitatChange,
  category,
  onCategoryChange,
  status,
  onStatusChange,
  searchQuery,
  onSearchQueryChange,
  visibleCount,
  totalCount,
}: DexFilterBarProps) {
  return (
    <section
      aria-label="Filter and search Wildlife Dex"
      className="space-y-3 rounded-2xl border-2 border-border-coastal bg-surface p-4 shadow-sm"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        {/* Spoiler-safe search over unlocked entries */}
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search unlocked species"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Search unlocked species..."
            className="min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-sand pl-10 pr-10 text-sm font-semibold text-ink placeholder:text-ink-muted focus:border-mangrove focus:bg-surface focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchQueryChange('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-ink-muted hover:bg-gulf-light hover:text-gulf-deep"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Habitat + Status segmented controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter by habitat"
            className="inline-flex rounded-xl border-2 border-border-coastal bg-sand p-0.5"
          >
            {HABITAT_OPTIONS.map((opt) => {
              const active = habitat === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onHabitatChange(opt.value)}
                  className={`min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                    active
                      ? 'bg-gulf-deep text-white shadow-xs'
                      : 'text-ink-muted hover:text-gulf-deep'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label="Filter by unlock status"
            className="inline-flex rounded-xl border-2 border-border-coastal bg-sand p-0.5"
          >
            {STATUS_OPTIONS.map((opt) => {
              const active = status === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onStatusChange(opt.value)}
                  className={`min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                    active
                      ? 'bg-mangrove text-white shadow-xs'
                      : 'text-ink-muted hover:text-mangrove'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Category chips */}
      <div
        role="group"
        aria-label="Filter by wildlife category"
        className="flex flex-wrap items-center gap-1.5"
      >
        <button
          type="button"
          aria-pressed={category === 'all'}
          onClick={() => onCategoryChange('all')}
          className={`min-h-[38px] rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
            category === 'all'
              ? 'border-gulf-deep bg-gulf-deep text-white'
              : 'border-border-coastal bg-sand text-ink hover:border-gulf-mid'
          }`}
        >
          All Categories
        </button>

        {CATEGORY_ORDER.map((cat) => {
          const active = category === cat;
          return (
            <button
              key={cat}
              type="button"
              aria-pressed={active}
              onClick={() => onCategoryChange(cat)}
              className={`min-h-[38px] rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                active
                  ? 'border-gulf-deep bg-gulf-deep text-white'
                  : 'border-border-coastal bg-sand text-ink hover:border-gulf-mid'
              }`}
            >
              {CATEGORY_LABELS[cat]}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-ink-muted">
        <span>
          Showing <strong className="text-ink">{visibleCount}</strong> of{' '}
          <strong className="text-ink">{totalCount}</strong> entries
        </span>
        {searchQuery.trim().length > 0 && (
          <span>Searching unlocked species only (locked entries stay hidden)</span>
        )}
      </div>
    </section>
  );
}
