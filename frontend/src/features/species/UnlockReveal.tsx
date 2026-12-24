import { AlertTriangle, Award, ShieldAlert, Sparkles } from 'lucide-react';
import { NATIVE_STATUS_LABELS, formatDexNumber } from '../dex/labels';
import type { CreateSightingResponse } from '../upload/types';

export interface UnlockRevealProps {
  result: CreateSightingResponse;
  onViewSpecies?: (regionId: string, scientificName: string) => void;
  onLogAnother: () => void;
}

export function UnlockReveal({
  result,
  onViewSpecies,
  onLogAnother,
}: UnlockRevealProps) {
  const { species, unlock } = result;
  const dexCode = formatDexNumber(species.dex_number);

  return (
    <section
      data-testid="unlock-reveal-card"
      aria-live="polite"
      className="animate-dex-unlock overflow-hidden rounded-3xl border-4 border-mangrove bg-surface shadow-lg"
    >
      <div className="bg-gradient-to-r from-gulf-deep via-gulf-mid to-mangrove px-5 py-4 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold uppercase tracking-wider">
            <Sparkles className="h-4 w-4 text-amber-300" aria-hidden="true" />
            <span>
              {species.is_bonus
                ? 'Bonus Discovery Unlocked!'
                : 'New Wildlife Dex Entry Unlocked!'}
            </span>
          </span>
          <span className="rounded-lg bg-white/20 px-2.5 py-0.5 font-mono text-sm font-extrabold">
            {dexCode}
          </span>
        </div>

        <h2 className="mt-2 text-2xl font-extrabold tracking-tight">
          New Wildlife Dex Entry Unlocked: {species.common_name}
        </h2>
        <p className="text-sm italic text-gulf-light">{species.scientific_display_name}</p>
      </div>

      {species.trophy_photo_url && (
        <div className="relative aspect-[16/10] w-full bg-gulf-light">
          <img
            src={species.trophy_photo_url}
            alt={species.common_name}
            className="h-full w-full object-cover"
          />
          <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-gulf-deep/90 px-3 py-1 text-xs font-extrabold text-white shadow-sm">
            <Award className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            <span>Trophy Photo Set</span>
          </span>
        </div>
      )}

      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full px-3 py-1 text-xs font-extrabold text-white ${
              species.native_status === 'invasive'
                ? 'bg-coral'
                : species.native_status === 'migratory'
                  ? 'bg-gulf-mid'
                  : 'bg-mangrove'
            }`}
          >
            {NATIVE_STATUS_LABELS[species.native_status]}
          </span>

          {species.is_bonus && (
            <span className="inline-flex items-center gap-1 rounded-full bg-coral px-3 py-1 text-xs font-extrabold text-white">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Bonus Discovery</span>
            </span>
          )}

          {species.is_venomous_or_hazardous && (
            <span className="inline-flex items-center gap-1 rounded-full bg-coral-light px-3 py-1 text-xs font-extrabold text-coral ring-1 ring-coral/40">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Venomous / Hazardous</span>
            </span>
          )}

          {species.regulation_note && (
            <span className="inline-flex items-center gap-1 rounded-full bg-gulf-light px-3 py-1 text-xs font-extrabold text-gulf-deep">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Regulations Noted</span>
            </span>
          )}
        </div>

        <p className="text-sm leading-relaxed text-ink">{species.blurb}</p>

        <dl className="grid grid-cols-1 gap-2 rounded-2xl border border-border-coastal bg-sand p-3.5 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-extrabold uppercase tracking-wide text-ink-muted">Average Size</dt>
            <dd className="mt-0.5 font-bold text-ink">{species.size_summary}</dd>
          </div>
          <div>
            <dt className="font-extrabold uppercase tracking-wide text-ink-muted">Average Weight</dt>
            <dd className="mt-0.5 font-bold text-ink">{species.weight_summary}</dd>
          </div>
        </dl>

        <p className="text-xs font-semibold text-ink-muted">
          {unlock.sighting_count} {unlock.sighting_count === 1 ? 'sighting' : 'sightings'} logged
        </p>

        <div className="flex flex-wrap gap-3 pt-1">
          {onViewSpecies && (
            <button
              type="button"
              onClick={() => onViewSpecies(species.region_id, species.scientific_name)}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-xl bg-gulf-deep px-5 py-3 text-sm font-extrabold text-white transition hover:bg-mangrove sm:flex-none"
            >
              View Full Species Entry
            </button>
          )}
          <button
            type="button"
            onClick={onLogAnother}
            className="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-xl border-2 border-border-coastal bg-sand px-5 py-3 text-sm font-extrabold text-gulf-deep transition hover:border-gulf-deep sm:flex-none"
          >
            Log Another Sighting
          </button>
        </div>
      </div>
    </section>
  );
}
