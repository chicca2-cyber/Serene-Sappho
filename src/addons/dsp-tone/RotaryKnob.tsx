import React, { useCallback, useEffect, useId, useRef } from 'react';

export interface RotaryKnobProps {
  label: string;
  subLabel: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  bypassed: boolean;
  skin: 'industrial' | 'classic';
  onChange: (nextValue: number) => void;
}

function quantizeAndClamp(raw: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(raw)) return 0;
  const clamped = Math.max(min, Math.min(max, raw));
  const quantized = step > 0 ? Math.round(clamped / step) * step : clamped;
  const rounded = Math.round(quantized * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatSignedValue(value: number): string {
  const clean = Math.round(value * 10) / 10;
  const safe = Object.is(clean, -0) ? 0 : clean;
  if (safe > 0) return `+${safe.toFixed(1)}`;
  if (safe < 0) return `${safe.toFixed(1)}`;
  return '0.0';
}

function formatCompactDb(value: number): string {
  return `${formatSignedValue(value)} dB`;
}

export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  subLabel,
  value,
  min,
  max,
  step = 0.5,
  bypassed,
  skin,
  onChange,
}) => {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');

  const knobRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const lastYRef = useRef<number>(0);
  const accumValueRef = useRef<number>(value);
  const latestValueRef = useRef<number>(value);
  latestValueRef.current = value;

  const isIndustrial = skin === 'industrial';
  const isZero = Math.abs(value) < 1e-6;
  const isPositive = value > 0 && !isZero;
  const isNegative = value < 0 && !isZero;

  // Mappatura angolare: -135° (min) ... 0° (0 dB verticale) ... +135° (max)
  const angleDeg = isZero
    ? 0
    : isPositive
      ? Math.min(135, (value / Math.max(0.001, max)) * 135)
      : Math.max(-135, (value / Math.max(0.001, Math.abs(min))) * -135);

  // Progressione 1..5 micro-LED in base all'intensità rispetto a max / |min|
  const ratio = isZero
    ? 0
    : Math.min(1, Math.abs(value) / (isPositive ? Math.max(0.001, max) : Math.max(0.001, Math.abs(min))));
  const litCount = isZero ? 0 : Math.min(5, Math.max(1, Math.ceil(ratio * 5)));

  const commitValue = useCallback(
    (rawNext: number) => {
      const next = quantizeAndClamp(rawNext, min, max, step);
      if (next !== latestValueRef.current) {
        onChange(next);
      }
    },
    [min, max, step, onChange]
  );

  // Listener nativo non-passivo per la rotella del mouse (evita scroll della pagina)
  useEffect(() => {
    const el = knobRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY === 0) return;
      const dir = e.deltaY < 0 ? 1 : -1;
      const wheelStep = e.shiftKey ? step : step * 2;
      commitValue(latestValueRef.current + dir * wheelStep);
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [commitValue, step]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    pointerIdRef.current = e.pointerId;
    lastYRef.current = e.clientY;
    accumValueRef.current = latestValueRef.current;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    const deltaY = lastYRef.current - e.clientY;
    lastYRef.current = e.clientY;
    if (deltaY === 0) return;

    const span = max - min;
    const sensitivity = e.shiftKey ? span / 520 : span / 130;
    accumValueRef.current = Math.max(min, Math.min(max, accumValueRef.current + deltaY * sensitivity));
    commitValue(accumValueRef.current);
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
    const keyStep = e.shiftKey ? step : step * 2;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      commitValue(latestValueRef.current + keyStep);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      commitValue(latestValueRef.current - keyStep);
    } else if (e.key === 'Home') {
      e.preventDefault();
      commitValue(min);
    } else if (e.key === 'End') {
      e.preventDefault();
      commitValue(max);
    }
  };

  const bodyGradId = `knob-body-${uid}`;
  const keyholeFixedId = `knob-kh-fixed-${uid}`;

  // Illuminazione del corpo cilindrico fissa nello spazio (135° top-left -> bottom-right)
  const bodyShadow = isIndustrial
    ? 'drop-shadow(2.5px 4px 5px rgba(45, 32, 22, 0.30)) drop-shadow(-1.5px -1.5px 2.5px rgba(255, 255, 255, 0.85))'
    : 'drop-shadow(2px 4px 6px rgba(0, 0, 0, 0.72))';

  return (
    <div className="flex flex-col items-center justify-end select-none">
      {/* Etichetta compatta superiore */}
      <div
        className={`text-[8.5px] leading-none font-mono font-bold tracking-tight mb-[3px] ${
          isIndustrial ? 'text-[#5A544C]' : 'text-zinc-300'
        }`}
      >
        {label}
      </div>

      {/* Manopola rotativa cilindrica compatta (~26px) */}
      <div
        ref={knobRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={formatCompactDb(value)}
        title={`${label} (${subLabel}): ${formatCompactDb(value)} (Trascina, Shift = fine, Doppio clic = 0 dB)`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={releaseCapture}
        onPointerCancel={releaseCapture}
        onLostPointerCapture={() => {
          pointerIdRef.current = null;
        }}
        onDoubleClick={() => commitValue(0)}
        onKeyDown={handleKeyDown}
        className={`w-[26px] h-[26px] rounded-full flex items-center justify-center cursor-ns-resize touch-none focus:outline-none ${
          isIndustrial
            ? 'focus-visible:ring-2 focus-visible:ring-[#DF5830]/60'
            : 'focus-visible:ring-2 focus-visible:ring-emerald-400/60'
        }`}
      >
        <svg viewBox="0 0 100 100" className="w-[26px] h-[26px] overflow-visible" style={{ filter: bodyShadow }}>
          <defs>
            {/* Superficie cilindrica stazionaria (luce top-left, ombra bottom-right) */}
            <linearGradient id={bodyGradId} x1="15%" y1="10%" x2="85%" y2="90%">
              {isIndustrial ? (
                <>
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="52%" stopColor="#F5F2EB" />
                  <stop offset="100%" stopColor="#DCD5C7" />
                </>
              ) : (
                <>
                  <stop offset="0%" stopColor="#35353E" />
                  <stop offset="55%" stopColor="#23232A" />
                  <stop offset="100%" stopColor="#15151A" />
                </>
              )}
            </linearGradient>

            {/* Testa centrale arancione sbiadito fisso (invariato tra acceso/spento/+/-) */}
            <radialGradient id={keyholeFixedId} cx="50%" cy="52%" r="60%">
              <stop offset="0%" stopColor="#F6AE88" />
              <stop offset="60%" stopColor="#EC9D74" />
              <stop offset="100%" stopColor="#DF8B60" />
            </radialGradient>
          </defs>

          {/* Corpo cilindrico esterno */}
          <circle
            cx="50"
            cy="50"
            r="46"
            fill={`url(#${bodyGradId})`}
            stroke={isIndustrial ? '#C6BEB0' : '#3E3E47'}
            strokeWidth="1.8"
          />

          {/* Smusso speculare superiore sinistro */}
          <circle
            cx="50"
            cy="50"
            r="44.2"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="1.1"
            opacity={isIndustrial ? 0.8 : 0.14}
          />

          {/* Incavo a "buco di serratura" rotante (-135° .. +135°), sempre fisso arancione sbiadito */}
          <g transform={`rotate(${angleDeg} 50 50)`}>
            <rect
              x="44.2"
              y="6.5"
              width="11.6"
              height="27"
              rx="2.6"
              fill={isIndustrial ? '#B7AEA0' : '#0C0C0F'}
              opacity={0.42}
            />
            <circle
              cx="50"
              cy="50"
              r="20.4"
              fill={isIndustrial ? '#B7AEA0' : '#0C0C0F'}
              opacity={0.42}
            />

            <rect x="45.4" y="7.5" width="9.2" height="26.5" rx="2.1" fill={`url(#${keyholeFixedId})`} />
            <circle cx="50" cy="50" r="18.8" fill={`url(#${keyholeFixedId})`} />
          </g>
        </svg>
      </div>

      {/* Colonna verticale di 5 micro-LED: bianco (> 0), arancione intenso #DF5830 (< 0), spento (0) */}
      <div className="flex flex-col items-center gap-[2px] mt-[3px]" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((idx) => {
          const isLit = idx < litCount;

          let backgroundColor = isIndustrial ? '#C2BAAC' : '#272730';
          let boxShadow = isIndustrial
            ? 'inset 0 0.7px 1px rgba(45, 35, 25, 0.42), 0 0.5px 0 rgba(255, 255, 255, 0.65)'
            : 'inset 0 0.7px 1px rgba(0, 0, 0, 0.85)';
          let opacity = 1;

          if (isLit) {
            if (isPositive) {
              backgroundColor = '#FFFFFF';
              if (bypassed) {
                opacity = 0.45;
                boxShadow = isIndustrial ? '0 0 0 0.5px rgba(55, 45, 35, 0.22)' : 'none';
              } else {
                boxShadow = isIndustrial
                  ? '0 0 0 0.6px rgba(55, 45, 35, 0.30), 0 0 4px 0.8px rgba(255, 255, 255, 0.95)'
                  : '0 0 4.5px 0.8px rgba(255, 255, 255, 0.90)';
              }
            } else if (isNegative) {
              backgroundColor = '#DF5830';
              if (bypassed) {
                opacity = 0.4;
                boxShadow = 'none';
              } else {
                boxShadow = '0 0 4.5px 0.6px rgba(223, 88, 48, 0.82)';
              }
            }
          }

          return (
            <span
              key={idx}
              className="w-[3.5px] h-[3.5px] rounded-full transition-all duration-150"
              style={{
                backgroundColor,
                boxShadow,
                opacity,
              }}
            />
          );
        })}
      </div>

      {/* Lettura compatta valore in dB */}
      <div
        className={`mt-[2.5px] text-[8px] leading-none font-mono font-bold tabular-nums ${
          bypassed
            ? isIndustrial
              ? 'text-[#8C857B]'
              : 'text-zinc-500'
            : isNegative
              ? 'text-[#DF5830]'
              : isPositive
                ? isIndustrial
                  ? 'text-[#2E2B2A]'
                  : 'text-zinc-100'
                : isIndustrial
                  ? 'text-[#7A7368]'
                  : 'text-zinc-400'
        }`}
      >
        {formatSignedValue(value)}
      </div>
    </div>
  );
};
