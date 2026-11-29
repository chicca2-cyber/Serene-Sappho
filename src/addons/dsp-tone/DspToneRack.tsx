import React, { useEffect, useRef } from 'react';
import { Power, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { computeEffectiveToneValues } from './DspToneEngine.js';
import { DSP_PRESETS, DspSelectablePresetId } from './presets.js';
import { RotaryKnob } from './RotaryKnob.js';
import { DSP_LIMITS } from './types.js';
import type { DspToneController } from './useDspTone.js';

interface DspToneRackProps {
  controller: DspToneController;
  skin: 'industrial' | 'classic';
  extraControlSlot?: React.ReactNode;
}

const PRESET_ORDER: DspSelectablePresetId[] = ['flat', 'warm', 'vocal', 'loudness', 'bright'];

function formatDb(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  if (rounded > 0) return `+${rounded.toFixed(1)} dB`;
  if (rounded < 0) return `${rounded.toFixed(1)} dB`;
  return '0.0 dB';
}

const BAND_KNOBS = [
  {
    key: 'lowDb' as const,
    label: 'LOW',
    subLabel: '100Hz',
    min: DSP_LIMITS.bandMinDb,
    max: DSP_LIMITS.bandMaxDb,
  },
  {
    key: 'midDb' as const,
    label: 'MID',
    subLabel: '1kHz',
    min: DSP_LIMITS.bandMinDb,
    max: DSP_LIMITS.bandMaxDb,
  },
  {
    key: 'highDb' as const,
    label: 'HIGH',
    subLabel: '8kHz',
    min: DSP_LIMITS.bandMinDb,
    max: DSP_LIMITS.bandMaxDb,
  },
  {
    key: 'tiltDb' as const,
    label: 'TILT',
    subLabel: 'Pivot 1kHz',
    min: DSP_LIMITS.tiltMinDb,
    max: DSP_LIMITS.tiltMaxDb,
  },
];

export const DspToneKnobStrip: React.FC<DspToneRackProps> = ({
  controller,
  skin,
  extraControlSlot,
}) => {
  const { params, updateParam } = controller;
  const isActive = !params.bypass;
  const isIndustrial = skin === 'industrial';

  return (
    <div className="flex items-end gap-2 shrink-0 select-none" aria-label="Controlli tono DSP">
      {BAND_KNOBS.map((knob) => (
        <RotaryKnob
          key={knob.key}
          label={knob.label}
          subLabel={knob.subLabel}
          value={params[knob.key]}
          min={knob.min}
          max={knob.max}
          step={0.5}
          bypassed={!isActive}
          skin={skin}
          onChange={(nextVal) => updateParam(knob.key, nextVal)}
        />
      ))}

      {extraControlSlot && (
        <>
          <div
            aria-hidden="true"
            className="w-[1px] h-[54px] self-center shrink-0 mx-0.5"
            style={{
              backgroundColor: isIndustrial
                ? 'rgba(130, 120, 108, 0.35)'
                : 'rgba(63, 63, 70, 0.7)',
              boxShadow: isIndustrial
                ? '1px 0 0 rgba(255, 255, 255, 0.75)'
                : '1px 0 0 rgba(0, 0, 0, 0.6)',
            }}
          />
          {extraControlSlot}
        </>
      )}
    </div>
  );
};

export const DspToneRack: React.FC<DspToneRackProps> = ({ controller, skin }) => {
  const {
    params,
    presetId,
    isOpen,
    setIsOpen,
    toggleBypass,
    selectPreset,
    updateParam,
    resetFlat,
  } = controller;

  const containerRef = useRef<HTMLDivElement>(null);
  const isIndustrial = skin === 'industrial';
  const isActive = !params.bypass;
  const effective = computeEffectiveToneValues(params);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && containerRef.current && !containerRef.current.contains(target)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, setIsOpen]);

  const statusLabel = isActive
    ? presetId === 'custom'
      ? 'CUSTOM'
      : DSP_PRESETS[presetId].label.toUpperCase()
    : 'BYPASS';

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger discreto nella barra header */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        title="Processore di tono DSP a innesto"
        className={
          isIndustrial
            ? `flex items-center gap-1.5 px-3 py-2 rounded-lg card-3d text-xs font-mono font-bold transition-all ${
                isActive ? 'text-[#2E2B2A]' : 'text-[#5A544C]'
              }`
            : `flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-mono font-bold transition-all ${
                isActive
                  ? 'bg-zinc-800 border-emerald-500/50 text-zinc-100'
                  : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:text-white'
              }`
        }
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            isActive
              ? isIndustrial
                ? 'bg-[#DF5830]'
                : 'bg-emerald-400'
              : isIndustrial
                ? 'bg-[#8C857B]/50'
                : 'bg-zinc-500'
          }`}
        />
        <SlidersHorizontal className="w-3.5 h-3.5 opacity-80" />
        <span className={isIndustrial ? 'text-[#8C857B]' : 'text-zinc-500'}>DSP:</span>
        <span
          className={
            isActive
              ? isIndustrial
                ? 'text-[#DF5830]'
                : 'text-emerald-400'
              : isIndustrial
                ? 'text-[#5A544C]'
                : 'text-zinc-400'
          }
        >
          {statusLabel}
        </span>
      </button>

      {/* Pannello Rack espandibile */}
      {isOpen && (
        <div
          className={
            isIndustrial
              ? 'absolute right-0 top-full mt-2 w-80 z-50 elevation-container p-4 text-[#2E2B2A] border border-[#D5CEC0]'
              : 'absolute right-0 top-full mt-2 w-80 z-50 rounded-2xl bg-[#16161a] border border-zinc-800 p-4 text-zinc-100 shadow-2xl'
          }
        >
          {/* Header Rack */}
          <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-current/10">
            <div>
              <div className="text-[11px] font-mono font-bold tracking-wider uppercase">
                DSP Tone Insert
              </div>
              <div
                className={`text-[10px] font-mono ${
                  isIndustrial ? 'text-[#8C857B]' : 'text-zinc-500'
                }`}
              >
                {isActive ? 'Serie attiva · Rampe 15ms' : 'True Bypass (Dry 100%)'}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleBypass}
                title={isActive ? 'Metti in Bypass' : 'Attiva DSP'}
                className={
                  isIndustrial
                    ? `flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-mono font-bold transition-all ${
                        isActive
                          ? 'bg-[#DF5830] text-white shadow-sm'
                          : 'bg-[#E5DFD3] text-[#5A544C] hover:text-[#2E2B2A]'
                      }`
                    : `flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-mono font-bold transition-all ${
                        isActive
                          ? 'bg-emerald-500 text-black'
                          : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`
                }
              >
                <Power className="w-3 h-3" />
                <span>{isActive ? 'ON' : 'BYPASS'}</span>
              </button>

              <button
                type="button"
                onClick={resetFlat}
                title="Ripristina curva Flat"
                className={
                  isIndustrial
                    ? 'p-1.5 rounded-md bg-[#E5DFD3] text-[#5A544C] hover:text-[#DF5830] transition-colors'
                    : 'p-1.5 rounded-md bg-zinc-800 text-zinc-400 hover:text-emerald-400 transition-colors'
                }
              >
                <RotateCcw className="w-3 h-3" />
              </button>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Chiudi pannello DSP"
                className={
                  isIndustrial
                    ? 'p-1.5 rounded-md text-[#8C857B] hover:text-[#2E2B2A] transition-colors'
                    : 'p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 transition-colors'
                }
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Selettore Preset */}
          <div className="mb-3.5">
            <div
              className={`text-[10px] font-mono uppercase mb-1.5 ${
                isIndustrial ? 'text-[#8C857B]' : 'text-zinc-500'
              }`}
            >
              Preset
            </div>
            <div className="grid grid-cols-5 gap-1">
              {PRESET_ORDER.map((id) => {
                const selected = presetId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectPreset(id)}
                    title={DSP_PRESETS[id].description}
                    className={
                      isIndustrial
                        ? `px-1.5 py-1 rounded-md text-[10px] font-mono font-bold transition-all ${
                            selected
                              ? 'bg-[#DF5830] text-white shadow-sm'
                              : 'bg-[#FAF8F5] text-[#5A544C] border border-[#D5CEC0] hover:border-[#DF5830]'
                          }`
                        : `px-1.5 py-1 rounded-md text-[10px] font-mono font-bold transition-all ${
                            selected
                              ? 'bg-emerald-500 text-black'
                              : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:border-emerald-500/50 hover:text-zinc-200'
                          }`
                    }
                  >
                    {DSP_PRESETS[id].label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Filtri HPF / LPF + Auto-Headroom */}
          <div
            className={`pt-2.5 border-t space-y-2 text-[10px] font-mono ${
              isIndustrial ? 'border-[#D5CEC0]' : 'border-zinc-800'
            }`}
          >
            {/* HPF */}
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={params.hpfEnabled}
                  onChange={(e) => updateParam('hpfEnabled', e.target.checked)}
                  className={isIndustrial ? 'accent-[#DF5830]' : 'accent-emerald-500'}
                />
                <span className="font-bold">HPF</span>
              </label>
              <input
                type="range"
                min={DSP_LIMITS.hpfMinHz}
                max={DSP_LIMITS.hpfMaxHz}
                step={5}
                disabled={!params.hpfEnabled}
                value={params.hpfFreqHz}
                onChange={(e) => updateParam('hpfFreqHz', Number(e.target.value))}
                className={`flex-1 h-1 cursor-pointer disabled:opacity-40 ${
                  isIndustrial ? 'accent-[#DF5830]' : 'accent-emerald-500'
                }`}
              />
              <span className="w-14 text-right tabular-nums">
                {params.hpfEnabled ? `${params.hpfFreqHz} Hz` : 'OFF'}
              </span>
            </div>

            {/* LPF */}
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={params.lpfEnabled}
                  onChange={(e) => updateParam('lpfEnabled', e.target.checked)}
                  className={isIndustrial ? 'accent-[#DF5830]' : 'accent-emerald-500'}
                />
                <span className="font-bold">LPF</span>
              </label>
              <input
                type="range"
                min={DSP_LIMITS.lpfMinHz}
                max={DSP_LIMITS.lpfMaxHz}
                step={500}
                disabled={!params.lpfEnabled}
                value={params.lpfFreqHz}
                onChange={(e) => updateParam('lpfFreqHz', Number(e.target.value))}
                className={`flex-1 h-1 cursor-pointer disabled:opacity-40 ${
                  isIndustrial ? 'accent-[#DF5830]' : 'accent-emerald-500'
                }`}
              />
              <span className="w-14 text-right tabular-nums">
                {params.lpfEnabled ? `${(params.lpfFreqHz / 1000).toFixed(1)} kHz` : 'OFF'}
              </span>
            </div>

            {/* Auto Headroom */}
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={params.autoHeadroom}
                  onChange={(e) => updateParam('autoHeadroom', e.target.checked)}
                  className={isIndustrial ? 'accent-[#DF5830]' : 'accent-emerald-500'}
                />
                <span className="font-bold">Auto Headroom</span>
              </label>
              <span className={isIndustrial ? 'text-[#8C857B]' : 'text-zinc-400'}>
                Trim: {formatDb(effective.headroomTrimDb)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
