import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  BookOpen,
  Calendar,
  ExternalLink,
  Lock,
  MapPin,
  Pencil,
  Ruler,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ApiError } from '../../lib/api';
import { useAuth } from '../auth/AuthContext';
import {
  CATEGORY_LABELS,
  HABITAT_LABELS,
  NATIVE_STATUS_LABELS,
  formatDexNumber,
} from '../dex/labels';
import {
  LocationPicker,
  type GeolocationProvider,
  type LocationSource,
  type SightingCoords,
} from '../map/LocationPicker';
import type { SightingRecord } from '../upload/types';
import {
  deleteSighting,
  fetchSpeciesDetail,
  patchSighting,
  setSpeciesTrophyPhoto,
} from './api';
import type {
  DeleteSightingResponse,
  SetTrophyResponse,
  SpeciesDetailResponse,
  UpdateSightingPayload,
  UpdateSightingResponse,
} from './types';

function formatDisplayDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function toDateTimeLocal(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface SpeciesDetailServiceDeps {
  getDetail?: (
    regionId: string,
    scientificName: string,
    token: string,
  ) => Promise<SpeciesDetailResponse>;
  updateSighting?: (
    sightingId: string,
    payload: UpdateSightingPayload,
    token: string,
  ) => Promise<UpdateSightingResponse>;
  removeSighting?: (
    sightingId: string,
    token: string,
  ) => Promise<DeleteSightingResponse>;
  setTrophy?: (
    regionId: string,
    scientificName: string,
    sightingId: string,
    token: string,
  ) => Promise<SetTrophyResponse>;
}

export interface SpeciesDetailPageProps {
  regionId?: string;
  scientificName?: string;
  services?: SpeciesDetailServiceDeps;
  geolocationProvider?: GeolocationProvider | null;
  onBack?: () => void;
  onRelocked?: () => void;
}

export function SpeciesDetailPage({
  regionId: propRegionId,
  scientificName: propScientificName,
  services,
  geolocationProvider,
  onBack,
  onRelocked,
}: SpeciesDetailPageProps = {}) {
  const params = useParams<{ regionId?: string; scientificName?: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();

  const regionId = propRegionId ?? params.regionId ?? 'swfl';
  const scientificName = propScientificName ?? params.scientificName ?? '';

  const getDetailFn = services?.getDetail ?? fetchSpeciesDetail;
  const updateFn = services?.updateSighting ?? patchSighting;
  const removeFn = services?.removeSighting ?? deleteSighting;
  const setTrophyFn = services?.setTrophy ?? setSpeciesTrophyPhoto;

  const [detail, setDetail] = useState<SpeciesDetailResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [lockedError, setLockedError] = useState<boolean>(false);
  const [relockedNotice, setRelockedNotice] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDateLocal, setEditDateLocal] = useState<string>('');
  const [editLocation, setEditLocation] = useState<string>('');
  const [editCoords, setEditCoords] = useState<SightingCoords>({ lat: null, lng: null });
  const [editLocationSource, setEditLocationSource] = useState<LocationSource>('none');
  const [editLocationError, setEditLocationError] = useState<boolean>(false);
  const [editNotes, setEditNotes] = useState<string>('');
  const [busySightingId, setBusySightingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!user?.token || !scientificName) return;
    setLoading(true);
    setErrorMessage(null);
    setLockedError(false);

    try {
      const resp = await getDetailFn(regionId, scientificName, user.token);
      setDetail(resp);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setLockedError(true);
      } else {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load species profile.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [getDetailFn, regionId, scientificName, user?.token]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleBack = () => {
    if (onBack) {
      onBack();
    } else {
      navigate('/');
    }
  };

  const startEdit = (sighting: SightingRecord) => {
    const hasCoords =
      typeof sighting.lat === 'number' &&
      Number.isFinite(sighting.lat) &&
      typeof sighting.lng === 'number' &&
      Number.isFinite(sighting.lng);
    setEditingId(sighting.sighting_id);
    setEditDateLocal(toDateTimeLocal(sighting.observed_at));
    setEditLocation(sighting.location_label ?? '');
    setEditCoords({
      lat: hasCoords ? sighting.lat : null,
      lng: hasCoords ? sighting.lng : null,
    });
    setEditLocationSource(hasCoords ? 'manual' : 'none');
    setEditLocationError(false);
    setEditNotes(sighting.notes ?? '');
    setConfirmDeleteId(null);
    setErrorMessage(null);
  };

  const handleSaveEdit = async (sightingId: string, originalObservedAt: string) => {
    if (!user?.token || editLocationError) return;
    setBusySightingId(sightingId);
    setErrorMessage(null);

    const parsedDate = editDateLocal ? new Date(editDateLocal) : null;
    const observedAtIso =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? parsedDate.toISOString()
        : originalObservedAt;

    try {
      const res = await updateFn(
        sightingId,
        {
          observed_at: observedAtIso,
          location_label: editLocation.trim() || null,
          lat: editCoords.lat,
          lng: editCoords.lng,
          notes: editNotes.trim(),
        },
        user.token,
      );

      setDetail((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          sightings: prev.sightings.map((s) =>
            s.sighting_id === sightingId ? { ...s, ...res.sighting, is_trophy: s.is_trophy } : s,
          ),
        };
      });
      setEditingId(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update sighting.');
    } finally {
      setBusySightingId(null);
    }
  };

  const handleSetTrophy = async (sightingId: string) => {
    if (!user?.token || !detail) return;
    setBusySightingId(sightingId);
    setErrorMessage(null);

    try {
      const res = await setTrophyFn(regionId, detail.species.scientific_name, sightingId, user.token);
      setDetail((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          species: {
            ...prev.species,
            trophy_photo_url: res.trophy_photo_url,
          },
          unlock: {
            ...prev.unlock,
            trophy_photo_key: res.trophy_photo_key,
            trophy_photo_url: res.trophy_photo_url,
            trophy_sighting_id: res.trophy_sighting_id,
          },
          sightings: prev.sightings.map((s) => ({
            ...s,
            is_trophy: s.sighting_id === res.trophy_sighting_id,
          })),
        };
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update trophy photo.');
    } finally {
      setBusySightingId(null);
    }
  };

  const handleDeleteSighting = async (sightingId: string) => {
    if (!user?.token) return;
    setBusySightingId(sightingId);
    setErrorMessage(null);

    try {
      const res = await removeFn(sightingId, user.token);
      setConfirmDeleteId(null);

      if (res.relocked) {
        setDetail(null);
        setRelockedNotice(true);
        onRelocked?.();
        return;
      }

      setDetail((prev) => {
        if (!prev) return prev;
        const remaining = prev.sightings
          .filter((s) => s.sighting_id !== sightingId)
          .map((s) => ({
            ...s,
            is_trophy: s.sighting_id === res.new_trophy_sighting_id,
          }));
        return {
          ...prev,
          species: {
            ...prev.species,
            trophy_photo_url: res.new_trophy_photo_url ?? prev.species.trophy_photo_url,
          },
          unlock: {
            ...prev.unlock,
            sighting_count: res.remaining_sightings,
            trophy_photo_url: res.new_trophy_photo_url ?? prev.unlock.trophy_photo_url,
            trophy_sighting_id: res.new_trophy_sighting_id ?? prev.unlock.trophy_sighting_id,
          },
          sightings: remaining,
        };
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to delete sighting.');
    } finally {
      setBusySightingId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4" aria-label="Loading species details">
        <div className="h-64 animate-pulse rounded-2xl border-2 border-border-coastal bg-surface" />
        <div className="h-40 animate-pulse rounded-2xl border-2 border-border-coastal bg-surface" />
      </div>
    );
  }

  if (relockedNotice) {
    return (
      <section
        data-testid="species-relocked-notice"
        className="space-y-4 rounded-2xl border-2 border-border-coastal bg-surface p-6 text-center shadow-sm"
      >
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sand text-gulf-deep">
          <Lock className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-extrabold text-gulf-deep">Species Returned to Locked State</h1>
        <p className="text-sm text-ink-muted">
          Your last sighting for this species was deleted. Log a new photo sighting anytime to unlock it again.
        </p>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gulf-deep px-5 py-2.5 text-sm font-extrabold text-white transition hover:bg-mangrove"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Wildlife Dex</span>
        </button>
      </section>
    );
  }

  if (lockedError) {
    return (
      <section
        data-testid="species-locked-state"
        className="space-y-4 rounded-2xl border-2 border-border-coastal bg-surface p-6 text-center shadow-sm"
      >
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gulf-light text-gulf-deep">
          <Lock className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-extrabold text-gulf-deep">Wildlife Dex Entry Locked</h1>
        <p className="text-sm text-ink-muted">
          Snap and confirm a sighting of this wildlife species to unlock its profile and field notes.
        </p>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gulf-deep px-5 py-2.5 text-sm font-extrabold text-white transition hover:bg-mangrove"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Wildlife Dex</span>
        </button>
      </section>
    );
  }

  if (!detail) {
    return (
      <section role="alert" className="space-y-4 rounded-2xl border-2 border-coral/40 bg-coral-light p-6">
        <p className="font-extrabold text-coral">{errorMessage ?? 'Species profile unavailable.'}</p>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gulf-deep px-4 py-2 text-sm font-bold text-white"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Wildlife Dex</span>
        </button>
      </section>
    );
  }

  const { species, unlock, sightings } = detail;
  const dexCode = formatDexNumber(species.dex_number);

  return (
    <div className="space-y-5">
      <div>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-border-coastal bg-surface px-3.5 py-2 text-sm font-extrabold text-gulf-deep transition hover:border-gulf-deep"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Wildlife Dex</span>
        </button>
      </div>

      {errorMessage && (
        <section
          role="alert"
          className="flex items-center gap-2.5 rounded-2xl border-2 border-coral/40 bg-coral-light p-4 text-sm font-bold text-coral"
        >
          <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </section>
      )}

      {/* Hero Trophy Card */}
      <article className="overflow-hidden rounded-3xl border-2 border-border-coastal bg-surface shadow-sm">
        <div className="relative aspect-[16/10] w-full bg-gulf-light sm:aspect-[21/9]">
          {species.trophy_photo_url ? (
            <img
              src={species.trophy_photo_url}
              alt={`${species.common_name} trophy photo`}
              data-testid="hero-trophy-photo"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-gulf-deep/60">
              <BookOpen className="h-10 w-10" aria-hidden="true" />
            </div>
          )}

          <div className="absolute left-3 top-3 flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-gulf-deep/90 px-2.5 py-1 font-mono text-xs font-extrabold text-white shadow-xs">
              {dexCode}
            </span>
            {species.is_bonus && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-coral px-2.5 py-1 text-xs font-extrabold text-white shadow-xs">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Bonus Discovery</span>
              </span>
            )}
          </div>

          <span className="absolute bottom-3 right-3 rounded-full bg-gulf-deep/90 px-3 py-1 text-xs font-extrabold text-white">
            {unlock.sighting_count} {unlock.sighting_count === 1 ? 'sighting' : 'sightings'}
          </span>
        </div>

        <div className="space-y-4 p-5 sm:p-6">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-gulf-deep">
              {species.common_name}
            </h1>
            <p className="text-sm italic text-ink-muted">
              {species.scientific_display_name} · {CATEGORY_LABELS[species.category]} ·{' '}
              {HABITAT_LABELS[species.habitat_type]}
            </p>
          </div>

          {/* High-Contrast Field Badges */}
          <div className="flex flex-wrap items-center gap-2" aria-label="Species status badges">
            <span
              data-testid="badge-native-status"
              className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-extrabold text-white ${
                species.native_status === 'invasive'
                  ? 'bg-coral'
                  : species.native_status === 'migratory'
                    ? 'bg-gulf-mid'
                    : 'bg-mangrove'
              }`}
            >
              {NATIVE_STATUS_LABELS[species.native_status]}
            </span>

            {species.is_venomous_or_hazardous ? (
              <span
                data-testid="badge-safety"
                className="inline-flex items-center gap-1.5 rounded-full bg-coral px-3 py-1 text-xs font-extrabold text-white"
              >
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Venomous / Hazard</span>
              </span>
            ) : (
              <span
                data-testid="badge-safety"
                className="inline-flex items-center gap-1.5 rounded-full bg-mangrove-light px-3 py-1 text-xs font-extrabold text-mangrove"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Low Hazard</span>
              </span>
            )}

            {species.regulation_note && (
              <span
                data-testid="badge-regulation"
                className="inline-flex items-center gap-1.5 rounded-full bg-gulf-light px-3 py-1 text-xs font-extrabold text-gulf-deep"
              >
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Protected / Regulations</span>
              </span>
            )}
          </div>

          <p className="text-sm leading-relaxed text-ink">{species.blurb}</p>

          {/* Structured Biology & Regional Facts */}
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-border-coastal bg-sand p-3.5">
              <dt className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-ink-muted">
                <Ruler className="h-4 w-4 text-gulf-deep" aria-hidden="true" />
                <span>Average Size</span>
              </dt>
              <dd className="mt-1 text-sm font-bold text-ink">{species.size_summary}</dd>
            </div>

            <div className="rounded-2xl border border-border-coastal bg-sand p-3.5">
              <dt className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-ink-muted">
                <Scale className="h-4 w-4 text-gulf-deep" aria-hidden="true" />
                <span>Average Weight</span>
              </dt>
              <dd className="mt-1 text-sm font-bold text-ink">{species.weight_summary}</dd>
            </div>

            <div className="rounded-2xl border border-border-coastal bg-sand p-3.5 sm:col-span-2">
              <dt className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-ink-muted">
                <MapPin className="h-4 w-4 text-mangrove" aria-hidden="true" />
                <span>Where to Find Locally</span>
              </dt>
              <dd className="mt-1 text-sm font-medium text-ink">{species.regional_habitat}</dd>
            </div>

            <div
              className={`rounded-2xl border p-3.5 sm:col-span-2 ${
                species.is_venomous_or_hazardous
                  ? 'border-coral/50 bg-coral-light'
                  : 'border-border-coastal bg-sand'
              }`}
            >
              <dt className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-ink-muted">
                <AlertTriangle
                  className={`h-4 w-4 ${species.is_venomous_or_hazardous ? 'text-coral' : 'text-gulf-deep'}`}
                  aria-hidden="true"
                />
                <span>Safety &amp; Handling</span>
              </dt>
              <dd className="mt-1 text-sm font-medium text-ink">{species.safety_note}</dd>
            </div>

            {species.regulation_note && (
              <div className="rounded-2xl border border-gulf-mid/30 bg-gulf-light/60 p-3.5 sm:col-span-2">
                <dt className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-gulf-deep">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  <span>Protection &amp; Regulations</span>
                </dt>
                <dd className="mt-1 text-sm font-medium text-ink">{species.regulation_note}</dd>
              </div>
            )}
          </dl>

          {/* Grounded Citations */}
          {species.citations.length > 0 && (
            <div className="border-t border-border-coastal pt-4">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">
                Verified Sources
              </h2>
              <ul className="mt-2 flex flex-wrap gap-2">
                {species.citations.map((cit) => (
                  <li key={cit.url}>
                    <a
                      href={cit.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border-coastal bg-sand px-3 py-1.5 text-xs font-bold text-gulf-deep transition hover:border-gulf-deep hover:bg-gulf-light"
                    >
                      <span>{cit.title}</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </article>

      {/* Chronological Sighting Timeline */}
      <section aria-label="Sighting timeline" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-gulf-deep">
            Your Sightings ({sightings.length})
          </h2>
        </div>

        <div className="space-y-3">
          {sightings.map((sighting) => {
            const isEditing = editingId === sighting.sighting_id;
            const isBusy = busySightingId === sighting.sighting_id;
            const isConfirmingDelete = confirmDeleteId === sighting.sighting_id;

            return (
              <article
                key={sighting.sighting_id}
                data-testid={`sighting-card-${sighting.sighting_id}`}
                className="overflow-hidden rounded-2xl border-2 border-border-coastal bg-surface shadow-xs"
              >
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr]">
                  <div className="relative aspect-[4/3] bg-gulf-light sm:aspect-auto">
                    {(sighting.thumbnail_url || sighting.photo_url) && (
                      <img
                        src={sighting.thumbnail_url ?? sighting.photo_url ?? ''}
                        alt={`${species.common_name} sighting on ${formatDisplayDate(sighting.observed_at)}`}
                        className="h-full w-full object-cover"
                      />
                    )}
                    {sighting.is_trophy && (
                      <span
                        data-testid={`trophy-badge-${sighting.sighting_id}`}
                        className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-mangrove px-2.5 py-0.5 text-[11px] font-extrabold text-white shadow-xs"
                      >
                        <Award className="h-3 w-3" aria-hidden="true" />
                        <span>Trophy Photo</span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col justify-between gap-3 p-4">
                    {isEditing ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label
                              htmlFor={`edit-date-${sighting.sighting_id}`}
                              className="block text-xs font-extrabold text-ink-muted"
                            >
                              Date &amp; Time
                            </label>
                            <input
                              id={`edit-date-${sighting.sighting_id}`}
                              type="datetime-local"
                              value={editDateLocal}
                              onChange={(e) => setEditDateLocal(e.target.value)}
                              className="mt-1 min-h-[40px] w-full rounded-xl border-2 border-border-coastal bg-sand px-3 py-1.5 text-xs font-semibold text-ink"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`edit-location-${sighting.sighting_id}`}
                              className="block text-xs font-extrabold text-ink-muted"
                            >
                              Location Label
                            </label>
                            <input
                              id={`edit-location-${sighting.sighting_id}`}
                              type="text"
                              value={editLocation}
                              onChange={(e) => setEditLocation(e.target.value)}
                              className="mt-1 min-h-[40px] w-full rounded-xl border-2 border-border-coastal bg-sand px-3 py-1.5 text-xs font-semibold text-ink"
                            />
                          </div>
                        </div>

                        <LocationPicker
                          regionId={regionId}
                          value={editCoords}
                          source={editLocationSource}
                          emptyLabel="No map pin set (optional)"
                          idPrefix={`edit-pin-${sighting.sighting_id}`}
                          geolocationProvider={geolocationProvider}
                          onValidationChange={setEditLocationError}
                          onChange={(next, nextSource) => {
                            setEditCoords(next);
                            setEditLocationSource(nextSource);
                          }}
                        />

                        <div>
                          <label
                            htmlFor={`edit-notes-${sighting.sighting_id}`}
                            className="block text-xs font-extrabold text-ink-muted"
                          >
                            Notes
                          </label>
                          <textarea
                            id={`edit-notes-${sighting.sighting_id}`}
                            rows={2}
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            className="mt-1 w-full rounded-xl border-2 border-border-coastal bg-sand px-3 py-2 text-xs font-medium text-ink"
                          />
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy || editLocationError}
                            onClick={() =>
                              void handleSaveEdit(sighting.sighting_id, sighting.observed_at)
                            }
                            className="inline-flex min-h-[40px] items-center rounded-xl bg-mangrove px-4 py-1.5 text-xs font-extrabold text-white transition hover:bg-gulf-deep disabled:opacity-60"
                          >
                            Save Changes
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="inline-flex min-h-[40px] items-center rounded-xl border border-border-coastal bg-sand px-4 py-1.5 text-xs font-bold text-ink"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-bold text-ink-muted">
                            <span className="inline-flex items-center gap-1 text-gulf-deep">
                              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{formatDisplayDate(sighting.observed_at)}</span>
                            </span>
                            {sighting.location_label && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3.5 w-3.5 text-mangrove" aria-hidden="true" />
                                <span>{sighting.location_label}</span>
                              </span>
                            )}
                            {typeof sighting.lat === 'number' && typeof sighting.lng === 'number' ? (
                              <span
                                data-testid={`sighting-pin-badge-${sighting.sighting_id}`}
                                className="inline-flex items-center gap-1 rounded-full bg-mangrove-light px-2 py-0.5 text-[11px] font-extrabold text-mangrove"
                              >
                                <MapPin className="h-3 w-3" aria-hidden="true" />
                                <span>Pinned</span>
                              </span>
                            ) : (
                              <span
                                data-testid={`sighting-pin-badge-${sighting.sighting_id}`}
                                className="inline-flex items-center gap-1 rounded-full border border-border-coastal bg-sand px-2 py-0.5 text-[11px] font-bold text-ink-muted"
                              >
                                <MapPin className="h-3 w-3" aria-hidden="true" />
                                <span>No pin</span>
                              </span>
                            )}
                          </div>

                          {sighting.notes ? (
                            <p className="text-sm text-ink">{sighting.notes}</p>
                          ) : (
                            <p className="text-xs italic text-ink-muted">No field notes recorded.</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 border-t border-border-coastal/60 pt-3">
                          {!sighting.is_trophy && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSetTrophy(sighting.sighting_id)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-gulf-light px-3 py-1.5 text-xs font-extrabold text-gulf-deep transition hover:bg-gulf-deep hover:text-white disabled:opacity-60"
                            >
                              <Award className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Set as Trophy Photo</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => startEdit(sighting)}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-border-coastal bg-sand px-3 py-1.5 text-xs font-bold text-ink transition hover:border-gulf-deep"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>

                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteSighting(sighting.sighting_id)}
                                className="inline-flex min-h-[40px] items-center rounded-xl bg-coral px-3 py-1.5 text-xs font-extrabold text-white transition hover:bg-gulf-deep disabled:opacity-60"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="inline-flex min-h-[40px] items-center rounded-xl border border-border-coastal bg-sand px-3 py-1.5 text-xs font-bold text-ink"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(sighting.sighting_id)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-coral/30 bg-coral-light px-3 py-1.5 text-xs font-bold text-coral transition hover:bg-coral hover:text-white"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
