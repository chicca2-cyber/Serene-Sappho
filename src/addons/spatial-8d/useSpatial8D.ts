import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebAudioDriver, WebAudioInsertFactory } from '../../WebAudioDriver.js';
import { Spatial8DEngine } from './Spatial8DEngine.js';
import { loadSpatial8DState, saveSpatial8DState } from './spatial8DPersistence.js';
import {
  Spatial8DMode,
  Spatial8DParams,
  getSpatial8DMode,
  sanitizeSpatial8DParams,
} from './types.js';

export interface Spatial8DController {
  params: Spatial8DParams;
  mode: Spatial8DMode;
  insertFactory: WebAudioInsertFactory;
  setIntensity: (intensity: number) => void;
  toggleEnabled: () => void;
  resetOff: () => void;
}

/**
 * Hook React che gestisce stato, persistenza e ciclo di vita di Spatial8DEngine
 * fuori dal ramo condizionale della skin, senza dipendere da altri add-on.
 */
export function useSpatial8D(driver?: WebAudioDriver | null): Spatial8DController {
  const [params, setParams] = useState<Spatial8DParams>(() => loadSpatial8DState());

  const latestParamsRef = useRef<Spatial8DParams>(params);
  latestParamsRef.current = params;

  const engineRef = useRef<Spatial8DEngine | null>(null);
  const isFirstRenderRef = useRef<boolean>(true);

  const insertFactory = useCallback<WebAudioInsertFactory>((ctx: AudioContext) => {
    const engine = new Spatial8DEngine(ctx, latestParamsRef.current);
    engineRef.current = engine;
    return engine;
  }, []);

  useEffect(() => {
    if (!driver) return;
    driver.setInsertEffect(insertFactory);

    return () => {
      engineRef.current = null;
      driver.setInsertEffect(null);
    };
  }, [driver, insertFactory]);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    saveSpatial8DState(params);
    engineRef.current?.updateParams(params);
  }, [params]);

  const setIntensity = useCallback((rawIntensity: number) => {
    setParams((prev) => {
      const next = sanitizeSpatial8DParams({
        ...prev,
        intensity: rawIntensity,
      });
      latestParamsRef.current = next;
      return next;
    });
  }, []);

  const toggleEnabled = useCallback(() => {
    setParams((prev) => {
      const targetIntensity = prev.intensity > 0 ? 0 : prev.lastNonZeroIntensity || 35;
      const next = sanitizeSpatial8DParams({
        ...prev,
        intensity: targetIntensity,
      });
      latestParamsRef.current = next;
      return next;
    });
  }, []);

  const resetOff = useCallback(() => {
    setParams((prev) => {
      const next = sanitizeSpatial8DParams({
        ...prev,
        intensity: 0,
      });
      latestParamsRef.current = next;
      return next;
    });
  }, []);

  return {
    params,
    mode: getSpatial8DMode(params.intensity),
    insertFactory,
    setIntensity,
    toggleEnabled,
    resetOff,
  };
}
