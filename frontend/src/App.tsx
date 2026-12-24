import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { AuthProvider, useAuth } from './features/auth/AuthContext';
import { LoginScreen } from './features/auth/LoginScreen';
import { DexPage } from './features/dex/DexPage';
import { SightingsMapPage } from './features/map/SightingsMapPage';
import { SpeciesDetailPage } from './features/species/SpeciesDetailPage';
import { LogSightingPage } from './features/upload/LogSightingPage';
import { AccountPage } from './pages/PlaceholderPages';

function DexRoute() {
  const navigate = useNavigate();
  return (
    <DexPage
      onSelectSpecies={(regionId, scientificName) =>
        navigate(`/regions/${encodeURIComponent(regionId)}/species/${encodeURIComponent(scientificName)}`)
      }
    />
  );
}

function LogSightingRoute() {
  const navigate = useNavigate();
  return (
    <LogSightingPage
      onViewSpecies={(regionId, scientificName) =>
        navigate(`/regions/${encodeURIComponent(regionId)}/species/${encodeURIComponent(scientificName)}`)
      }
    />
  );
}

export function AppRoutes() {
  const { status } = useAuth();

  if (status === 'loading') {
    return (
      <div className="min-h-dvh bg-sand flex items-center justify-center p-6">
        <p className="text-base font-semibold text-gulf-deep" role="status">
          Loading Wildlife Dex…
        </p>
      </div>
    );
  }

  if (status !== 'authenticated') {
    return <LoginScreen />;
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<DexRoute />} />
        <Route path="/log" element={<LogSightingRoute />} />
        <Route
          path="/regions/:regionId/species/:scientificName"
          element={<SpeciesDetailPage />}
        />
        <Route path="/map" element={<SightingsMapPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
