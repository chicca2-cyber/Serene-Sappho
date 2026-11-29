import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebAudioDriver, WebAudioInsertFactory } from '../../WebAudioDriver.js';
import { DspToneEngine } from './DspToneEngine.js';
import { loadDspToneState, saveDspToneState } from './dspTonePersistence.js';
import { DSP_PRESETS, DspSelectablePresetId } from './presets.js';
import {
  DspPresetId,
  DspToneParams,
  DspTonePersistedState,
  sanitizeDspParams,
} from './types.js';

export interface DspToneController {
  params: DspToneParams;
  presetId: DspPresetId;
  isOpen: boolean;
  insertFactory: WebAudioInsertFactory;
  setIsOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  toggleBypass: () => void;
  selectPreset: (id: DspSelectablePresetId) => void;
  updateParam: <K extends keyof DspToneParams>(key: K, value: DspToneParams[K]) => void;
  resetFlat: () => void;
}

const TONE_KEYS = new Set<keyof DspToneParams>([
  'lowDb',
  'midDb',
  'highDb',
  'tiltDb',
  'hpfEnabled',
  'hpfFreqHz',
  'lpfEnabled',
  'lpfFreqHz',
]);

/**
 * Hook React che gestisce stato, persistenza e ciclo di vita dell'insert DSP
 * fuori dal ramo condizionale della skin, evitando teardown durante il cambio tema.
 */
export function useDspTone(driver?: WebAudioDriver | null): DspToneController {
  const [state, setState] = useState<DspTonePersistedState>(() => loadDspToneState());
  const [isOpen, setIsOpen] = useState<boolean>(false);

  const latestParamsRef = useRef<DspToneParams>(state.params);
  latestParamsRef.current = state.params;

  const engineRef = useRef<DspToneEngine | null>(null);
  const isFirstRenderRef = useRef<boolean>(true);

  const insertFactory = useCallback<WebAudioInsertFactory>((ctx: AudioContext) => {
    const engine = new DspToneEngine(ctx, latestParamsRef.current);
    engineRef.current = engine;
    return engine;
  }, []);

  // Registra una sola insertFactory stabile per l'istanza del driver (se passato direttamente):
  // nessun hot-swap ripetuto durante cambio parametri, preset o skin.
  useEffect(() => {
    if (!driver) return;
    driver.setInsertEffect(insertFactory);

    return () => {
      engineRef.current = null;
      driver.setInsertEffect(null);
    };
  }, [driver, insertFactory]);

  // Sincronizza persistenza e parametri live del motore DSP
  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    saveDspToneState(state);
    engineRef.current?.updateParams(state.params);
  }, [state]);

  const toggleBypass = useCallback(() => {
    setState((prev) => {
      const nextParams = sanitizeDspParams({
        ...prev.params,
        bypass: !prev.params.bypass,
      });
      latestParamsRef.current = nextParams;
      return { ...prev, params: nextParams };
    });
  }, []);

  const selectPreset = useCallback((id: DspSelectablePresetId) => {
    const preset = DSP_PRESETS[id];
    if (!preset) return;
    setState((prev) => {
      const nextParams = sanitizeDspParams({
        ...prev.params,
        ...preset.params,
        bypass: id === 'flat' ? prev.params.bypass : false,
      });
      latestParamsRef.current = nextParams;
      return { presetId: id, params: nextParams };
    });
  }, []);

  const updateParam = useCallback(<K extends keyof DspToneParams>(key: K, value: DspToneParams[K]) => {
    setState((prev) => {
      const nextParams = sanitizeDspParams({
        ...prev.params,
        [key]: value,
      });
      latestParamsRef.current = nextParams;
      const nextPresetId: DspPresetId = TONE_KEYS.has(key) ? 'custom' : prev.presetId;
      return { presetId: nextPresetId, params: nextParams };
    });
  }, []);

  const resetFlat = useCallback(() => {
    setState((prev) => {
      const nextParams = sanitizeDspParams({
        ...prev.params,
        ...DSP_PRESETS.flat.params,
      });
      latestParamsRef.current = nextParams;
      return { presetId: 'flat', params: nextParams };
    });
  }, []);

  return {
    params: state.params,
    presetId: state.presetId,
    isOpen,
    insertFactory,
    setIsOpen,
    toggleBypass,
    selectPreset,
    updateParam,
    resetFlat,
  };
}
