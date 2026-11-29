import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  Play, 
  Pause, 
  SkipBack, 
  SkipForward, 
  Shuffle, 
  Repeat, 
  Repeat1, 
  Volume2, 
  Volume1, 
  VolumeX, 
  Music2 
} from 'lucide-react';
import { PlaybackState, Track } from '../../types.js';
import { WaveformService, getFallbackWaveform, resampleWaveform } from '../../utils/waveformService.js';

interface IndustrialPlayerBarProps {
  state: PlaybackState;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSeek: (seconds: number) => void;
  onVolumeChange: (volume: number) => void;
  onOpenQuickTag?: (track: Track) => void;
  dspControls?: React.ReactNode;
}

function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '00:00';
  const rounded = Math.floor(totalSeconds);
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

export const IndustrialPlayerBar: React.FC<IndustrialPlayerBarProps> = ({
  state,
  onTogglePlay,
  onNext,
  onPrevious,
  onToggleShuffle,
  onCycleRepeat,
  onSeek,
  onVolumeChange,
  dspControls,
}) => {
  const { currentTrack, isPlaying, currentTime, duration, volume, isShuffle, repeatMode } = state;

  const [previousVolume, setPreviousVolume] = useState(80);
  const [localVolume, setLocalVolume] = useState(volume);
  const [coverError, setCoverError] = useState(false);
  const [isHoveringScrubber, setIsHoveringScrubber] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [dragProgress, setDragProgress] = useState<number | null>(null);
  const [masterWaveformBars, setMasterWaveformBars] = useState<number[]>(() =>
    getFallbackWaveform('profilo iniziale', 256)
  );
  const [targetBarCount, setTargetBarCount] = useState<number>(64);

  const scrubberRef = useRef<HTMLDivElement>(null);
  const isDraggingScrubber = useRef(false);
  const isCancelledRef = useRef(false);
  const dragRatioRef = useRef<number | null>(null);
  const activePointerId = useRef<number | null>(null);

  const hasValidDuration =
    typeof currentTrack?.duration === 'number' &&
    Number.isFinite(currentTrack.duration) &&
    currentTrack.duration > 0;

  // Adatta dinamicamente il numero di barre alla larghezza reale dello scrubber con quantizzazione stabile
  useEffect(() => {
    const el = scrubberRef.current;
    if (!el) return;

    const updateBarCount = (width: number) => {
      if (!Number.isFinite(width) || width <= 0) return;
      const raw = Math.floor((width + 2) / 7);
      const quantized = Math.max(48, Math.min(112, Math.round(raw / 4) * 4));
      setTargetBarCount((prev) => (prev === quantized ? prev : quantized));
    };

    updateBarCount(el.getBoundingClientRect().width);

    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      updateBarCount(entry.contentRect.width);
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Calcolo reattivo o recupero da cache del profilo master RMS (256 bin) per la traccia corrente
  useEffect(() => {
    let isCancelled = false;
    const track = currentTrack;

    console.debug('[WaveformComponent] Richiesta waveform per:', track?.id, track?.title, track?.duration);

    if (!track) {
      console.debug('[WaveformComponent] Traccia assente, impostazione profilo base di fallback');
      setMasterWaveformBars(getFallbackWaveform('traccia assente', 256));
      return;
    }

    const hasTrackWaveform64 = Array.isArray(track.waveform) && track.waveform.length === 64;
    const initialDur =
      typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0
        ? track.duration
        : 0;

    if (hasTrackWaveform64) {
      console.debug('[WaveformComponent] Anteprima immediata da track.waveform (64 barre), carico profilo master 256 bin');
      setMasterWaveformBars(track.waveform!);
    } else {
      // Mostra immediatamente il fallback per non lasciare visibile la waveform della traccia precedente
      setMasterWaveformBars(
        getFallbackWaveform(initialDur > 0 ? 'caricamento nuova traccia' : 'in attesa di loadedmetadata', 256)
      );
    }

    let hasRequestedLoad = false;

    const loadWaveform = async (durToUse: number) => {
      if (
        isCancelled ||
        hasRequestedLoad ||
        typeof durToUse !== 'number' ||
        !Number.isFinite(durToUse) ||
        durToUse <= 0
      ) {
        return;
      }
      hasRequestedLoad = true;
      try {
        const bars = await WaveformService.getMasterWaveformForTrack(track, durToUse);
        if (!isCancelled && Array.isArray(bars) && bars.length > 0) {
          setMasterWaveformBars(bars);
        }
      } catch (err) {
        console.debug('[WaveformComponent] Errore inatteso durante il calcolo della waveform, imposto fallback:', err);
        if (!isCancelled && !hasTrackWaveform64) {
          setMasterWaveformBars(getFallbackWaveform('errore inatteso', 256));
        }
      }
    };

    // Avvia la richiesta solo se la traccia corrente possiede già una durata finita e positiva
    if (initialDur > 0) {
      loadWaveform(initialDur);
    }

    const expectedSrc =
      track.filePath.startsWith('http://') ||
      track.filePath.startsWith('https://') ||
      track.filePath.startsWith('media://') ||
      track.filePath.startsWith('blob:') ||
      track.filePath.startsWith('data:')
        ? track.filePath
        : `media://local?path=${encodeURIComponent(track.filePath)}`;

    // Se la durata della traccia è inizialmente 0 o undefined, assicurati che la generazione parta all'evento 'loadedmetadata' di WebAudioDriver
    const handleLoadedMetadata = (e: Event) => {
      const customEvent = e as CustomEvent<{ duration: number; src?: string }>;
      const detectedDuration = customEvent.detail?.duration;
      const eventSrc = customEvent.detail?.src;
      const isMatchingTrack =
        typeof eventSrc === 'string' &&
        eventSrc.length > 0 &&
        (eventSrc === expectedSrc || eventSrc === track.filePath);

      console.debug('[WaveformComponent] Intercettato evento webaudio:loadedmetadata con durata:', detectedDuration);
      if (
        !isCancelled &&
        !hasRequestedLoad &&
        isMatchingTrack &&
        typeof detectedDuration === 'number' &&
        Number.isFinite(detectedDuration) &&
        detectedDuration > 0
      ) {
        loadWaveform(detectedDuration);
      }
    };

    window.addEventListener('webaudio:loadedmetadata', handleLoadedMetadata);

    return () => {
      isCancelled = true;
      window.removeEventListener('webaudio:loadedmetadata', handleLoadedMetadata);
    };
  }, [currentTrack?.id, currentTrack?.filePath, hasValidDuration]);

  const displayedWaveformBars = useMemo(
    () => resampleWaveform(masterWaveformBars, targetBarCount),
    [masterWaveformBars, targetBarCount]
  );

  // Volume knob drag state
  const knobRef = useRef<HTMLDivElement>(null);
  const isDraggingKnob = useRef(false);
  const dragStartY = useRef(0);
  const dragStartVolume = useRef(volume);

  useEffect(() => {
    setCoverError(false);
  }, [currentTrack?.id, currentTrack?.coverArt]);

  useEffect(() => {
    setLocalVolume(volume);
  }, [volume]);

  // Annulla il drag e l'anteprima se cambia la traccia durante il trascinamento
  useEffect(() => {
    if (isDraggingScrubber.current) {
      isDraggingScrubber.current = false;
      isCancelledRef.current = true;
      dragRatioRef.current = null;
      activePointerId.current = null;
      setDragProgress(null);
    }
  }, [currentTrack?.id]);

  // Pulizia all'unmount
  useEffect(() => {
    return () => {
      isDraggingScrubber.current = false;
      isCancelledRef.current = true;
      dragRatioRef.current = null;
      activePointerId.current = null;
    };
  }, []);

  const effectiveDuration =
    Number.isFinite(duration) && duration > 0
      ? duration
      : currentTrack?.duration && Number.isFinite(currentTrack.duration) && currentTrack.duration > 0
        ? currentTrack.duration
        : 0;

  const safeCurrentTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
  const progressRatio = effectiveDuration > 0 ? Math.min(1, Math.max(0, safeCurrentTime / effectiveDuration)) : 0;

  const displayRatio =
    dragProgress !== null && Number.isFinite(dragProgress)
      ? Math.max(0, Math.min(1, dragProgress))
      : progressRatio;

  const displayTime =
    dragProgress !== null && Number.isFinite(dragProgress) && effectiveDuration > 0
      ? Math.max(0, Math.min(effectiveDuration, dragProgress * effectiveDuration))
      : safeCurrentTime;

  // Helper per calcolare la frazione di posizione all'interno dello scrubber
  const getScrubberRatio = (clientX: number): number | null => {
    if (!scrubberRef.current) return null;
    const rect = scrubberRef.current.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const commitSeek = (targetRatio: number) => {
    if (!Number.isFinite(effectiveDuration) || effectiveDuration <= 0 || !Number.isFinite(targetRatio)) return;
    const clampedRatio = Math.max(0, Math.min(1, targetRatio));
    onSeek(clampedRatio * effectiveDuration);
  };

  // Waveform pointer seeking con anteprima locale e commit on release
  const handleScrubberPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!Number.isFinite(effectiveDuration) || effectiveDuration <= 0 || !scrubberRef.current) return;
    if (e.button !== 0) return; // Solo pulsante primario (mouse sinistro o tocco)

    const ratio = getScrubberRatio(e.clientX);
    if (ratio === null) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
      activePointerId.current = e.pointerId;
    } catch {}

    isDraggingScrubber.current = true;
    isCancelledRef.current = false;
    dragRatioRef.current = ratio;
    setDragProgress(ratio);
  };

  const handleScrubberPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!Number.isFinite(effectiveDuration) || effectiveDuration <= 0) return;
    const ratio = getScrubberRatio(e.clientX);
    if (ratio === null) return;

    // Durante il trascinamento aggiorna SOLO lo stato visivo locale (nessun seek intermedio)
    if (isDraggingScrubber.current && !isCancelledRef.current) {
      dragRatioRef.current = ratio;
      setDragProgress(ratio);
    }

    setHoverTime(ratio * effectiveDuration);
  };

  const handleScrubberPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingScrubber.current) return;
    const wasCancelled = isCancelledRef.current;
    isDraggingScrubber.current = false;

    if (activePointerId.current !== null) {
      try {
        if (e.currentTarget.hasPointerCapture(activePointerId.current)) {
          e.currentTarget.releasePointerCapture(activePointerId.current);
        }
      } catch {}
      activePointerId.current = null;
    }

    const finalRatio = getScrubberRatio(e.clientX) ?? dragRatioRef.current;
    dragRatioRef.current = null;
    setDragProgress(null);

    // Applica un solo seek al rilascio (sia per click singolo che dopo trascinamento)
    if (!wasCancelled && finalRatio !== null && Number.isFinite(finalRatio)) {
      commitSeek(finalRatio);
    }
  };

  const handleScrubberPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingScrubber.current) return;
    isDraggingScrubber.current = false;
    isCancelledRef.current = true;

    if (activePointerId.current !== null) {
      try {
        if (e.currentTarget.hasPointerCapture(activePointerId.current)) {
          e.currentTarget.releasePointerCapture(activePointerId.current);
        }
      } catch {}
      activePointerId.current = null;
    }

    dragRatioRef.current = null;
    setDragProgress(null);
  };

  const handleLostPointerCapture = () => {
    // Gestione revoca involontaria della cattura (es. cambio finestra di sistema)
    if (isDraggingScrubber.current) {
      isDraggingScrubber.current = false;
      isCancelledRef.current = true;
      activePointerId.current = null;
      dragRatioRef.current = null;
      setDragProgress(null);
    }
  };

  // Knob Volume drag & wheel
  const handleKnobMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    isDraggingKnob.current = true;
    dragStartY.current = e.clientY;
    dragStartVolume.current = localVolume;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!isDraggingKnob.current) return;
      const deltaY = dragStartY.current - moveEvent.clientY;
      const newVol = Math.max(0, Math.min(100, Math.round(dragStartVolume.current + deltaY * 0.75)));
      setLocalVolume(newVol);
      onVolumeChange(newVol);
    };

    const handleMouseUp = () => {
      isDraggingKnob.current = false;
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  const handleKnobWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 3 : -3;
    const newVol = Math.max(0, Math.min(100, localVolume + delta));
    setLocalVolume(newVol);
    onVolumeChange(newVol);
  };

  const handleMuteToggle = () => {
    if (localVolume > 0) {
      setPreviousVolume(localVolume);
      setLocalVolume(0);
      onVolumeChange(0);
    } else {
      const restored = previousVolume || 80;
      setLocalVolume(restored);
      onVolumeChange(restored);
    }
  };

  // Calcolo angoli manopola: da -135° a +135° (270° di escursione totale)
  const knobAngle = -135 + (localVolume / 100) * 270;

  // 11 Tacche radiali (ogni 27°)
  const tickAngles = [-135, -108, -81, -54, -27, 0, 27, 54, 81, 108, 135];

  return (
    <footer className="w-full bg-[#EDE8DF] border-t border-[#DFD9CE] px-6 py-3.5 select-none flex flex-col gap-2.5 shrink-0">
      
      {/* RIGA 1: ALLINEAMENTO TRACCIA + WAVEFORM SCRUBBER DINAMICA CENTRATA */}
      <div className="flex items-center justify-between gap-4 w-full">
        {/* Spacer / Indicatore stato sinistro simmetrico alla riga inferiore */}
        <div className="w-[220px] lg:w-[280px] shrink-0 flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#DF5830] animate-pulse"></span>
          <span className="text-[10px] font-mono font-bold tracking-wider text-[#7A7368] uppercase truncate">
            {currentTrack ? `CH 01 // ${currentTrack.genre || 'HI-FI TAPE'}` : 'DECK IDLE // READY'}
          </span>
        </div>

        {/* Gruppo centrale Waveform + Minutaggi con larghezza massima controllata */}
        <div className="flex-1 min-w-0 flex items-center justify-center gap-3">
          {/* Minutaggio inizio traccia adiacente alla waveform */}
          <span className="font-mono text-xs font-bold text-[#2E2B2A] tracking-tighter shrink-0 w-11 text-right">
            {formatDuration(displayTime)}
          </span>

          {/* Waveform Scrubber con barre dense a passo costante ricampionate dinamicamente */}
          <div
            ref={scrubberRef}
            onPointerDown={handleScrubberPointerDown}
            onPointerMove={handleScrubberPointerMove}
            onPointerUp={handleScrubberPointerUp}
            onPointerCancel={handleScrubberPointerCancel}
            onLostPointerCapture={handleLostPointerCapture}
            onMouseEnter={() => setIsHoveringScrubber(true)}
            onMouseLeave={() => {
              setIsHoveringScrubber(false);
              setHoverTime(null);
            }}
            className="flex-1 min-w-0 max-w-[760px] h-9 flex items-center justify-between gap-[2px] cursor-pointer px-1 relative group touch-none"
            title={hoverTime !== null ? `Vai a ${formatDuration(hoverTime)}` : undefined}
          >
            {displayedWaveformBars.map((height, i) => {
              const barRatio = i / displayedWaveformBars.length;
              const isPlayed = barRatio <= displayRatio;
              const isCurrentEdge = Math.abs(barRatio - displayRatio) < 1 / displayedWaveformBars.length;

              return (
                <div
                  key={i}
                  className="flex items-center justify-center h-full flex-1 min-w-[3px] max-w-[6px]"
                >
                  <div
                    className={`w-full rounded-[1px] transition-all duration-75 ${
                      isCurrentEdge
                        ? 'bg-[#FF7033] shadow-sm shadow-[#DF5830]/50'
                        : isPlayed
                          ? 'bg-[#DF5830]'
                          : 'bg-[#D6CFBE] group-hover:bg-[#C8C0AE]'
                    }`}
                    style={{
                      height: `${height}px`,
                    }}
                  />
                </div>
              );
            })}
          </div>

          {/* Minutaggio fine traccia adiacente alla waveform */}
          <span className="font-mono text-xs font-bold text-[#5A544C] tracking-tighter shrink-0 w-11 text-left">
            {formatDuration(effectiveDuration)}
          </span>
        </div>

        {/* Spacer destro simmetrico per mantenere la waveform centrata sopra il trasporto */}
        <div className="w-[220px] lg:w-[280px] shrink-0" aria-hidden="true" />
      </div>

      {/* RIGA 2: CONTROLLI INFERIORI (Cover Mini + Tasti Squircle 3D + Rotary Knob) */}
      <div className="flex items-center justify-between gap-4 pt-1">
        
        {/* Sinistra: Mini preview copertina + Titolo + Artista */}
        <div className="flex items-center gap-3 flex-1 min-w-[180px]">
          <div className="w-11 h-11 rounded-lg overflow-hidden border border-[#D5CEC0] bg-[#E8E2D6] shrink-0 shadow-sm flex items-center justify-center">
            {currentTrack?.coverArt && !coverError ? (
              <img
                src={currentTrack.coverArt}
                alt={currentTrack.title}
                className="w-full h-full object-cover"
                onError={() => setCoverError(true)}
              />
            ) : (
              <Music2 className="w-5 h-5 text-[#8C857B]" />
            )}
          </div>
          <div className="min-w-0 pr-2">
            <p className="text-xs font-extrabold text-[#2E2B2A] truncate leading-tight" title={currentTrack?.title || 'Nessun brano'}>
              {currentTrack?.title || 'Nessun brano'}
            </p>
            <p className="text-[10px] text-[#7A7368] font-semibold truncate leading-tight mt-0.5" title={currentTrack?.artist || 'Seleziona una traccia'}>
              {currentTrack?.artist || 'In attesa'}
            </p>
          </div>
        </div>

        {/* Centro: Tasti di Controllo Squircle 3D con sottile linea di avanzamento sotto */}
        <div className="flex flex-col items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-2.5">
            {/* Shuffle */}
            <button
              onClick={onToggleShuffle}
              title={isShuffle ? 'Casuale attivo' : 'Casuale disattivo'}
              className={`w-9 h-9 rounded-lg btn-squircle-3d flex items-center justify-center transition-all ${
                isShuffle ? 'text-[#DF5830] font-bold shadow-inner border-[#DF5830]' : 'text-[#5A544C]'
              }`}
            >
              <Shuffle className="w-4 h-4" />
            </button>

            {/* Skip Previous */}
            <button
              onClick={onPrevious}
              title="Brano precedente"
              className="w-11 h-11 rounded-lg btn-squircle-3d flex items-center justify-center text-[#2E2B2A] hover:text-[#DF5830] transition-colors"
            >
              <SkipBack className="w-5 h-5 fill-current" />
            </button>

            {/* Play / Pause - Squircle 3D terracotta in risalto */}
            <button
              onClick={onTogglePlay}
              title={isPlaying ? 'Pausa' : 'Riproduci'}
              className={`w-[52px] h-[52px] rounded-xl flex items-center justify-center transition-all ${
                isPlaying
                  ? 'bg-[#DF5830] text-white btn-primary-glow border border-[#DF5830] active:scale-95'
                  : 'btn-squircle-3d text-[#2E2B2A] hover:text-[#DF5830] active:scale-95'
              }`}
            >
              {isPlaying ? (
                <Pause className="w-6 h-6 fill-current" />
              ) : (
                <Play className="w-6 h-6 fill-current ml-0.5" />
              )}
            </button>

            {/* Skip Next */}
            <button
              onClick={onNext}
              title="Brano successivo"
              className="w-11 h-11 rounded-lg btn-squircle-3d flex items-center justify-center text-[#2E2B2A] hover:text-[#DF5830] transition-colors"
            >
              <SkipForward className="w-5 h-5 fill-current" />
            </button>

            {/* Repeat */}
            <button
              onClick={onCycleRepeat}
              title={repeatMode === 'one' ? 'Ripeti traccia' : repeatMode === 'all' ? 'Ripeti tutto' : 'Ripeti disattivo'}
              className={`w-9 h-9 rounded-lg btn-squircle-3d flex items-center justify-center transition-all ${
                repeatMode !== 'off' ? 'text-[#DF5830] font-bold shadow-inner border-[#DF5830]' : 'text-[#5A544C]'
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="w-4 h-4" />
              ) : (
                <Repeat className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Sottile linea di avanzamento posizionata direttamente sotto i controlli */}
          <div className="w-44 h-[2px] bg-[#E2DBD0] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#DF5830] transition-all duration-150"
              style={{ width: `${progressRatio * 100}%` }}
            />
          </div>
        </div>

        {/* Destra: Strip DSP compatto + Speaker + Manopola rotativa analogica 3D */}
        <div className="flex-1 flex items-end justify-end gap-5 shrink-0">
          {dspControls}
          <div className="flex items-center gap-3 h-[76px] shrink-0">
            {/* Pulsante Mute / Icona Altoparlante */}
          <button
            onClick={handleMuteToggle}
            className="text-[#5A544C] hover:text-[#DF5830] transition-colors"
            title={localVolume === 0 ? 'Riattiva audio' : 'Disattiva audio'}
          >
            {localVolume === 0 ? (
              <VolumeX className="w-4 h-4 text-[#DF5830]" />
            ) : localVolume < 50 ? (
              <Volume1 className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4" />
            )}
          </button>

          {/* Quadrante Manopola con Tacche Radiali ingrandito del 60% */}
          <div
            ref={knobRef}
            onMouseDown={handleKnobMouseDown}
            onWheel={handleKnobWheel}
            className="relative w-[76px] h-[76px] flex items-center justify-center cursor-ns-resize group shrink-0"
            title={`Volume: ${localVolume}% (Trascina verticalmente o usa rotella)`}
          >
            {/* Tacche radiali graduate stampate sullo sfondo */}
            <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full pointer-events-none">
              {tickAngles.map((angle) => {
                const rad = ((angle - 90) * Math.PI) / 180;
                const r1 = 43;
                const r2 = 48;
                const x1 = 50 + r1 * Math.cos(rad);
                const y1 = 50 + r1 * Math.sin(rad);
                const x2 = 50 + r2 * Math.cos(rad);
                const y2 = 50 + r2 * Math.sin(rad);
                const isActive = angle <= knobAngle;

                return (
                  <line
                    key={angle}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={isActive ? '#DF5830' : '#C4BCAD'}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                );
              })}
            </svg>

            {/* Manopola circolare 3D analogica con prisma piramidale da parte a parte (+60%) */}
            <div
              className="w-[58px] h-[58px] rounded-full relative select-none flex items-center justify-center transition-transform duration-75"
              style={{
                transform: `rotate(${knobAngle}deg)`,
                filter: 'drop-shadow(0 4px 8px rgba(46, 43, 42, 0.25))',
              }}
            >
              <svg viewBox="0 0 100 100" className="w-full h-full">
                <defs>
                  {/* Finitura satinata della superficie circolare del disco */}
                  <linearGradient id="knobFaceGrad" x1="15%" y1="10%" x2="85%" y2="90%">
                    <stop offset="0%" stopColor="#FFFFFF" />
                    <stop offset="50%" stopColor="#F5F2EB" />
                    <stop offset="100%" stopColor="#DFD9CE" />
                  </linearGradient>

                  {/* Falda sinistra illuminata del prisma (riflesso luce) */}
                  <linearGradient id="prismLitFacet" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#ECE7DE" />
                    <stop offset="65%" stopColor="#FAFAF7" />
                    <stop offset="100%" stopColor="#FFFFFF" />
                  </linearGradient>

                  {/* Falda destra in ombra del prisma (versante scuro) */}
                  <linearGradient id="prismShadowFacet" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#877F72" />
                    <stop offset="35%" stopColor="#9C9487" />
                    <stop offset="100%" stopColor="#BEB6A8" />
                  </linearGradient>

                  {/* Ombra portata dal prisma sulla superficie piana del disco a destra */}
                  <linearGradient id="prismCastShadow" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#2D2824" stopOpacity="0.35" />
                    <stop offset="55%" stopColor="#2D2824" stopOpacity="0.12" />
                    <stop offset="100%" stopColor="#2D2824" stopOpacity="0" />
                  </linearGradient>

                  {/* Maschera circolare per ritagliare il prisma precisamente lungo il diametro */}
                  <clipPath id="knobCircleClip">
                    <circle cx="50" cy="50" r="46" />
                  </clipPath>
                </defs>

                {/* Superficie base del disco circolare */}
                <circle
                  cx="50"
                  cy="50"
                  r="46"
                  fill="url(#knobFaceGrad)"
                  stroke="#C6BEB0"
                  strokeWidth="1.2"
                />

                {/* PRISMA PIRAMIDALE IN RILIEVO DA PARTE A PARTE */}
                <g clipPath="url(#knobCircleClip)">
                  {/* Ombra morbida proiettata a destra della base del prisma */}
                  <rect x="58" y="0" width="10" height="100" fill="url(#prismCastShadow)" />

                  {/* Falda sinistra in luce del prisma */}
                  <rect x="42" y="0" width="8" height="100" fill="url(#prismLitFacet)" />

                  {/* Falda destra in ombra del prisma */}
                  <rect x="50" y="0" width="8" height="100" fill="url(#prismShadowFacet)" />

                  {/* Spigolo / Cresta centrale del prisma (highlight netto) */}
                  <line
                    x1="50"
                    y1="0"
                    x2="50"
                    y2="100"
                    stroke="#FFFFFF"
                    strokeWidth="1"
                    strokeLinecap="square"
                  />
                </g>

                {/* Micro-profilo di smusso interno lungo il perimetro */}
                <circle
                  cx="50"
                  cy="50"
                  r="45.2"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="0.8"
                  opacity="0.75"
                />
              </svg>
            </div>
          </div>

          {/* Valore numerico del volume */}
          <span className="font-mono text-xs font-bold text-[#5A544C] w-7 text-right">
            {localVolume}%
          </span>
          </div>
        </div>

      </div>

    </footer>
  );
};
