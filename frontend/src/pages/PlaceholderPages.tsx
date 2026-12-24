import { BookOpen, Camera, LogOut, MapPin, ShieldCheck } from 'lucide-react';
import { useAuth } from '../features/auth/AuthContext';

export function DexPlaceholderPage() {
  return (
    <section className="rounded-2xl border-2 border-border-coastal bg-surface p-6 shadow-sm">
      <div className="flex items-center gap-3 text-gulf-deep">
        <BookOpen className="h-6 w-6" aria-hidden="true" />
        <h1 className="text-xl font-bold">Southwest Florida Wildlife Dex</h1>
      </div>
      <p className="mt-2 text-sm text-ink-muted">
        Your Coastal Field-Dex catalog is ready to connect. Locked land and water wildlife entries will appear here once the regional catalog change is applied.
      </p>
    </section>
  );
}

export function LogSightingPlaceholderPage() {
  return (
    <section className="rounded-2xl border-2 border-border-coastal bg-surface p-6 shadow-sm">
      <div className="flex items-center gap-3 text-mangrove">
        <Camera className="h-6 w-6" aria-hidden="true" />
        <h1 className="text-xl font-bold">Log a Sighting</h1>
      </div>
      <p className="mt-2 text-sm text-ink-muted">
        Photo upload, EXIF date/GPS capture, AI species identification, and confirm-or-pick unlocking will live here.
      </p>
    </section>
  );
}

export function MapPlaceholderPage() {
  return (
    <section className="rounded-2xl border-2 border-border-coastal bg-surface p-6 shadow-sm">
      <div className="flex items-center gap-3 text-gulf-deep">
        <MapPin className="h-6 w-6" aria-hidden="true" />
        <h1 className="text-xl font-bold">Private Sightings Map</h1>
      </div>
      <p className="mt-2 text-sm text-ink-muted">
        Your private Southwest Florida sightings map will display geo-tagged catches and wildlife relocations here.
      </p>
    </section>
  );
}

export function AccountPage() {
  const { user, signOut } = useAuth();

  return (
    <section className="space-y-4 rounded-2xl border-2 border-border-coastal bg-surface p-6 shadow-sm">
      <div className="flex items-center gap-3 text-gulf-deep">
        <ShieldCheck className="h-6 w-6" aria-hidden="true" />
        <h1 className="text-xl font-bold">Account</h1>
      </div>

      <dl className="divide-y divide-border-coastal rounded-xl border border-border-coastal bg-sand px-4 text-sm">
        <div className="flex justify-between gap-4 py-3">
          <dt className="font-semibold text-ink-muted">Email</dt>
          <dd className="font-bold text-ink">{user?.email ?? '—'}</dd>
        </div>
        <div className="flex justify-between gap-4 py-3">
          <dt className="font-semibold text-ink-muted">Active Region</dt>
          <dd className="font-bold text-mangrove">Southwest Florida</dd>
        </div>
      </dl>

      <button
        type="button"
        onClick={signOut}
        className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-coral px-4 py-3 text-base font-bold text-white shadow-sm transition hover:bg-gulf-deep sm:w-auto"
      >
        <LogOut className="h-5 w-5" aria-hidden="true" />
        <span>Sign Out</span>
      </button>
    </section>
  );
}
