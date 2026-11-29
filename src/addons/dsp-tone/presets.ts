import { DspPresetId, DspToneParams } from './types.js';

export type DspSelectablePresetId = Exclude<DspPresetId, 'custom'>;

export interface DspPresetDefinition {
  label: string;
  description: string;
  params: Omit<DspToneParams, 'bypass' | 'autoHeadroom'>;
}

export const DSP_PRESETS: Record<DspSelectablePresetId, DspPresetDefinition> = {
  flat: {
    label: 'Flat',
    description: 'Risposta lineare trasparente',
    params: {
      lowDb: 0,
      midDb: 0,
      highDb: 0,
      tiltDb: 0,
      hpfEnabled: false,
      hpfFreqHz: 30,
      lpfEnabled: false,
      lpfFreqHz: 18000,
    },
  },
  warm: {
    label: 'Warm',
    description: 'Corpo caldo sui bassi e alte arrotondate',
    params: {
      lowDb: 3.0,
      midDb: -0.5,
      highDb: -1.5,
      tiltDb: -1.0,
      hpfEnabled: false,
      hpfFreqHz: 30,
      lpfEnabled: false,
      lpfFreqHz: 16500,
    },
  },
  vocal: {
    label: 'Vocal',
    description: 'Presenza media nitida con taglio sub-sonico',
    params: {
      lowDb: -2.0,
      midDb: 3.0,
      highDb: 1.0,
      tiltDb: 0.5,
      hpfEnabled: true,
      hpfFreqHz: 60,
      lpfEnabled: false,
      lpfFreqHz: 18000,
    },
  },
  loudness: {
    label: 'Loudness',
    description: 'Profilo a sorriso per ascolti a basso volume',
    params: {
      lowDb: 4.0,
      midDb: -1.5,
      highDb: 3.5,
      tiltDb: 0,
      hpfEnabled: false,
      hpfFreqHz: 30,
      lpfEnabled: false,
      lpfFreqHz: 18000,
    },
  },
  bright: {
    label: 'Bright',
    description: 'Aria e dettaglio sulle frequenze acute',
    params: {
      lowDb: -1.0,
      midDb: 0.5,
      highDb: 3.5,
      tiltDb: 1.5,
      hpfEnabled: false,
      hpfFreqHz: 30,
      lpfEnabled: false,
      lpfFreqHz: 18000,
    },
  },
};
