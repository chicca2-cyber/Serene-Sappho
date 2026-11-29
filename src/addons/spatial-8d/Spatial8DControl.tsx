import React, { useCallback, useEffect, useRef } from 'react';
import type { Spatial8DController } from './useSpatial8D.js';

interface Spatial8DControlProps {
  controller: Spatial8DController;
  skin: 'industrial' | 'classic';
}

const TRACK_HEIGHT = 54;
const CAP_HEIGHT = 16;
const CAP_TRAVEL = TRACK_HEIGHT - CAP_HEIGHT; // 38px escursione netta

function clampIntensity(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  const rounded = Math.round(Math.max(0, Math.min(100, raw)));
  return Object.is(rounded, -0) ? 0 : rounded;
}

export const Spatial8DControl: React.FC<Spatial8DControlProps> = ({ controller, skin }) => {
  const { params, mode, setIntensity, toggleEnabled, resetOff } = controller;
  const isIndustrial = skin === 'industrial';
  const isOff = mode === 'off';
  const is16d = mode === '16d';

  const trackRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const lastYRef = useRef<number>(0);
  const accumIntensityRef = useRef<number>(params.intensity);
  const latestIntensityRef = useRef<number>(params.intensity);
  latestIntensityRef.current = params.intensity;

  const modeBadge = isOff ? 'OFF' : is16d ? '16D' : '8D';

  const commitIntensity = useCallback(
    (rawNext: number) => {
      const next = clampIntensity(rawNext);
      if (next !== latestIntensityRef.current) {
        setIntensity(next);
      }
    },
    [setIntensity]
  );

  // Listener nativo non-passivo per rotellina del mouse
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY === 0) return;
      const dir = e.deltaY < 0 ? 1 : -1;
      const step = e.shiftKey ? 1 : 4;
      commitIntensity(latestIntensityRef.current + dir * step);
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [commitIntensity]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    pointerIdRef.current = e.pointerId;
    lastYRef.current = e.clientY;

    // Se l'utente clicca direttamente lungo il binario fuori dal cap, salta al punto cliccato
    const targetEl = e.target as HTMLElement | null;
    const clickedCap = Boolean(targetEl?.closest('[data-spatial-cap="true"]'));
    if (!clickedCap && trackRef.current) {
      const rect = trackRef.current.getBoundingClientRect();
      const usableTop = rect.top + CAP_HEIGHT / 2;
      const ratio = 1 - (e.clientY - usableTop) / Math.max(1, CAP_TRAVEL);
      const jumped = clampIntensity(ratio * 100);
      accumIntensityRef.current = jumped;
      commitIntensity(jumped);
    } else {
      accumIntensityRef.current = latestIntensityRef.current;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    const deltaY = lastYRef.current - e.clientY;
    lastYRef.current = e.clientY;
    if (deltaY === 0) return;

    const sensitivity = e.shiftKey ? 100 / 340 : 100 / 85;
    accumIntensityRef.current = Math.max(
      0,
      Math.min(100, accumIntensityRef.current + deltaY * sensitivity)
    );
    commitIntensity(accumIntensityRef.current);
  };

  const releaseCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    pointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 1 : 5;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      commitIntensity(latestIntensityRef.current + step);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      commitIntensity(latestIntensityRef.current - step);
    } else if (e.key === 'Home') {
      e.preventDefault();
      commitIntensity(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      commitIntensity(100);
    }
  };

  const capBottomPx = (params.intensity / 100) * CAP_TRAVEL;

  const tooltipText = isOff
    ? 'Spatial 8D/16D: OFF (Trascina, doppio clic = 0%, clic etichetta = attiva)'
    : is16d
      ? `Spatial 16D Dual-Layer: ${params.intensity}% (Doppio clic = OFF)`
      : `Spatial 8D Orbit: ${params.intensity}% (Doppio clic = OFF)`;

  return (
    <div className="flex flex-col items-center justify-end select-none shrink-0" title={tooltipText}>
      {/* Intestazione compatta cliccabile per toggle rapido OFF <-> ultimo valore */}
      <button
        type="button"
        onClick={toggleEnabled}
        aria-pressed={!isOff}
        aria-label={`Attiva o disattiva Spatial Audio (stato attuale: ${modeBadge})`}
        className={`text-[8.5px] leading-none font-mono font-bold tracking-tight mb-[3px] cursor-pointer transition-colors ${
          isOff
            ? isIndustrial
              ? 'text-[#8C857B] hover:text-[#5A544C]'
              : 'text-zinc-400 hover:text-zinc-200'
            : isIndustrial
              ? 'text-[#DF5830]'
              : is16d
                ? 'text-cyan-300'
                : 'text-emerald-400'
        }`}
      >
        {modeBadge}
      </button>

      {/* Slitta verticale tattile (altezza 54px, 0% in basso -> 100% in alto) */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Intensità Spatial 8D e 16D"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={params.intensity}
        aria-valuetext={`${modeBadge} ${params.intensity}%`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={releaseCapture}
        onPointerCancel={releaseCapture}
        onLostPointerCapture={() => {
          pointerIdRef.current = null;
        }}
        onDoubleClick={resetOff}
        onKeyDown={handleKeyDown}
        className={`relative w-[32px] h-[54px] flex items-center justify-center cursor-ns-resize touch-none focus:outline-none rounded-md ${
          isIndustrial
            ? 'focus-visible:ring-2 focus-visible:ring-[#DF5830]/60'
            : 'focus-visible:ring-2 focus-visible:ring-emerald-400/60'
        }`}
      >
        {/* Tacche di soglia a metà corsa (50%: passaggio 8D -> 16D) */}
        <span
          aria-hidden="true"
          className="absolute left-[1px] top-1/2 -translate-y-1/2 w-[6px] h-[1px] pointer-events-none"
          style={{
            backgroundColor: isIndustrial ? 'rgba(90, 82, 74, 0.55)' : 'rgba(113, 113, 122, 0.8)',
            boxShadow: isIndustrial ? '0 0.5px 0 rgba(255, 255, 255, 0.7)' : 'none',
          }}
        />
        <span
          aria-hidden="true"
          className="absolute right-[1px] top-1/2 -translate-y-1/2 w-[6px] h-[1px] pointer-events-none"
          style={{
            backgroundColor: isIndustrial ? 'rgba(90, 82, 74, 0.55)' : 'rgba(113, 113, 122, 0.8)',
            boxShadow: isIndustrial ? '0 0.5px 0 rgba(255, 255, 255, 0.7)' : 'none',
          }}
        />

        {/* Cornice smussata avorio/crema (o scura in Classic) con canale interno #16181A */}
        <div
          aria-hidden="true"
          className="w-[8px] h-[54px] rounded-full p-[1.5px] pointer-events-none"
          style={
            isIndustrial
              ? {
                  background: 'linear-gradient(135deg, #CEC7BA 0%, #EDE8DF 48%, #FFFFFF 100%)',
                  boxShadow:
                    'inset 0.5px 0.5px 1.5px rgba(45, 35, 25, 0.35), 0.5px 0.5px 0 rgba(255, 255, 255, 0.8)',
                }
              : {
                  background: 'linear-gradient(135deg, #111115 0%, #23232B 55%, #2F2F39 100%)',
                  boxShadow: 'inset 0.5px 0.5px 1.5px rgba(0, 0, 0, 0.85)',
                }
          }
        >
          <div
            className="w-full h-full rounded-full"
            style={{
              backgroundColor: isIndustrial ? '#16181A' : '#09090B',
              boxShadow: 'inset 1px 1.5px 3px rgba(0, 0, 0, 0.95)',
            }}
          />
        </div>

        {/* Tasto cursore rotondo compatto (16px) senza trattino centrale */}
        <div
          data-spatial-cap="true"
          aria-hidden="true"
          className="absolute left-1/2 -translate-x-1/2 w-[16px] h-[16px] rounded-full pointer-events-none transition-[bottom] duration-75 ease-out"
          style={{
            bottom: `${capBottomPx.toFixed(2)}px`,
            background: isIndustrial
              ? 'linear-gradient(145deg, #FFFFFF 0%, #F2EEE6 50%, #D9D2C4 100%)'
              : 'linear-gradient(145deg, #3A3A44 0%, #25252D 55%, #18181E 100%)',
            border: isIndustrial ? '1px solid #C6BEB0' : '1px solid #44444F',
            boxShadow: isIndustrial
              ? '2px 3.5px 6px rgba(45, 32, 22, 0.34), -1px -1px 2px rgba(255, 255, 255, 0.85), inset 0 1px 1px rgba(255, 255, 255, 0.9)'
              : '2px 3.5px 6px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
          }}
        />
      </div>

      {/* Lettura percentuale compatta allineata alle letture dB */}
      <div
        className={`mt-[2.5px] text-[8px] leading-none font-mono font-bold tabular-nums ${
          isOff
            ? isIndustrial
              ? 'text-[#8C857B]'
              : 'text-zinc-500'
            : isIndustrial
              ? is16d
                ? 'text-[#DF5830]'
                : 'text-[#2E2B2A]'
              : is16d
                ? 'text-cyan-300'
                : 'text-emerald-400'
        }`}
      >
        {params.intensity}%
      </div>
    </div>
  );
};
