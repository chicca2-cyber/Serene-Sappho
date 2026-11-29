export type Spatial8DMode = 'off' | '8d' | '16d';

export interface Spatial8DParams {
  intensity: number;
  lastNonZeroIntensity: number;
}

export const SPATIAL_8D_LIMITS = {
  minIntensity: 0,
  maxIntensity: 100,
  split16dThreshold: 50,
} as const;

export const DEFAULT_SPATIAL_8D_PARAMS: Spatial8DParams = {
  intensity: 0,
  lastNonZeroIntensity: 35,
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback)
      ? Object.is(fallback, -0)
        ? 0
        : Math.round(fallback)
      : min;

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return safeFallback;
  }

  const rounded = Math.round(Math.max(min, Math.min(max, value)));
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function getSpatial8DMode(intensity: number): Spatial8DMode {
  const safe = clampInt(intensity, 0, 100, 0);
  if (safe <= 0) return 'off';
  if (safe <= SPATIAL_8D_LIMITS.split16dThreshold) return '8d';
  return '16d';
}

export function sanitizeSpatial8DParams(
  raw: Partial<Spatial8DParams> | null | undefined
): Spatial8DParams {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SPATIAL_8D_PARAMS };
  }

  const intensity = clampInt(
    raw.intensity,
    SPATIAL_8D_LIMITS.minIntensity,
    SPATIAL_8D_LIMITS.maxIntensity,
    DEFAULT_SPATIAL_8D_PARAMS.intensity
  );

  const rawLastNonZero = clampInt(
    raw.lastNonZeroIntensity,
    1,
    SPATIAL_8D_LIMITS.maxIntensity,
    DEFAULT_SPATIAL_8D_PARAMS.lastNonZeroIntensity
  );

  return {
    intensity,
    lastNonZeroIntensity: intensity > 0 ? intensity : rawLastNonZero,
  };
}
