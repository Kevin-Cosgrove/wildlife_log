import { Crosshair, RotateCcw } from 'lucide-react';
import { CATEGORY_LABELS, CATEGORY_ORDER, formatDexNumber } from '../dex/labels';
import type { CategoryFilter, HabitatFilter } from '../dex/types';
import type { UnlockedSpeciesOption } from './filtering';

export interface MapFilterBarProps {
  habitat: HabitatFilter;
  onHabitatChange: (value: HabitatFilter) => void;
  category: CategoryFilter;
  onCategoryChange: (value: CategoryFilter) => void;
  species: string;
  onSpeciesChange: (value: string) => void;
  speciesOptions: UnlockedSpeciesOption[];
  visibleCount: number;
  totalCount: number;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  onFitToPins: () => void;
}

const HABITAT_OPTIONS: { value: HabitatFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'land', label: 'Land' },
  { value: 'water', label: 'Water' },
];

export function MapFilterBar({
  habitat,
  onHabitatChange,
  category,
  onCategoryChange,
  species,
  onSpeciesChange,
  speciesOptions,
  visibleCount,
  totalCount,
  hasActiveFilters,
  onResetFilters,
  onFitToPins,
}: MapFilterBarProps) {
  return (
    <section
      aria-label="Filter sightings map"
      className="space-y-3 rounded-2xl border-2 border-border-coastal bg-surface p-4 shadow-sm"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        {/* Habitat segmented control */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter map by habitat"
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
                  className={`min-h-[40px] rounded-lg px-3.5 py-1.5 text-xs font-extrabold transition ${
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

          {/* Unlocked species selector */}
          <label className="flex min-w-[200px] flex-1 items-center sm:flex-none">
            <span className="sr-only">Filter by unlocked species</span>
            <select
              aria-label="Filter by unlocked species"
              value={species}
              onChange={(e) => onSpeciesChange(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-sand px-3 py-2 text-xs font-extrabold text-ink focus:border-mangrove focus:bg-surface focus:outline-none"
            >
              <option value="all">
                All Unlocked Species ({speciesOptions.length})
              </option>
              {speciesOptions.map((opt) => (
                <option key={opt.scientific_name} value={opt.scientific_name}>
                  {opt.dex_number > 0 ? `${formatDexNumber(opt.dex_number)} ` : ''}
                  {opt.common_name} ({opt.count})
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Fit to My Pins + Reset */}
        <div className="flex flex-wrap items-center gap-2">
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border-2 border-border-coastal bg-sand px-3 py-2 text-xs font-extrabold text-ink transition hover:border-gulf-mid hover:text-gulf-deep"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          )}

          <button
            type="button"
            onClick={onFitToPins}
            disabled={visibleCount === 0}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-mangrove px-3.5 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-gulf-deep disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Crosshair className="h-4 w-4" aria-hidden="true" />
            <span>Fit to My Pins</span>
          </button>
        </div>
      </div>

      {/* Category chips */}
      <div
        role="group"
        aria-label="Filter map by wildlife category"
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
        <span data-testid="map-filter-summary">
          Showing <strong className="text-ink">{visibleCount}</strong> of{' '}
          <strong className="text-ink">{totalCount}</strong>{' '}
          {totalCount === 1 ? 'pin' : 'pins'}
        </span>
      </div>
    </section>
  );
}
