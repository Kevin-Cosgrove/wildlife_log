import { ArrowRight, Calendar, Camera, MapPin, Sparkles, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CATEGORY_LABELS, HABITAT_LABELS, formatDexNumber } from '../dex/labels';
import { CATEGORY_MARKER_STYLES } from './mapConfig';
import type { MapSighting } from './types';

export interface SelectedSightingSheetProps {
  sighting: MapSighting;
  onClose: () => void;
}

function formatObservedDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(parsed);
}

export function SelectedSightingSheet({
  sighting,
  onClose,
}: SelectedSightingSheetProps) {
  const categoryStyle =
    CATEGORY_MARKER_STYLES[sighting.category] ?? CATEGORY_MARKER_STYLES.fish;
  const speciesPath = `/regions/${encodeURIComponent(sighting.region_id)}/species/${encodeURIComponent(sighting.scientific_name)}`;

  return (
    <aside
      aria-label={`${sighting.common_name} sighting details`}
      data-testid="selected-sighting-sheet"
      className="pointer-events-auto absolute inset-x-3 bottom-3 z-[500] max-h-[calc(100%-24px)] overflow-y-auto rounded-2xl border-2 border-gulf-deep/25 bg-surface p-4 shadow-xl sm:bottom-4 sm:left-auto sm:right-4 sm:w-[380px]"
    >
      <div className="flex items-start gap-3">
        {/* Sighting thumbnail */}
        <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border-2 border-border-coastal bg-sand">
          {sighting.thumbnail_url ? (
            <img
              src={sighting.thumbnail_url}
              alt={`${sighting.common_name} sighting thumbnail`}
              className="h-full w-full object-cover"
              loading="lazy"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-ink-muted">
              <Camera className="h-6 w-6" aria-hidden="true" />
            </div>
          )}
        </div>

        {/* Species header + badges */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {sighting.dex_number > 0 && (
              <span className="rounded-md bg-gulf-light px-2 py-0.5 text-xs font-extrabold text-gulf-deep">
                {formatDexNumber(sighting.dex_number)}
              </span>
            )}
            {sighting.is_bonus && (
              <span className="inline-flex items-center gap-1 rounded-md bg-coral-light px-2 py-0.5 text-xs font-extrabold text-coral">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                Bonus
              </span>
            )}
            <span
              className={`rounded-md px-2 py-0.5 text-xs font-extrabold ${categoryStyle.badgeBg} ${categoryStyle.badgeText}`}
            >
              {CATEGORY_LABELS[sighting.category]}
            </span>
            <span className="rounded-md border border-border-coastal bg-sand px-2 py-0.5 text-xs font-bold text-ink-muted">
              {HABITAT_LABELS[sighting.habitat_type]}
            </span>
          </div>

          <h2 className="mt-1 truncate text-base font-extrabold leading-tight text-gulf-deep">
            {sighting.common_name}
          </h2>
          <p className="truncate text-xs font-medium italic text-ink-muted">
            {sighting.scientific_display_name}
          </p>
        </div>

        {/* Dismiss button (>= 44px touch target) */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sighting details"
          className="-mr-1 -mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted transition hover:bg-gulf-light hover:text-gulf-deep"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Sighting metadata */}
      <dl className="mt-3 space-y-1.5 rounded-xl border border-border-coastal bg-sand px-3 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-ink">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-gulf-mid" aria-hidden="true" />
          <dt className="sr-only">Observed date</dt>
          <dd className="font-bold">{formatObservedDate(sighting.observed_at)}</dd>
        </div>

        {sighting.location_label && (
          <div className="flex items-center gap-2 text-ink">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-mangrove" aria-hidden="true" />
            <dt className="sr-only">Location</dt>
            <dd className="font-semibold">{sighting.location_label}</dd>
          </div>
        )}

        {sighting.notes && (
          <div className="pt-1 text-ink-muted">
            <dt className="sr-only">Notes</dt>
            <dd className="leading-relaxed font-medium text-ink">{sighting.notes}</dd>
          </div>
        )}
      </dl>

      {/* Primary species detail navigation action (>= 44px touch target) */}
      <div className="mt-3">
        <Link
          to={speciesPath}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gulf-deep px-4 py-2.5 text-sm font-extrabold text-white shadow-xs transition hover:bg-mangrove"
        >
          <span>View Species</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </aside>
  );
}
