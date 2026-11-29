import {
  DEFAULT_SPATIAL_8D_PARAMS,
  Spatial8DParams,
  sanitizeSpatial8DParams,
} from './types.js';

export const SPATIAL_8D_STORAGE_KEY = 'aura_spatial_8d_v1';

/**
 * Carica in modo difensivo lo stato Spatial 8D/16D da localStorage dedicata.
 * Completamente isolata da sessionPersistence.ts e dspTonePersistence.ts.
 */
export function loadSpatial8DState(): Spatial8DParams {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_SPATIAL_8D_PARAMS };
    }
    const raw = window.localStorage.getItem(SPATIAL_8D_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_SPATIAL_8D_PARAMS };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_SPATIAL_8D_PARAMS };
    }
    return sanitizeSpatial8DParams(parsed as Partial<Spatial8DParams>);
  } catch {
    return { ...DEFAULT_SPATIAL_8D_PARAMS };
  }
}

/**
 * Persiste lo stato Spatial 8D/16D in localStorage dedicata.
 */
export function saveSpatial8DState(params: Spatial8DParams): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    const payload = sanitizeSpatial8DParams(params);
    window.localStorage.setItem(SPATIAL_8D_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignora errori di accesso o quota su localStorage
  }
}
