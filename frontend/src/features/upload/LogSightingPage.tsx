import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  Compass,
  Image as ImageIcon,
  Loader2,
  PenLine,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { DEFAULT_REGION_ID } from '../dex/hooks';
import { CATEGORY_SHORT_LABELS, formatDexNumber } from '../dex/labels';
import {
  LocationPicker,
  type GeolocationProvider,
  type LocationSource,
  type SightingCoords,
} from '../map/LocationPicker';
import { UnlockReveal } from '../species/UnlockReveal';
import {
  createSighting,
  identifyWildlifePhoto,
  requestPresignedUpload,
  uploadBlobToS3,
} from './api';
import { preparePhotoForUpload, type PreparedPhoto } from './photoPrep';
import type {
  CreateSightingPayload,
  CreateSightingResponse,
  IdentifyCandidate,
  IdentifyResponse,
  PresignResponse,
} from './types';

function toDateTimeLocalValue(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDateTimeLocalValue(localValue: string, fallbackIso: string): string {
  if (!localValue.trim()) return fallbackIso;
  const parsed = new Date(localValue);
  if (Number.isNaN(parsed.getTime())) return fallbackIso;
  return parsed.toISOString();
}

export interface LogSightingServiceDeps {
  preparePhoto?: (file: File) => Promise<PreparedPhoto>;
  presignUpload?: (
    token: string,
    params: { content_type: string; content_length: number },
  ) => Promise<PresignResponse>;
  uploadToS3?: (
    uploadUrl: string,
    blob: Blob,
    contentType: string,
    onProgress?: (percent: number) => void,
  ) => Promise<void>;
  identifyPhoto?: (
    regionId: string,
    uploadKey: string,
    token: string,
  ) => Promise<IdentifyResponse>;
  submitSighting?: (
    regionId: string,
    payload: CreateSightingPayload,
    token: string,
  ) => Promise<CreateSightingResponse>;
}

export interface LogSightingPageProps {
  regionId?: string;
  regionDisplayName?: string;
  services?: LogSightingServiceDeps;
  geolocationProvider?: GeolocationProvider | null;
  onSightingSaved?: (result: CreateSightingResponse) => void;
  onViewSpecies?: (regionId: string, scientificName: string) => void;
}

type FlowStage = 'select' | 'processing' | 'rejected' | 'confirm' | 'saved';

export function LogSightingPage({
  regionId = DEFAULT_REGION_ID,
  regionDisplayName = 'Southwest Florida',
  services,
  geolocationProvider,
  onSightingSaved,
  onViewSpecies,
}: LogSightingPageProps = {}) {
  const { user } = useAuth();
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [stage, setStage] = useState<FlowStage>('select');
  const [statusLabel, setStatusLabel] = useState<string>('');
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [preparedPhoto, setPreparedPhoto] = useState<PreparedPhoto | null>(null);
  const [identifyResult, setIdentifyResult] = useState<IdentifyResponse | null>(null);

  // Selection state: either a candidate scientific_name or '__manual__'
  const [selectedMode, setSelectedMode] = useState<'candidate' | 'manual'>('candidate');
  const [selectedScientificName, setSelectedScientificName] = useState<string>('');
  const [manualSpeciesInput, setManualSpeciesInput] = useState<string>('');

  // Editable sighting fields
  const [observedAtLocal, setObservedAtLocal] = useState<string>('');
  const [locationLabel, setLocationLabel] = useState<string>('');
  const [pickedCoords, setPickedCoords] = useState<SightingCoords>({ lat: null, lng: null });
  const [locationSource, setLocationSource] = useState<LocationSource>('none');
  const [locationError, setLocationError] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>('');

  const [saving, setSaving] = useState<boolean>(false);
  const [savedResult, setSavedResult] = useState<CreateSightingResponse | null>(null);

  const prepareFn = services?.preparePhoto ?? ((file: File) => preparePhotoForUpload(file));
  const presignFn = services?.presignUpload ?? requestPresignedUpload;
  const uploadFn = services?.uploadToS3 ?? uploadBlobToS3;
  const identifyFn = services?.identifyPhoto ?? identifyWildlifePhoto;
  const createFn = services?.submitSighting ?? createSighting;

  const resetFlow = () => {
    setStage('select');
    setStatusLabel('');
    setUploadProgress(0);
    setErrorMessage(null);
    setPreparedPhoto(null);
    setIdentifyResult(null);
    setSelectedMode('candidate');
    setSelectedScientificName('');
    setManualSpeciesInput('');
    setObservedAtLocal('');
    setLocationLabel('');
    setPickedCoords({ lat: null, lng: null });
    setLocationSource('none');
    setLocationError(false);
    setNotes('');
    setSaving(false);
    setSavedResult(null);
  };

  const handleFileChosen = async (file: File | null | undefined) => {
    if (!file) return;
    const token = user?.token;
    if (!token) {
      setErrorMessage('Please sign in again before uploading a photo.');
      return;
    }

    setErrorMessage(null);
    setStage('processing');
    setUploadProgress(5);
    setStatusLabel('Reading photo details & compressing…');

    try {
      const prepared = await prepareFn(file);
      setPreparedPhoto(prepared);
      setObservedAtLocal(toDateTimeLocalValue(prepared.metadata.observedAt));
      const hasExtractedGps =
        prepared.metadata.lat !== null && prepared.metadata.lng !== null;
      setPickedCoords({
        lat: hasExtractedGps ? prepared.metadata.lat : null,
        lng: hasExtractedGps ? prepared.metadata.lng : null,
      });
      setLocationSource(hasExtractedGps ? 'exif' : 'none');
      setLocationError(false);

      setStatusLabel('Preparing secure upload…');
      setUploadProgress(15);
      const presign = await presignFn(token, {
        content_type: prepared.contentType,
        content_length: prepared.sizeBytes,
      });

      setStatusLabel('Uploading photo…');
      await uploadFn(presign.upload_url, prepared.blob, prepared.contentType, (pct) => {
        setUploadProgress(Math.max(20, Math.min(90, Math.round(20 + pct * 0.7))));
      });

      setStatusLabel(`Identifying ${regionDisplayName} wildlife…`);
      setUploadProgress(95);
      const idResp = await identifyFn(regionId, presign.upload_key, token);
      setIdentifyResult(idResp);
      setUploadProgress(100);

      if (!idResp.valid_in_region || !idResp.top_match) {
        setStage('rejected');
        return;
      }

      setSelectedMode('candidate');
      setSelectedScientificName(idResp.top_match.scientific_name);
      setStage('confirm');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to process and identify photo.',
      );
      setStage('select');
    }
  };

  const allCandidates: IdentifyCandidate[] = identifyResult?.candidates ?? [];
  const selectedCandidate =
    allCandidates.find((c) => c.scientific_name === selectedScientificName) ??
    identifyResult?.top_match ??
    null;

  const handleConfirmSighting = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!identifyResult || !preparedPhoto || !user?.token) return;

    if (selectedMode === 'manual' && !manualSpeciesInput.trim()) {
      setErrorMessage('Enter the wildlife species name to use a manual override.');
      return;
    }

    if (locationError) {
      setErrorMessage('Fix the latitude and longitude coordinates or leave both blank.');
      return;
    }

    setSaving(true);
    setErrorMessage(null);

    const observedAtIso = fromDateTimeLocalValue(
      observedAtLocal,
      preparedPhoto.metadata.observedAt,
    );

    const payload: CreateSightingPayload = {
      upload_key: identifyResult.upload_key,
      observed_at: observedAtIso,
      location_label: locationLabel.trim() || null,
      lat: pickedCoords.lat,
      lng: pickedCoords.lng,
      notes: notes.trim(),
    };

    if (selectedMode === 'manual') {
      payload.manual_species_name = manualSpeciesInput.trim();
    } else if (selectedCandidate) {
      payload.scientific_name = selectedCandidate.scientific_name;
      payload.scientific_display_name = selectedCandidate.scientific_display_name;
      payload.common_name = selectedCandidate.common_name;
      payload.category = selectedCandidate.category;
      payload.habitat_type = selectedCandidate.habitat_type;
    }

    try {
      const result = await createFn(regionId, payload, user.token);
      setSavedResult(result);
      setStage('saved');
      onSightingSaved?.(result);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to save sighting. Please retry.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-border-coastal bg-surface p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-mangrove text-white">
            <Camera className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-gulf-deep">
              Log a Sighting
            </h1>
            <p className="text-xs font-semibold text-ink-muted">
              Active region: <span className="text-mangrove">{regionDisplayName}</span>
            </p>
          </div>
        </div>

        {stage !== 'select' && stage !== 'processing' && (
          <button
            type="button"
            onClick={resetFlow}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-border-coastal bg-sand px-3.5 py-2 text-xs font-extrabold text-gulf-deep transition hover:border-gulf-deep"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Start Over</span>
          </button>
        )}
      </header>

      {errorMessage && (
        <section
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border-2 border-coral/40 bg-coral-light p-4 text-sm text-ink"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-coral" aria-hidden="true" />
          <p className="font-semibold text-coral">{errorMessage}</p>
        </section>
      )}

      {stage === 'select' && (
        <section className="space-y-4 rounded-2xl border-2 border-border-coastal bg-surface p-6 shadow-sm">
          <div>
            <h2 className="text-base font-extrabold text-gulf-deep">
              Snap or select a wildlife photo
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              Original photo capture date and GPS coordinates are extracted privately on your device before compression for fast upload on the water.
            </p>
          </div>

          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            aria-label="Take a photo with camera"
            className="sr-only"
            onChange={(e) => {
              void handleFileChosen(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <input
            ref={galleryInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            aria-label="Choose photo from camera roll"
            className="sr-only"
            onChange={(e) => {
              void handleFileChosen(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="flex min-h-[56px] items-center justify-center gap-2.5 rounded-xl bg-mangrove px-5 py-3.5 text-base font-extrabold text-white shadow-sm transition hover:bg-gulf-deep"
            >
              <Camera className="h-5 w-5" aria-hidden="true" />
              <span>Take Photo</span>
            </button>

            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              className="flex min-h-[56px] items-center justify-center gap-2.5 rounded-xl border-2 border-gulf-deep bg-gulf-light px-5 py-3.5 text-base font-extrabold text-gulf-deep shadow-xs transition hover:bg-gulf-deep hover:text-white"
            >
              <ImageIcon className="h-5 w-5" aria-hidden="true" />
              <span>Choose from Camera Roll</span>
            </button>
          </div>
        </section>
      )}

      {stage === 'processing' && (
        <section
          aria-live="polite"
          className="space-y-4 rounded-2xl border-2 border-border-coastal bg-surface p-6 shadow-sm"
        >
          {preparedPhoto?.previewUrl && (
            <div className="overflow-hidden rounded-xl border border-border-coastal bg-gulf-light">
              <img
                src={preparedPhoto.previewUrl}
                alt="Selected wildlife photo preview"
                className="max-h-72 w-full object-contain"
              />
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm font-bold text-gulf-deep">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-mangrove" aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>
              <span>{uploadProgress}%</span>
            </div>

            <div
              role="progressbar"
              aria-valuenow={uploadProgress}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-3 w-full overflow-hidden rounded-full bg-gulf-light"
            >
              <div
                className="h-full rounded-full bg-mangrove transition-all duration-300"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        </section>
      )}

      {stage === 'rejected' && identifyResult && (
        <section
          data-testid="out-of-region-screen"
          className="space-y-4 rounded-2xl border-2 border-coral/50 bg-surface p-6 shadow-sm"
        >
          {preparedPhoto?.previewUrl && (
            <div className="overflow-hidden rounded-xl border border-border-coastal bg-sand">
              <img
                src={preparedPhoto.previewUrl}
                alt="Uploaded photo preview"
                className="max-h-64 w-full object-contain"
              />
            </div>
          )}

          <div className="flex items-start gap-3 rounded-xl bg-coral-light p-4">
            <Compass className="mt-0.5 h-6 w-6 shrink-0 text-coral" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="text-base font-extrabold text-coral">
                {identifyResult.is_wildlife
                  ? `Not found in ${identifyResult.region_display_name || regionDisplayName}`
                  : 'No wild wildlife detected'}
              </h2>
              <p className="text-sm font-medium text-ink">
                {identifyResult.rejection_reason}
              </p>
              <p className="text-xs text-ink-muted">
                No Wildlife Dex entry was unlocked. Try another photo of wild local wildlife.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={resetFlow}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-gulf-deep px-5 py-3 text-base font-extrabold text-white transition hover:bg-mangrove sm:w-auto"
          >
            <Camera className="h-5 w-5" aria-hidden="true" />
            <span>Try Another Photo</span>
          </button>
        </section>
      )}

      {stage === 'confirm' && identifyResult && preparedPhoto && (
        <form onSubmit={handleConfirmSighting} className="space-y-5">
          <section className="overflow-hidden rounded-2xl border-2 border-border-coastal bg-surface shadow-sm">
            <div className="relative bg-gulf-deep/5">
              {preparedPhoto.previewUrl && (
                <img
                  src={preparedPhoto.previewUrl}
                  alt="Uploaded wildlife sighting"
                  className="max-h-80 w-full object-contain"
                />
              )}
              <div className="flex flex-wrap items-center gap-2 border-t border-border-coastal bg-sand px-4 py-2.5 text-xs font-bold text-ink-muted">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5 text-gulf-deep" aria-hidden="true" />
                  {preparedPhoto.metadata.hasExifDate
                    ? 'Capture date loaded from photo EXIF'
                    : 'Using current date (no photo EXIF date)'}
                </span>
              </div>
            </div>
          </section>

          <section
            aria-label="Confirm species identification"
            className="space-y-3 rounded-2xl border-2 border-border-coastal bg-surface p-5 shadow-sm"
          >
            <div>
              <h2 className="text-base font-extrabold text-gulf-deep">
                Confirm Species Identification
              </h2>
              <p className="text-xs font-medium text-ink-muted">
                Verify the top match, pick a closer lookalike below, or enter a species manually.
              </p>
            </div>

            <div className="space-y-2.5" role="radiogroup" aria-label="AI species candidates">
              {allCandidates.map((cand, index) => {
                const isSelected =
                  selectedMode === 'candidate' &&
                  selectedScientificName === cand.scientific_name;
                const pct = Math.round(cand.confidence * 100);
                return (
                  <button
                    key={cand.scientific_name}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    data-testid={`candidate-option-${cand.scientific_name}`}
                    onClick={() => {
                      setSelectedMode('candidate');
                      setSelectedScientificName(cand.scientific_name);
                      setErrorMessage(null);
                    }}
                    className={`w-full rounded-xl border-2 p-4 text-left transition ${
                      isSelected
                        ? 'border-mangrove bg-mangrove-light/60 shadow-xs'
                        : 'border-border-coastal bg-sand/50 hover:border-gulf-mid'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-extrabold text-ink">
                            {cand.common_name}
                          </span>
                          {index === 0 && (
                            <span className="rounded-full bg-gulf-deep px-2 py-0.5 text-[11px] font-extrabold text-white">
                              Top Match
                            </span>
                          )}
                          {cand.is_bonus ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-coral px-2 py-0.5 text-[11px] font-extrabold text-white">
                              <Sparkles className="h-3 w-3" aria-hidden="true" />
                              Bonus Discovery
                            </span>
                          ) : (
                            cand.dex_number !== null && (
                              <span className="rounded-full bg-gulf-light px-2 py-0.5 font-mono text-[11px] font-extrabold text-gulf-deep">
                                {formatDexNumber(cand.dex_number)}
                              </span>
                            )
                          )}
                        </div>
                        <p className="text-xs italic text-ink-muted">
                          {cand.scientific_display_name} · {CATEGORY_SHORT_LABELS[cand.category]}
                        </p>
                      </div>

                      <span className="rounded-lg bg-surface px-2.5 py-1 text-xs font-extrabold text-gulf-deep ring-1 ring-border-coastal">
                        {pct}% match
                      </span>
                    </div>

                    {cand.brief_distinguishing_note && (
                      <p className="mt-2 text-xs font-medium text-ink-muted">
                        {cand.brief_distinguishing_note}
                      </p>
                    )}
                  </button>
                );
              })}

              <div
                className={`rounded-xl border-2 p-4 transition ${
                  selectedMode === 'manual'
                    ? 'border-mangrove bg-mangrove-light/50'
                    : 'border-border-coastal bg-sand/40'
                }`}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedMode === 'manual'}
                  data-testid="manual-override-option"
                  onClick={() => {
                    setSelectedMode('manual');
                    setErrorMessage(null);
                  }}
                  className="flex w-full items-center gap-2 text-left text-sm font-extrabold text-gulf-deep"
                >
                  <PenLine className="h-4 w-4 text-mangrove" aria-hidden="true" />
                  <span>Enter a different species manually</span>
                </button>

                {selectedMode === 'manual' && (
                  <div className="mt-3">
                    <label
                      htmlFor="manual-species-input"
                      className="block text-xs font-bold text-ink-muted"
                    >
                      Species common or scientific name
                    </label>
                    <input
                      id="manual-species-input"
                      type="text"
                      value={manualSpeciesInput}
                      onChange={(e) => setManualSpeciesInput(e.target.value)}
                      placeholder="e.g., Florida Cottonmouth or Agkistrodon conanti"
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-surface px-3.5 py-2 text-sm font-semibold text-ink focus:border-mangrove focus:outline-none"
                    />
                  </div>
                )}
              </div>
            </div>
          </section>

          <section
            aria-label="Sighting details"
            className="space-y-4 rounded-2xl border-2 border-border-coastal bg-surface p-5 shadow-sm"
          >
            <h2 className="text-base font-extrabold text-gulf-deep">Field Journal Details</h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="sighting-observed-at"
                  className="block text-xs font-extrabold uppercase tracking-wide text-ink-muted"
                >
                  Date &amp; Time Observed
                </label>
                <input
                  id="sighting-observed-at"
                  type="datetime-local"
                  value={observedAtLocal}
                  onChange={(e) => setObservedAtLocal(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-sand px-3 py-2 text-sm font-semibold text-ink focus:border-mangrove focus:bg-surface focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sighting-location-label"
                  className="block text-xs font-extrabold uppercase tracking-wide text-ink-muted"
                >
                  Area / Location Label
                </label>
                <input
                  id="sighting-location-label"
                  type="text"
                  value={locationLabel}
                  onChange={(e) => setLocationLabel(e.target.value)}
                  placeholder="e.g., Pine Island Sound, Sanibel Causeway"
                  maxLength={160}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-sand px-3 py-2 text-sm font-semibold text-ink focus:border-mangrove focus:bg-surface focus:outline-none"
                />
              </div>
            </div>

            <LocationPicker
              regionId={regionId}
              value={pickedCoords}
              source={locationSource}
              emptyLabel="No GPS found in photo (optional)"
              idPrefix="confirm-pin"
              geolocationProvider={geolocationProvider}
              onValidationChange={setLocationError}
              onChange={(next, nextSource) => {
                setPickedCoords(next);
                setLocationSource(nextSource);
              }}
            />

            <div>
              <label
                htmlFor="sighting-notes"
                className="block text-xs font-extrabold uppercase tracking-wide text-ink-muted"
              >
                Notes (optional)
              </label>
              <textarea
                id="sighting-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Bait used, behavior, relocation details, tide conditions…"
                maxLength={2000}
                className="mt-1.5 w-full rounded-xl border-2 border-border-coastal bg-sand px-3.5 py-2.5 text-sm font-medium text-ink focus:border-mangrove focus:bg-surface focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={saving || locationError}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-mangrove px-5 py-3 text-base font-extrabold text-white shadow-sm transition hover:bg-gulf-deep disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  <span>Saving Sighting &amp; Enriching Profile…</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  <span>Confirm &amp; Log Sighting</span>
                </>
              )}
            </button>
          </section>
        </form>
      )}

      {stage === 'saved' && savedResult && (
        <div data-testid="sighting-saved-confirmation">
          {savedResult.newly_unlocked ? (
            <UnlockReveal
              result={savedResult}
              onViewSpecies={onViewSpecies}
              onLogAnother={resetFlow}
            />
          ) : (
            <section className="space-y-4 rounded-2xl border-2 border-mangrove bg-surface p-6 shadow-sm">
              <div className="flex items-center gap-3 text-mangrove">
                <CheckCircle2 className="h-7 w-7 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-lg font-extrabold text-gulf-deep">
                    Sighting Logged for {savedResult.species.common_name}
                  </h2>
                  <p className="text-xs font-semibold text-ink-muted">
                    {formatDexNumber(savedResult.species.dex_number)} ·{' '}
                    {savedResult.species.scientific_display_name} ·{' '}
                    {savedResult.unlock.sighting_count}{' '}
                    {savedResult.unlock.sighting_count === 1 ? 'sighting' : 'sightings'} logged
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                {onViewSpecies && (
                  <button
                    type="button"
                    onClick={() =>
                      onViewSpecies(
                        savedResult.species.region_id,
                        savedResult.species.scientific_name,
                      )
                    }
                    className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-gulf-deep px-5 py-2.5 text-sm font-extrabold text-white transition hover:bg-mangrove"
                  >
                    View Species Profile
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetFlow}
                  className="inline-flex min-h-[48px] items-center justify-center rounded-xl border-2 border-border-coastal bg-sand px-5 py-2.5 text-sm font-extrabold text-gulf-deep transition hover:border-gulf-deep"
                >
                  Log Another Sighting
                </button>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
