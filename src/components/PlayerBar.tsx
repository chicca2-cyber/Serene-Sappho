import React, { useState } from 'react';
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
  Plus, 
  Music2 
} from 'lucide-react';
import { PlaybackState, Track } from '../types.js';

interface PlayerBarProps {
  state: PlaybackState;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSeek: (seconds: number) => void;
  onVolumeChange: (volume: number) => void;
  onOpenQuickTag: (track: Track) => void;
  dspControls?: React.ReactNode;
}

function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '00:00';
  }
  const rounded = Math.floor(totalSeconds);
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

export const PlayerBar: React.FC<PlayerBarProps> = ({
  state,
  onTogglePlay,
  onNext,
  onPrevious,
  onToggleShuffle,
  onCycleRepeat,
  onSeek,
  onVolumeChange,
  onOpenQuickTag,
  dspControls,
}) => {
  const { currentTrack, isPlaying, currentTime, duration, volume, isShuffle, repeatMode } = state;
  const [previousVolume, setPreviousVolume] = useState(80);
  const [localVolume, setLocalVolume] = useState(volume);
  const [isDragging, setIsDragging] = useState(false);
  const [dragValue, setDragValue] = useState(currentTime);
  const isDraggingRef = React.useRef(false);
  const [coverError, setCoverError] = useState(false);

  React.useEffect(() => {
    setCoverError(false);
  }, [currentTrack?.id, currentTrack?.coverArt]);

  React.useEffect(() => {
    setLocalVolume(volume);
  }, [volume]);

  React.useEffect(() => {
    if (!isDraggingRef.current && Number.isFinite(currentTime) && currentTime >= 0) {
      setDragValue(currentTime);
    }
  }, [currentTime]);

  const handleVolumeInput = (val: number) => {
    setLocalVolume(val);
    onVolumeChange(val);
  };

  const handleMuteToggle = () => {
    if (localVolume > 0) {
      setPreviousVolume(localVolume);
      handleVolumeInput(0);
    } else {
      handleVolumeInput(previousVolume || 80);
    }
  };

  const effectiveDuration =
    Number.isFinite(duration) && duration > 0
      ? duration
      : currentTrack?.duration && Number.isFinite(currentTrack.duration) && currentTrack.duration > 0
        ? currentTrack.duration
        : 0;
  const safeCurrentTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
  const displayTime = isDragging ? dragValue : safeCurrentTime;
  const progressPercent = effectiveDuration > 0 ? Math.min(100, Math.max(0, (displayTime / effectiveDuration) * 100)) : 0;

  // Invia il comando reale onSeek una sola volta alla conclusione dell'interazione
  const commitSeek = (targetTime: number) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);
    if (effectiveDuration <= 0 || !Number.isFinite(targetTime)) return;
    const clamped = Math.max(0, Math.min(effectiveDuration, targetTime));
    onSeek(clamped);
  };

  return (
    <footer className="h-24 bg-[#0a0a0c] border-t border-zinc-800/80 px-4 flex items-center justify-between select-none z-50">
      {/* Sinistra: Brano Corrente & Copertina */}
      <div className="flex items-center gap-3.5 flex-1 min-w-[200px]">
        {currentTrack ? (
          <>
            <div className="w-14 h-14 rounded-lg bg-zinc-800 shrink-0 overflow-hidden shadow-md border border-zinc-700/50 flex items-center justify-center">
              {currentTrack.coverArt && !coverError ? (
                <img
                  src={currentTrack.coverArt}
                  alt={currentTrack.title}
                  className="w-full h-full object-cover"
                  onError={() => setCoverError(true)}
                />
              ) : (
                <Music2 className="w-6 h-6 text-zinc-600" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white truncate hover:underline cursor-pointer">
                {currentTrack.title}
              </p>
              <p className="text-xs text-zinc-400 truncate mt-0.5 hover:underline cursor-pointer">
                {currentTrack.artist}
              </p>
            </div>
            <button
              onClick={() => onOpenQuickTag(currentTrack)}
              title="Aggiungi a un gruppo / playlist"
              className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-emerald-400 hover:bg-zinc-800/80 transition-all shrink-0 active:scale-95"
            >
              <Plus className="w-4 h-4" />
            </button>
          </>
        ) : (
          <div className="flex items-center gap-3 text-zinc-600 text-xs">
            <div className="w-14 h-14 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center">
              <Music2 className="w-6 h-6 text-zinc-700" />
            </div>
            <span>Nessun brano in riproduzione</span>
          </div>
        )}
      </div>

      {/* Centro: Controlli di Riproduzione & Scrubber */}
      <div className="flex flex-col items-center justify-center flex-1 max-w-xl px-4 shrink-0">
        {/* Pulsanti principali */}
        <div className="flex items-center gap-5 mb-1.5">
          {/* Shuffle */}
          <button
            onClick={onToggleShuffle}
            title={isShuffle ? 'Disattiva riproduzione casuale' : 'Attiva riproduzione casuale'}
            className={`relative p-2 rounded-full transition-colors ${
              isShuffle ? 'text-emerald-400' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Shuffle className="w-4 h-4" />
            {isShuffle && (
              <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 bg-emerald-400 rounded-full" />
            )}
          </button>

          {/* Previous */}
          <button
            onClick={onPrevious}
            disabled={!currentTrack}
            title="Brano precedente (risale cronologia reale)"
            className="p-2 text-zinc-400 hover:text-white disabled:opacity-40 transition-colors active:scale-90"
          >
            <SkipBack className="w-5 h-5 fill-current" />
          </button>

          {/* Play / Pause Circolare in Stile Spotify */}
          <button
            onClick={onTogglePlay}
            disabled={!currentTrack}
            title={isPlaying ? 'Pausa' : 'Riproduci'}
            className="w-10 h-10 rounded-full bg-white hover:bg-emerald-400 text-black flex items-center justify-center shadow-lg transition-all active:scale-95 disabled:opacity-40 hover:scale-105"
          >
            {isPlaying ? (
              <Pause className="w-5 h-5 fill-black" />
            ) : (
              <Play className="w-5 h-5 fill-black ml-0.5" />
            )}
          </button>

          {/* Next */}
          <button
            onClick={onNext}
            disabled={!currentTrack}
            title="Brano successivo"
            className="p-2 text-zinc-400 hover:text-white disabled:opacity-40 transition-colors active:scale-90"
          >
            <SkipForward className="w-5 h-5 fill-current" />
          </button>

          {/* Repeat */}
          <button
            onClick={onCycleRepeat}
            title={`Modalità ripetizione: ${repeatMode}`}
            className={`relative p-2 rounded-full transition-colors ${
              repeatMode !== 'off' ? 'text-emerald-400' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {repeatMode === 'one' ? (
              <Repeat1 className="w-4 h-4" />
            ) : (
              <Repeat className="w-4 h-4" />
            )}
            {repeatMode !== 'off' && (
              <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 bg-emerald-400 rounded-full" />
            )}
          </button>
        </div>

        {/* Scrubber temporale */}
        <div className="w-full flex items-center gap-3">
          <span className="text-[11px] font-mono text-zinc-400 w-10 text-right">
            {formatDuration(displayTime)}
          </span>

          <div className="flex-1 relative group flex items-center h-4 cursor-pointer">
            <input
              type="range"
              min={0}
              max={effectiveDuration || 100}
              step="any"
              value={displayTime}
              onPointerDown={(e) => {
                isDraggingRef.current = true;
                setIsDragging(true);
                // Permette di continuare a ricevere gli eventi pointer anche se il mouse esce dal div
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {}
              }}
              onMouseDown={() => {
                isDraggingRef.current = true;
                setIsDragging(true);
              }}
              onTouchStart={() => {
                isDraggingRef.current = true;
                setIsDragging(true);
              }}
              onInput={(e) => {
                isDraggingRef.current = true;
                setIsDragging(true);
                setDragValue(Number((e.target as HTMLInputElement).value));
              }}
              onChange={(e) => {
                // In React onChange su range scatta durante lo scrub: aggiorniamo solo il rendering grafico
                isDraggingRef.current = true;
                setIsDragging(true);
                setDragValue(Number((e.target as HTMLInputElement).value));
              }}
              onPointerUp={(e) => {
                const targetTime = Number((e.target as HTMLInputElement).value);
                commitSeek(targetTime);
              }}
              onMouseUp={(e) => {
                const targetTime = Number((e.target as HTMLInputElement).value);
                commitSeek(targetTime);
              }}
              onTouchEnd={(e) => {
                const targetTime = Number((e.target as HTMLInputElement).value);
                commitSeek(targetTime);
              }}
              onKeyUp={(e) => {
                // Supporto per tasti freccia / Home / End da tastiera
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
                  isDraggingRef.current = true;
                  const targetTime = Number((e.target as HTMLInputElement).value);
                  commitSeek(targetTime);
                }
              }}
              disabled={!currentTrack || effectiveDuration <= 0}
              className="absolute inset-0 w-full h-full opacity-0 z-20 cursor-pointer"
            />
            {/* Barra background */}
            <div className="w-full h-1 bg-zinc-800 rounded-full overflow-hidden group-hover:h-1.5 transition-all">
              <div
                className="h-full bg-zinc-300 group-hover:bg-emerald-400 transition-all rounded-full"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            {/* Scrubber thumb - sempre visibile con feedback evidenziato durante lo scrub */}
            <div
              className={`absolute bg-white rounded-full shadow-md transition-all pointer-events-none -translate-x-1/2 z-10 ${
                isDragging ? 'w-4 h-4 bg-emerald-400 ring-2 ring-emerald-500/50' : 'w-2.5 h-2.5 group-hover:w-3.5 group-hover:h-3.5'
              }`}
              style={{ left: `${progressPercent}%` }}
            />
          </div>

          <span className="text-[11px] font-mono text-zinc-400 w-10 text-left">
            {formatDuration(effectiveDuration)}
          </span>
        </div>
      </div>

      {/* Destra: Strip DSP + Slider Volume */}
      <div className="flex items-center justify-end gap-4 flex-1 min-w-[180px] pr-2">
        {dspControls}
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={handleMuteToggle}
            title={localVolume === 0 ? 'Ripristina volume' : 'Muto'}
            className="text-zinc-400 hover:text-white transition-colors"
          >
            {localVolume === 0 ? (
              <VolumeX className="w-4 h-4 text-red-400" />
            ) : localVolume < 50 ? (
              <Volume1 className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4" />
            )}
          </button>

          <div className="w-24 relative group flex items-center h-4 cursor-pointer">
            <input
              type="range"
              min={0}
              max={100}
              value={localVolume}
              onInput={(e) => handleVolumeInput(Number((e.target as HTMLInputElement).value))}
              onChange={(e) => handleVolumeInput(Number(e.target.value))}
              className="absolute inset-0 w-full h-full opacity-0 z-10 cursor-pointer"
            />
            <div className="w-full h-1 bg-zinc-800 rounded-full overflow-hidden group-hover:h-1.5 transition-all">
              <div
                className="h-full bg-zinc-400 group-hover:bg-emerald-400 transition-all rounded-full"
                style={{ width: `${localVolume}%` }}
              />
            </div>
            <div
              className="absolute w-2.5 h-2.5 bg-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none -translate-x-1/2"
              style={{ left: `${localVolume}%` }}
            />
          </div>
        </div>
      </div>
    </footer>
  );
};
