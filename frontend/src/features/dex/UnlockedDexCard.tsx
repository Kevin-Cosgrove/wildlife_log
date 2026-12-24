import {
  Bird,
  Bug,
  Camera,
  Fish,
  PawPrint,
  Sparkles,
  Trees,
  Turtle,
  Waves,
} from 'lucide-react';
import {
  CATEGORY_SHORT_LABELS,
  HABITAT_LABELS,
  NATIVE_STATUS_LABELS,
  formatDexNumber,
} from './labels';
import type {
  HabitatType,
  NativeStatus,
  UnlockedDexEntry,
  WildlifeCategory,
} from './types';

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

function NativeStatusBadge({ status }: { status: NativeStatus }) {
  const styles =
    status === 'invasive'
      ? 'bg-coral text-white'
      : status === 'migratory'
        ? 'bg-gulf-mid text-white'
        : 'bg-mangrove text-white';

  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-extrabold tracking-wide ${styles}`}
    >
      {NATIVE_STATUS_LABELS[status]}
    </span>
  );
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

export interface UnlockedDexCardProps {
  entry: UnlockedDexEntry;
  onSelect?: (entry: UnlockedDexEntry) => void;
}

export function UnlockedDexCard({ entry, onSelect }: UnlockedDexCardProps) {
  const dexCode = formatDexNumber(entry.dex_number);
  const sightingLabel =
    entry.sighting_count === 1
      ? '1 sighting'
      : `${entry.sighting_count} sightings`;

  return (
    <article
      aria-label={`${entry.common_name}, ${dexCode}, ${NATIVE_STATUS_LABELS[entry.native_status]}, ${sightingLabel}`}
      data-testid={`unlocked-dex-card-${entry.dex_number}`}
      onClick={onSelect ? () => onSelect(entry) : undefined}
      onKeyDown={
        onSelect
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelect(entry);
              }
            }
          : undefined
      }
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      className={`flex flex-col overflow-hidden rounded-2xl border-2 border-gulf-deep/20 bg-surface shadow-sm transition hover:border-mangrove hover:shadow-md ${
        onSelect ? 'cursor-pointer focus:outline-none focus:ring-2 focus:ring-mangrove' : ''
      }`}
    >
      <div className="relative aspect-[4/3] w-full bg-gulf-light">
        {entry.trophy_photo_url ? (
          <img
            src={entry.trophy_photo_url}
            alt={entry.common_name}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-gulf-deep/70">
            <Camera className="h-7 w-7" aria-hidden="true" />
            <span className="text-xs font-semibold">No trophy photo</span>
          </div>
        )}

        <div className="absolute left-2 top-2 flex flex-wrap items-center gap-1">
          <span className="rounded-lg bg-gulf-deep/90 px-2 py-0.5 font-mono text-xs font-extrabold text-white shadow-xs">
            {dexCode}
          </span>
          {entry.is_bonus && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-coral px-2 py-0.5 text-[11px] font-extrabold text-white shadow-xs">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              <span>Bonus</span>
            </span>
          )}
        </div>

        <div className="absolute bottom-2 right-2">
          <NativeStatusBadge status={entry.native_status} />
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5">
        <div>
          <h3 className="text-base font-extrabold leading-snug text-ink">
            {entry.common_name}
          </h3>
          <p className="text-xs italic text-ink-muted">
            {entry.scientific_display_name}
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-border-coastal bg-sand px-2 py-0.5 text-[11px] font-bold text-ink">
              <CategoryIcon category={entry.category} />
              <span>{CATEGORY_SHORT_LABELS[entry.category]}</span>
            </span>
            <HabitatBadge habitat={entry.habitat_type} />
          </div>

          <div className="flex items-center justify-between border-t border-border-coastal/60 pt-2 text-xs font-bold text-gulf-deep">
            <span>Logged</span>
            <span className="rounded-md bg-gulf-light px-2 py-0.5 font-extrabold">
              {sightingLabel}
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}
