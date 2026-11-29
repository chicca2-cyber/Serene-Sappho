import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Track, TrackSortKey, SortDirection } from '../../types.js';
import { useAutoScrollActiveTrack } from '../../hooks/useAutoScrollActiveTrack.js';

interface IndustrialTrackListProps {
  tracks: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  onPlayTrack: (track: Track) => void;
  onOpenQuickTag: (track: Track) => void;
  onRemoveTrack?: (track: Track) => void;
  removeTrackLabel?: string;
  title: string;
  subtitle?: React.ReactNode;
  sortKey?: TrackSortKey;
  sortDir?: SortDirection;
  onChangeSort?: (key: TrackSortKey) => void;
  onToggleSortDir?: () => void;
}

const SORT_OPTIONS: Array<[TrackSortKey, string]> = [
  ['default', 'Default'],
  ['title', 'Titolo'],
  ['artist', 'Artista'],
  ['duration', 'Durata'],
];

function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '00:00';
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

export const IndustrialTrackList: React.FC<IndustrialTrackListProps> = ({
  tracks,
  currentTrack,
  isPlaying,
  onPlayTrack,
  onOpenQuickTag,
  onRemoveTrack,
  removeTrackLabel = 'Rimuovi brano dalla libreria',
  title,
  subtitle,
  sortKey = 'default',
  sortDir = 'asc',
  onChangeSort,
  onToggleSortDir,
}) => {
  const { containerRef, activeItemRef } = useAutoScrollActiveTrack(currentTrack?.id ?? null, {
    visibilityMarginPx: 20,
  });

  return (
    <div className="flex-1 min-w-0 flex flex-col overflow-hidden select-none">
      {/* Header compatto con controlli di ordinamento */}
      {(title || subtitle || onChangeSort) && (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2 px-1">
          <div className="flex items-center gap-2.5 min-w-0">
            {title && <h3 className="text-xs font-bold text-[#2E2B2A] uppercase tracking-wider truncate">{title}</h3>}
            {subtitle && <div className="text-[11px] text-[#8C857B] font-mono shrink-0">{subtitle}</div>}
          </div>
          {onChangeSort && (
            <div className="flex items-center gap-1 text-[10px] font-mono shrink-0">
              {SORT_OPTIONS.map(([key, label]) => {
                const isActive = sortKey === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onChangeSort(key)}
                    title={isActive && key !== 'default' ? `Ordina per ${label} (clicca per invertire)` : `Ordina per ${label}`}
                    className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#DF5830]/15 text-[#DF5830] border border-[#DF5830]/35 font-bold'
                        : 'text-[#7A746B] hover:text-[#2E2B2A] hover:bg-[#E8E2D6] border border-transparent'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
              {sortKey !== 'default' && onToggleSortDir && (
                <button
                  type="button"
                  onClick={onToggleSortDir}
                  title={sortDir === 'asc' ? 'Ordine crescente (clicca per decrescente)' : 'Ordine decrescente (clicca per crescente)'}
                  className="px-1.5 py-0.5 rounded-md bg-[#E8E2D6] text-[#DF5830] hover:bg-[#DF5830]/15 font-bold cursor-pointer"
                >
                  {sortDir === 'asc' ? '↑' : '↓'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Lista card responsive (1 colonna base, 2 colonne da 1600px+) con cuscinetto anti-clipping */}
      <div ref={containerRef} className="flex-1 overflow-y-auto px-4 pt-5 pb-8 grid grid-cols-1 min-[1600px]:grid-cols-2 gap-3.5 content-start">
        {tracks.length === 0 ? (
          <div className="col-span-full p-8 text-center text-xs text-[#8C857B] font-mono">
            Nessun brano presente in questa vista.
          </div>
        ) : (
          tracks.map((track, index) => {
            const isCurrent = currentTrack?.id === track.id;
            const isCurrentPlaying = isCurrent && isPlaying;

            return (
              <div
                key={track.id}
                ref={isCurrent ? activeItemRef : null}
                onClick={() => onPlayTrack(track)}
                className={`py-2 px-3 card-3d flex items-center justify-between cursor-pointer group transition-all ${
                  isCurrent ? 'card-active' : ''
                }`}
              >
                {/* Sinistra: Numero + Indicatore / Mini Waveform + Titolo e Artista */}
                <div className="flex items-center gap-2.5 min-w-0 pr-2">
                  <span
                    className={`font-mono font-bold text-xs w-3.5 shrink-0 ${
                      isCurrent ? 'text-[#DF5830]' : 'text-[#8C857B]'
                    }`}
                  >
                    {index + 1}
                  </span>

                  {/* Icona o Mini Waveform */}
                  {isCurrentPlaying ? (
                    <div className="flex items-end gap-0.5 h-3 w-3.5 text-[#DF5830] shrink-0">
                      <span className="w-1 bg-[#DF5830] rounded-full h-2.5 animate-pulse"></span>
                      <span
                        className="w-1 bg-[#DF5830] rounded-full h-1.5 animate-pulse"
                        style={{ animationDelay: '150ms' }}
                      ></span>
                      <span
                        className="w-1 bg-[#DF5830] rounded-full h-3 animate-pulse"
                        style={{ animationDelay: '300ms' }}
                      ></span>
                    </div>
                  ) : (
                    <span className="w-3.5 shrink-0"></span>
                  )}

                  {/* Titolo e Artista */}
                  <div className="min-w-0">
                    <p
                      className={`text-xs font-bold truncate leading-tight ${
                        isCurrent ? 'text-[#2E2B2A]' : 'text-[#2E2B2A] group-hover:text-[#DF5830]'
                      }`}
                      title={track.title}
                    >
                      {track.title}
                    </p>
                    <p className="text-[10px] text-[#8C857B] font-medium leading-tight truncate mt-0.5" title={track.artist}>
                      {track.artist}
                    </p>
                  </div>
                </div>

                {/* Destra: QuickTag + Rimozione + Pallino di stato + Durata */}
                <div className="flex items-center gap-2.5 shrink-0 text-xs font-mono">
                  {/* Pulsante aggiungi a gruppo / quick tag */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenQuickTag(track);
                    }}
                    title="Aggiungi a un gruppo"
                    className="opacity-0 group-hover:opacity-100 p-1 text-[#8C857B] hover:text-[#DF5830] transition-opacity"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>

                  {onRemoveTrack && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveTrack(track);
                      }}
                      title={removeTrackLabel}
                      className="opacity-0 group-hover:opacity-100 p-1 text-[#8C857B] hover:text-red-600 transition-opacity"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {/* Indicatore a pallino */}
                  {isCurrent ? (
                    <span className="w-2 h-2 rounded-full bg-[#DF5830]"></span>
                  ) : track.genre ? (
                    <span className="w-2 h-2 rounded-full bg-[#DF5830]/80"></span>
                  ) : (
                    <span className="w-2 h-2 rounded-full border border-[#B8B1A5]"></span>
                  )}

                  <span className="text-[#B8B1A5] text-[11px]">---</span>
                  <span className={`font-mono text-xs ${isCurrent ? 'font-bold text-[#2E2B2A]' : 'text-[#666055]'}`}>
                    {formatDuration(track.duration)}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
