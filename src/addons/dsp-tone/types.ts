export type DspPresetId = 'flat' | 'warm' | 'vocal' | 'loudness' | 'bright' | 'custom';

export interface DspToneParams {
  bypass: boolean;
  lowDb: number;
  midDb: number;
  highDb: number;
  tiltDb: number;
  hpfEnabled: boolean;
  hpfFreqHz: number;
  lpfEnabled: boolean;
  lpfFreqHz: number;
  autoHeadroom: boolean;
}

export interface DspTonePersistedState {
  presetId: DspPresetId;
  params: DspToneParams;
}

export const DSP_LIMITS = {
  bandMinDb: -12,
  bandMaxDb: 12,
  tiltMinDb: -6,
  tiltMaxDb: 6,
  hpfMinHz: 20,
  hpfMaxHz: 120,
  lpfMinHz: 8000,
  lpfMaxHz: 20000,
} as const;

export const DEFAULT_DSP_PARAMS: DspToneParams = {
  bypass: true,
  lowDb: 0,
  midDb: 0,
  highDb: 0,
  tiltDb: 0,
  hpfEnabled: false,
  hpfFreqHz: 30,
  lpfEnabled: false,
  lpfFreqHz: 18000,
  autoHeadroom: true,
};

function clampFinite(value: unknown, min: number, max: number, fallback: number, step?: number): number {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback)
      ? Object.is(fallback, -0)
        ? 0
        : fallback
      : 0;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return safeFallback;
  }
  const clamped = Math.max(min, Math.min(max, value));
  const result = step && step > 0 ? Math.round(clamped / step) * step : clamped;
  return Object.is(result, -0) ? 0 : result;
}

export function clampBandDb(value: unknown, fallback = 0): number {
  return clampFinite(value, DSP_LIMITS.bandMinDb, DSP_LIMITS.bandMaxDb, fallback, 0.5);
}

export function clampTiltDb(value: unknown, fallback = 0): number {
  return clampFinite(value, DSP_LIMITS.tiltMinDb, DSP_LIMITS.tiltMaxDb, fallback, 0.5);
}

export function clampHpfHz(value: unknown, fallback = 30): number {
  return clampFinite(value, DSP_LIMITS.hpfMinHz, DSP_LIMITS.hpfMaxHz, fallback, 1);
}

export function clampLpfHz(value: unknown, fallback = 18000): number {
  return clampFinite(value, DSP_LIMITS.lpfMinHz, DSP_LIMITS.lpfMaxHz, fallback, 100);
}

export function sanitizeDspParams(raw: Partial<DspToneParams> | null | undefined): DspToneParams {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_DSP_PARAMS };
  }
  return {
    bypass: typeof raw.bypass === 'boolean' ? raw.bypass : DEFAULT_DSP_PARAMS.bypass,
    lowDb: clampBandDb(raw.lowDb, DEFAULT_DSP_PARAMS.lowDb),
    midDb: clampBandDb(raw.midDb, DEFAULT_DSP_PARAMS.midDb),
    highDb: clampBandDb(raw.highDb, DEFAULT_DSP_PARAMS.highDb),
    tiltDb: clampTiltDb(raw.tiltDb, DEFAULT_DSP_PARAMS.tiltDb),
    hpfEnabled: typeof raw.hpfEnabled === 'boolean' ? raw.hpfEnabled : DEFAULT_DSP_PARAMS.hpfEnabled,
    hpfFreqHz: clampHpfHz(raw.hpfFreqHz, DEFAULT_DSP_PARAMS.hpfFreqHz),
    lpfEnabled: typeof raw.lpfEnabled === 'boolean' ? raw.lpfEnabled : DEFAULT_DSP_PARAMS.lpfEnabled,
    lpfFreqHz: clampLpfHz(raw.lpfFreqHz, DEFAULT_DSP_PARAMS.lpfFreqHz),
    autoHeadroom: typeof raw.autoHeadroom === 'boolean' ? raw.autoHeadroom : DEFAULT_DSP_PARAMS.autoHeadroom,
  };
}
