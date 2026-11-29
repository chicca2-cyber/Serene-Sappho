import {
  DEFAULT_DSP_PARAMS,
  DspPresetId,
  DspTonePersistedState,
  sanitizeDspParams,
} from './types.js';

export const DSP_STORAGE_KEY = 'aura_dsp_tone_v1';

const VALID_PRESET_IDS = new Set<string>(['flat', 'warm', 'vocal', 'loudness', 'bright', 'custom']);

function isValidPresetId(value: unknown): value is DspPresetId {
  return typeof value === 'string' && VALID_PRESET_IDS.has(value);
}

/**
 * Carica in modo difensivo la configurazione DSP da localStorage dedicata.
 * Completamente isolata da sessionPersistence.ts e sicura in ambienti headless.
 */
export function loadDspToneState(): DspTonePersistedState {
  const fallback: DspTonePersistedState = {
    presetId: 'flat',
    params: { ...DEFAULT_DSP_PARAMS },
  };

  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return fallback;
    }
    const raw = window.localStorage.getItem(DSP_STORAGE_KEY);
    if (!raw) {
      return fallback;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fallback;
    }

    return {
      presetId: isValidPresetId(parsed.presetId) ? parsed.presetId : 'flat',
      params: sanitizeDspParams(parsed.params),
    };
  } catch {
    return fallback;
  }
}

/**
 * Persiste la configurazione DSP in localStorage dedicata.
 */
export function saveDspToneState(state: DspTonePersistedState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }

    const payload: DspTonePersistedState = {
      presetId: isValidPresetId(state.presetId) ? state.presetId : 'custom',
      params: sanitizeDspParams(state.params),
    };

    window.localStorage.setItem(DSP_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignora errori di accesso o quota su localStorage
  }
}
