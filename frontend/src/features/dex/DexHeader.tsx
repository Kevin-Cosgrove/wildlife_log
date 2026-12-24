import { BookOpen, Globe2, Sparkles } from 'lucide-react';
import { CATEGORY_ORDER, CATEGORY_SHORT_LABELS } from './labels';
import { ProgressRing } from './ProgressRing';
import type { DexSummary, RegionMetadata } from './types';

export interface DexHeaderProps {
  regionDisplayName: string;
  regions: RegionMetadata[];
  selectedRegionId: string;
  onSelectRegion: (regionId: string) => void;
  summary: DexSummary | null;
}

export function DexHeader({
  regionDisplayName,
  regions,
  selectedRegionId,
  onSelectRegion,
  summary,
}: DexHeaderProps) {
  const overallUnlocked = summary?.unlocked_seeded ?? 0;
  const overallTotal = summary?.total_seeded ?? 0;
  const landUnlocked = summary?.habitats.land.unlocked ?? 0;
  const landTotal = summary?.habitats.land.total ?? 0;
  const waterUnlocked = summary?.habitats.water.unlocked ?? 0;
  const waterTotal = summary?.habitats.water.total ?? 0;
  const bonusUnlocked = summary?.bonus_unlocked ?? 0;

  return (
    <section className="space-y-4 rounded-2xl border-2 border-border-coastal bg-surface p-5 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gulf-deep text-white">
            <BookOpen className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-gulf-deep sm:text-2xl">
              {regionDisplayName} Wildlife Dex
            </h1>
            <p className="text-xs font-semibold text-ink-muted sm:text-sm">
              Discover and unlock native and invasive wildlife across land and water
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {regions.length > 1 ? (
            <label className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-border-coastal bg-sand px-3 py-1.5 text-sm font-bold text-gulf-deep">
              <Globe2 className="h-4 w-4 text-mangrove" aria-hidden="true" />
              <span className="sr-only">Select region</span>
              <select
                aria-label="Active region"
                value={selectedRegionId}
                onChange={(e) => onSelectRegion(e.target.value)}
                className="bg-transparent font-bold text-gulf-deep focus:outline-none"
              >
                {regions.map((region) => (
                  <option key={region.region_id} value={region.region_id}>
                    {region.display_name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-border-coastal bg-sand px-3 py-1.5 text-xs font-bold text-gulf-deep">
              <Globe2 className="h-4 w-4 text-mangrove" aria-hidden="true" />
              <span>{regionDisplayName}</span>
            </span>
          )}

          <div
            data-testid="bonus-count-badge"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border-2 border-coral/30 bg-coral-light px-3 py-1.5 text-xs font-extrabold text-coral"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>
              +{bonusUnlocked} Bonus{' '}
              {bonusUnlocked === 1 ? 'Discovery' : 'Discoveries'}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <ProgressRing
          label="Overall Dex"
          unlocked={overallUnlocked}
          total={overallTotal}
          strokeColorClass="stroke-gulf-deep"
          testId="progress-ring-overall"
        />
        <ProgressRing
          label="Water Wildlife"
          unlocked={waterUnlocked}
          total={waterTotal}
          strokeColorClass="stroke-gulf-mid"
          testId="progress-ring-water"
        />
        <ProgressRing
          label="Land Wildlife"
          unlocked={landUnlocked}
          total={landTotal}
          strokeColorClass="stroke-mangrove"
          testId="progress-ring-land"
        />
      </div>

      {summary && (
        <div
          aria-label="Category completion breakdown"
          className="flex flex-wrap gap-2 border-t border-border-coastal/70 pt-3"
        >
          {CATEGORY_ORDER.map((category) => {
            const count = summary.categories[category] ?? { total: 0, unlocked: 0 };
            return (
              <span
                key={category}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border-coastal bg-sand px-2.5 py-1 text-xs font-bold text-ink"
              >
                <span className="text-ink-muted">
                  {CATEGORY_SHORT_LABELS[category]}
                </span>
                <span className="font-extrabold text-gulf-deep">
                  {count.unlocked}/{count.total}
                </span>
              </span>
            );
          })}
        </div>
      )}
    </section>
  );
}
