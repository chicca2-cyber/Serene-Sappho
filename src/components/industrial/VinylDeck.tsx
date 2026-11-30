import React, { useState, useEffect } from 'react';
import { Music2 } from 'lucide-react';
import { Track } from '../../types.js';

interface VinylDeckProps {
  currentTrack: Track | null;
  isPlaying: boolean;
}

function formatDuration(totalSeconds?: number): string {
  if (typeof totalSeconds !== 'number' || !Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '--:--';
  }
  const rounded = Math.floor(totalSeconds);
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

function extractAudioFormat(filePath?: string): string {
  if (!filePath || typeof filePath !== 'string') return 'AUDIO';
  const clean = filePath.split('?')[0].split('#')[0];
  const lastDot = clean.lastIndexOf('.');
  if (lastDot === -1 || lastDot === clean.length - 1) return 'AUDIO';
  return clean.slice(lastDot + 1).toUpperCase();
}

function formatSampleRate(hz?: number): string | null {
  if (typeof hz !== 'number' || !Number.isFinite(hz) || hz <= 0) return null;
  return `${Number((hz / 1000).toFixed(1))} kHz`;
}

export const VinylDeck: React.FC<VinylDeckProps> = ({ currentTrack, isPlaying }) => {
  const [coverError, setCoverError] = useState(false);

  useEffect(() => {
    setCoverError(false);
  }, [currentTrack?.id, currentTrack?.coverArt]);

  const title = currentTrack?.title || 'Nessun brano';
  const artist = currentTrack?.artist || 'In attesa di riproduzione';
  const tagOrAlbum = currentTrack?.album || currentTrack?.genre || 'Hi-Fi Audio';

  const ext = currentTrack ? extractAudioFormat(currentTrack.filePath) : null;
  const bitrateVal =
    currentTrack && typeof currentTrack.bitrate === 'number' && Number.isFinite(currentTrack.bitrate) && currentTrack.bitrate > 0
      ? currentTrack.bitrate
      : null;
  const sampleRateText = currentTrack ? formatSampleRate(currentTrack.sampleRate) : null;

  const formatText = currentTrack
    ? bitrateVal || sampleRateText
      ? [ext, bitrateVal ? `${bitrateVal}k` : null, sampleRateText].filter(Boolean).join(' · ')
      : currentTrack.year
        ? `${ext} · ${currentTrack.year}`
        : ext!
    : '—';

  const formatTooltip = currentTrack
    ? [ext, bitrateVal ? `${bitrateVal} kbps` : null, sampleRateText, currentTrack.year ? String(currentTrack.year) : null]
        .filter(Boolean)
        .join(' · ')
    : '—';

  return (
    <div className="w-[300px] min-[1400px]:w-[clamp(360px,26vw,660px)] shrink-0 min-[1400px]:h-full flex flex-col select-none px-3 pt-5 pb-6">
      {/* Card Deck principale con elevazione tattile morbida a 135° */}
      <div className="w-full elevation-container p-4 min-[1400px]:p-5 2xl:p-6 min-[1400px]:pb-6 flex flex-col [@media(min-width:1400px)_and_(min-height:860px)]:justify-between [@media(min-width:1400px)_and_(min-height:860px)]:min-h-[85%] max-h-full relative">
        {/* Rivetti discreti agli angoli a filo superficie */}
        <div className="w-2 h-2 rounded-full border border-white/80 bg-[#E8E2D6] absolute top-3.5 left-3.5 shadow-inner"></div>
        <div className="w-2 h-2 rounded-full border border-white/80 bg-[#E8E2D6] absolute top-3.5 right-3.5 shadow-inner"></div>
        <div className="w-2 h-2 rounded-full border border-white/80 bg-[#E8E2D6] absolute bottom-3.5 left-3.5 shadow-inner"></div>
        <div className="w-2 h-2 rounded-full border border-white/80 bg-[#E8E2D6] absolute bottom-3.5 right-3.5 shadow-inner"></div>

        {/* Sezione superiore: Header + Giradischi + Optical tracking */}
        <div className="flex flex-col [@media(min-width:1400px)_and_(min-height:860px)]:flex-1">
          {/* Header Superiore del Deck: 33 RPM e REEL STATUS */}
          <div className="flex items-center justify-between text-[10px] font-mono mb-3 px-3">
            <span className="flex items-center gap-1.5 text-[#5A544C] font-bold">
              <span className="w-1.5 h-1.5 rounded-full border border-[#5A544C]"></span>
              33 RPM ↺
            </span>
            <span className="flex items-center gap-1.5 text-[#DF5830] font-bold">
              <span
                className={`w-2 h-2 rounded-full bg-[#DF5830] ${
                  isPlaying ? 'animate-ping' : 'opacity-40'
                }`}
                style={{ animationDuration: '2s' }}
              ></span>
              REEL STATUS: {isPlaying ? 'PLAYING' : 'PAUSED'}
            </span>
          </div>

          {/* Alloggiamento Concavo Circolare (Turntable Well) */}
          <div className="w-[230px] h-[230px] min-[1400px]:w-[min(86%,calc(100vh-480px))] min-[1400px]:h-auto min-[1400px]:max-w-[540px] min-[1400px]:aspect-square rounded-full turntable-well mx-auto [@media(min-width:1400px)_and_(min-height:860px)]:my-auto flex items-center justify-center p-2.5 min-[1400px]:p-3.5 relative border border-[#DFD9CD] shadow-sm">
          
          {/* IL DISCO VINILE / CD ROTANTE: Usa la copertina originale del brano come base (Zero ricalcolo) */}
          <div
            className={`w-full h-full rounded-full vinyl-spinning relative overflow-hidden shadow-2xl flex items-center justify-center ${
              isPlaying ? '' : 'vinyl-paused'
            }`}
          >
            {/* BASE COPERTINA REALE */}
            <div className="absolute inset-0 bg-[#2D2A28] flex items-center justify-center">
              {currentTrack?.coverArt && !coverError ? (
                <img
                  src={currentTrack.coverArt}
                  alt={title}
                  className="w-full h-full object-cover"
                  onError={() => setCoverError(true)}
                />
              ) : (
                <div className="w-full h-full relative bg-gradient-to-br from-[#2D2A28] via-[#1E1C1B] to-[#121110] text-[#DF5830]">
                  <Music2 className="w-7 h-7 min-[1400px]:w-10 min-[1400px]:h-10 opacity-85 absolute left-1/2 top-[21%] -translate-x-1/2 -translate-y-1/2" />
                  <span className="text-[12px] min-[1400px]:text-[15.5px] font-mono text-[#A89F91] tracking-[0.18em] font-bold whitespace-nowrap absolute left-1/2 bottom-[22%] -translate-x-1/2 translate-y-1/2">
                    SERENE HI-FI
                  </span>
                </div>
              )}
            </div>

            {/* OVERLAY SCANALATURE CONCENTRICHE DEL VINILE (Effetto ottico trasparente a costo zero) */}
            <div className="absolute inset-0 vinyl-grooves rounded-full pointer-events-none"></div>

            {/* Riflessi di luce radiali del vinile (Glossy Sheen) */}
            <div
              className="absolute inset-0 rounded-full opacity-25 pointer-events-none"
              style={{
                background:
                  'conic-gradient(from 45deg, transparent 0deg, rgba(255,255,255,0.7) 45deg, transparent 90deg, transparent 180deg, rgba(255,255,255,0.7) 225deg, transparent 270deg)',
              }}
            ></div>

            {/* CLAMP CENTRALE IN RILIEVO 3D A 3 LOBI (Identico alla foto di riferimento, ruota solidale col disco) */}
            <div className="spindle-hub-3d z-30 pointer-events-none">
              <svg viewBox="0 0 100 100" className="w-[117%] h-[117%] max-w-none shrink-0 drop-shadow-md">
                <defs>
                  <linearGradient id="deckHubBevel" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#4A433D" />
                    <stop offset="50%" stopColor="#342F2B" />
                    <stop offset="100%" stopColor="#1C1917" />
                  </linearGradient>
                  <filter id="deckHubShadow" x="-20%" y="-20%" width="140%" height="140%">
                    <feDropShadow dx="0" dy="1.5" stdDeviation="1" floodColor="#000000" floodOpacity="0.6" />
                  </filter>
                </defs>

                <g filter="url(#deckHubShadow)">
                  {/* 3 bracci arrotondati a 120° (uno rivolto in basso a 90°, due in alto) */}
                  <rect x="44" y="50" width="12" height="32" rx="6" fill="url(#deckHubBevel)" />
                  <rect x="44" y="50" width="12" height="32" rx="6" fill="url(#deckHubBevel)" transform="rotate(120 50 50)" />
                  <rect x="44" y="50" width="12" height="32" rx="6" fill="url(#deckHubBevel)" transform="rotate(240 50 50)" />
                  {/* Anello centrale in rilievo */}
                  <circle cx="50" cy="50" r="18" fill="url(#deckHubBevel)" />
                  <circle cx="50" cy="50" r="18" fill="none" stroke="#5A524A" strokeWidth="1.2" />
                </g>

                {/* Incavo concavo perno centrale */}
                <circle cx="50" cy="50" r="10" fill="#141210" stroke="#25211E" strokeWidth="1.5" />
                <circle cx="50" cy="50" r="3.5" fill="#0A0908" />
              </svg>
            </div>

          </div>

        </div>

          {/* Indicatore "optical tracking" in basso a destra */}
          <div className="flex items-center justify-end gap-1.5 text-[9px] font-mono text-[#8C857B] mt-2.5 px-3">
            <span>optical tracking</span>
            <span
              className={`w-2 h-2 rounded-full ${
                isPlaying ? 'bg-emerald-500 shadow-sm shadow-emerald-500/50' : 'bg-zinc-400'
              }`}
            ></span>
          </div>
        </div>

        {/* Sezione inferiore ancorata in basso: Divisore + Titolo/Artista + Metadati Brano */}
        <div className="mt-auto px-1">
          {/* Divisore sottile con gap */}
          <div className="h-[1px] bg-[#E8E2D6] my-3"></div>

          {/* Titolo Album & Dettagli Brano */}
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <h2 
                className="text-base min-[1400px]:text-lg font-extrabold text-[#2E2B2A] tracking-tight leading-snug uppercase line-clamp-2" 
                title={title}
              >
                {title}
              </h2>
              <p className="text-xs min-[1400px]:text-sm text-[#7A746B] font-semibold mt-0.5 truncate" title={artist}>
                {artist}
              </p>
            </div>
            {/* Micro-Badge Terracotta Flat senza luci né ombre (non cliccabile) */}
            <span className="badge-flat-terracotta px-2.5 py-1 text-[10px] font-bold font-mono flex items-center gap-1.5 shrink-0 mt-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#DF5830]"></span>
              <span className="truncate max-w-[85px] min-[1400px]:max-w-[140px]">{tagOrAlbum}</span>
            </span>
          </div>

          {/* Griglia tecnica metadati (visibile a schermo intero) */}
          <div className="hidden [@media(min-width:1400px)_and_(min-height:860px)]:grid grid-cols-2 gap-x-4 gap-y-2.5 pt-3.5 mt-3.5 border-t border-[#E8E2D6] font-mono">
            <div className="min-w-0">
              <p className="text-[9px] font-bold uppercase tracking-wider text-[#8C857B]">Album</p>
              <p className="text-[11px] xl:text-xs font-bold text-[#2E2B2A] truncate" title={currentTrack?.album || '—'}>
                {currentTrack?.album || '—'}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[9px] font-bold uppercase tracking-wider text-[#8C857B]">Genere</p>
              <p className="text-[11px] xl:text-xs font-bold text-[#2E2B2A] truncate" title={currentTrack?.genre || '—'}>
                {currentTrack?.genre || '—'}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[9px] font-bold uppercase tracking-wider text-[#8C857B]">Durata</p>
              <p className="text-[11px] xl:text-xs font-bold text-[#2E2B2A] truncate" title={formatDuration(currentTrack?.duration)}>
                {formatDuration(currentTrack?.duration)}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[9px] font-bold uppercase tracking-wider text-[#8C857B]">Formato</p>
              <p className="text-[11px] xl:text-xs font-bold text-[#2E2B2A] truncate" title={formatTooltip}>
                {formatText}
              </p>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
