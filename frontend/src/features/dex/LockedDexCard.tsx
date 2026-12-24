import {
  Bird,
  Bug,
  Fish,
  Lock,
  PawPrint,
  Trees,
  Turtle,
  Waves,
} from 'lucide-react';
import {
  CATEGORY_SHORT_LABELS,
  HABITAT_LABELS,
  formatDexNumber,
} from './labels';
import type { HabitatType, LockedDexEntry, WildlifeCategory } from './types';

function CategoryIcon({ category }: { category: WildlifeCategory }) {
  switch (category) {
    case 'fish':
      return <Fish className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'reptile_amphibian':
      return <Turtle className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'mammal':
      return <PawPrint className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'bird':
      return <Bird className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'invertebrate':
      return <Bug className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

function HabitatBadge({ habitat }: { habitat: HabitatType }) {
  const styles =
    habitat === 'water'
      ? 'bg-gulf-light text-gulf-deep border-gulf-mid/30'
      : habitat === 'land'
        ? 'bg-mangrove-light text-mangrove border-mangrove/30'
        : 'bg-sand text-gulf-deep border-gulf-mid/40';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${styles}`}
    >
      {habitat === 'water' && <Waves className="h-3 w-3" aria-hidden="true" />}
      {habitat === 'land' && <Trees className="h-3 w-3" aria-hidden="true" />}
      {habitat === 'both' && (
        <>
          <Trees className="h-3 w-3" aria-hidden="true" />
          <Waves className="h-3 w-3" aria-hidden="true" />
        </>
      )}
      <span>{HABITAT_LABELS[habitat]}</span>
    </span>
  );
}

export interface LockedDexCardProps {
  entry: LockedDexEntry;
}

export function LockedDexCard({ entry }: LockedDexCardProps) {
  const dexCode = formatDexNumber(entry.dex_number);
  const categoryLabel = CATEGORY_SHORT_LABELS[entry.category];
  const habitatLabel = HABITAT_LABELS[entry.habitat_type];

  return (
    <article
      aria-label={`Locked wildlife slot ${dexCode}, ${categoryLabel}, ${habitatLabel}`}
      data-testid={`locked-dex-card-${entry.dex_number}`}
      className="flex flex-col justify-between rounded-2xl border-2 border-dashed border-border-coastal bg-surface/90 p-3.5 shadow-xs transition"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xs font-extrabold tracking-wide text-ink-muted">
          {dexCode}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-sand px-2 py-0.5 text-[11px] font-bold text-ink-muted">
          <Lock className="h-3 w-3" aria-hidden="true" />
          <span>Locked</span>
        </span>
      </div>

      <div className="my-4 flex flex-col items-center justify-center rounded-xl border border-border-coastal/80 bg-sand px-3 py-6 text-center">
        <span className="font-mono text-lg font-extrabold tracking-widest text-gulf-deep">
          {dexCode} ???
        </span>
        <span className="mt-1 text-xs font-medium text-ink-muted">
          Undiscovered
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded-full border border-border-coastal bg-surface px-2 py-0.5 text-[11px] font-bold text-ink">
          <CategoryIcon category={entry.category} />
          <span>{categoryLabel}</span>
        </span>
        <HabitatBadge habitat={entry.habitat_type} />
      </div>
    </article>
  );
}
