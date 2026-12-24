import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { fetchRegionalDex, fetchRegions } from './api';
import type { RegionalDexResponse, RegionMetadata, RegionsResponse } from './types';

export const DEFAULT_REGION_ID = 'swfl';

export interface UseRegionsOptions {
  fetcher?: (token: string) => Promise<RegionsResponse>;
  initialRegionId?: string;
}

export interface UseRegionsResult {
  regions: RegionMetadata[];
  selectedRegionId: string;
  selectedRegion: RegionMetadata | null;
  setSelectedRegionId: (regionId: string) => void;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useRegions(options: UseRegionsOptions = {}): UseRegionsResult {
  const { fetcher = fetchRegions, initialRegionId = DEFAULT_REGION_ID } = options;
  const { user } = useAuth();
  const token = user?.token ?? null;

  const [regions, setRegions] = useState<RegionMetadata[]>([]);
  const [selectedRegionId, setSelectedRegionId] = useState<string>(initialRegionId);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const refetch = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetcher(token)
      .then((res) => {
        if (cancelled) return;
        const activeRegions = res.regions ?? [];
        setRegions(activeRegions);

        if (activeRegions.length > 0) {
          setSelectedRegionId((prev) => {
            if (activeRegions.some((r) => r.region_id === prev)) {
              return prev;
            }
            if (
              res.default_region_id &&
              activeRegions.some((r) => r.region_id === res.default_region_id)
            ) {
              return res.default_region_id;
            }
            return activeRegions[0].region_id;
          });
        }
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load available wildlife regions.';
        setError(message);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fetcher, token, reloadNonce]);

  const selectedRegion =
    regions.find((r) => r.region_id === selectedRegionId) ?? null;

  return {
    regions,
    selectedRegionId,
    selectedRegion,
    setSelectedRegionId,
    loading,
    error,
    refetch,
  };
}

export interface UseRegionalDexOptions {
  fetcher?: (regionId: string, token: string) => Promise<RegionalDexResponse>;
}

export interface UseRegionalDexResult {
  data: RegionalDexResponse | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useRegionalDex(
  regionId: string,
  options: UseRegionalDexOptions = {},
): UseRegionalDexResult {
  const { fetcher = fetchRegionalDex } = options;
  const { user } = useAuth();
  const token = user?.token ?? null;

  const [data, setData] = useState<RegionalDexResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const refetch = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!token || !regionId) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetcher(regionId, token)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load the regional Wildlife Dex.';
        setData(null);
        setError(message);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fetcher, regionId, token, reloadNonce]);

  return {
    data,
    loading,
    error,
    refetch,
  };
}
