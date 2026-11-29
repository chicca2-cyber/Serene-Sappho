import React from 'react';
import { Play, Pause, Plus, Trash2, Clock, Music2, Volume2 } from 'lucide-react';
import { Track, TrackSortKey, SortDirection } from '../types.js';
import { useAutoScrollActiveTrack } from '../hooks/useAutoScrollActiveTrack.js';

interface TrackListProps {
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

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

const TrackCover: React.FC<{ coverArt?: string; title: string }> = ({ coverArt, title }) => {
  const [hasError, setHasError] = React.useState(false);

  React.useEffect(() => {
    setHasError(false);
  }, [coverArt]);

  if (!coverArt || hasError) {
    return <Music2 className="w-4 h-4 text-zinc-600" />;
  }

  return (
    <img
      src={coverArt}
      alt={title}
      className="w-full h-full object-cover"
      loading="lazy"
      onError={() => setHasError(true)}
    />
  );
};

export const TrackList: React.FC<TrackListProps> = ({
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
}) => {
  const { containerRef, activeItemRef } = useAutoScrollActiveTrack(currentTrack?.id ?? null, {
    visibilityMarginPx: 12,
  });

  const renderDirArrow = (key: TrackSortKey) => {
    if (sortKey !== key || key === 'default') return null;
    return <span className="ml-1 text-emerald-400">{sortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-gradient-to-b from-[#18181c] to-[#0f0f12]">
      {/* List Header */}
      <div className="p-8 pb-4 shrink-0">
        <h2 className="text-2xl font-bold text-white tracking-tight">{title}</h2>
        {subtitle && <p className="text-xs text-zinc-400 mt-1 font-medium">{subtitle}</p>}
        <div className="flex items-center gap-2 mt-2 text-xs text-zinc-400 font-semibold">
          <span>{tracks.length} brani</span>
          <span>•</span>
          <span>
            {Math.round(tracks.reduce((acc, t) => acc + t.duration, 0) / 60)} min totali
          </span>
        </div>
      </div>

      {/* Table Column Headers */}
      <div className="px-8 py-2.5 border-b border-zinc-800/80 grid grid-cols-12 gap-4 text-xs font-semibold text-zinc-400 uppercase tracking-wider select-none items-center">
        <div className="col-span-1 text-center">
          <button
            type="button"
            onClick={() => onChangeSort?.('default')}
            disabled={!onChangeSort}
            title="Ripristina ordine predefinito"
            className={`transition-colors ${
              onChangeSort ? 'cursor-pointer hover:text-white' : ''
            } ${sortKey === 'default' ? 'text-emerald-400' : ''}`}
          >
            #
          </button>
        </div>
        <div className="col-span-5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => onChangeSort?.('title')}
            disabled={!onChangeSort}
            title="Ordina per Titolo"
            className={`transition-colors uppercase tracking-wider ${
              onChangeSort ? 'cursor-pointer hover:text-white' : ''
            } ${sortKey === 'title' ? 'text-emerald-400' : ''}`}
          >
            Titolo{renderDirArrow('title')}
          </button>
          <span className="text-zinc-700">/</span>
          <button
            type="button"
            onClick={() => onChangeSort?.('artist')}
            disabled={!onChangeSort}
            title="Ordina per Artista"
            className={`transition-colors uppercase tracking-wider ${
              onChangeSort ? 'cursor-pointer hover:text-white' : ''
            } ${sortKey === 'artist' ? 'text-emerald-400' : ''}`}
          >
            Artista{renderDirArrow('artist')}
          </button>
        </div>
        <div className="col-span-3">Album</div>
        <div className="col-span-2">Genere</div>
        <div className="col-span-1 flex items-center justify-end pr-3">
          <button
            type="button"
            onClick={() => onChangeSort?.('duration')}
            disabled={!onChangeSort}
            title="Ordina per Durata"
            className={`flex items-center transition-colors ${
              onChangeSort ? 'cursor-pointer hover:text-white' : ''
            } ${sortKey === 'duration' ? 'text-emerald-400' : ''}`}
          >
            <Clock className="w-3.5 h-3.5" />
            {renderDirArrow('duration')}
          </button>
        </div>
      </div>

      {/* Track Rows */}
      <div ref={containerRef} className="flex-1 overflow-y-auto px-6 py-2">
        {tracks.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center">
            <Music2 className="w-12 h-12 text-zinc-700 mb-3" />
            <p className="text-zinc-400 font-medium text-sm">Nessuna traccia trovata</p>
            <p className="text-zinc-600 text-xs mt-1">
              Seleziona un'altra categoria o aggiungi una cartella musicale dalla barra laterale.
            </p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {tracks.map((track, index) => {
              const isCurrent = currentTrack?.id === track.id;
              const isCurrentPlaying = isCurrent && isPlaying;

              return (
                <div
                  key={track.id}
                  ref={isCurrent ? activeItemRef : null}
                  onClick={() => onPlayTrack(track)}
                  className={`group grid grid-cols-12 gap-4 items-center px-3 py-2 rounded-lg transition-all cursor-pointer select-none active:bg-zinc-800/60 ${
                    isCurrent
                      ? 'bg-zinc-800/80 text-white'
                      : 'hover:bg-zinc-800/40 text-zinc-300'
                  }`}
                >
                  {/* # / Play Icon */}
                  <div className="col-span-1 flex items-center justify-center text-xs">
                    <div className="w-7 h-7 flex items-center justify-center rounded-full transition-transform active:scale-95">
                      {isCurrent ? (
                        isCurrentPlaying ? (
                          <div className="flex items-center gap-0.5">
                            <span className="w-1 h-3.5 bg-emerald-400 rounded-full animate-pulse" />
                            <span className="w-1 h-4 bg-emerald-400 rounded-full animate-pulse delay-75" />
                            <span className="w-1 h-2.5 bg-emerald-400 rounded-full animate-pulse delay-150" />
                          </div>
                        ) : (
                          <Pause className="w-3.5 h-3.5 text-emerald-400 fill-emerald-400" />
                        )
                      ) : (
                        <>
                          <span className="group-hover:hidden text-zinc-400 font-mono text-xs">
                            {index + 1}
                          </span>
                          <Play className="hidden group-hover:block w-3.5 h-3.5 text-white fill-white ml-0.5" />
                        </>
                      )}
                    </div>
                  </div>

                  {/* Titolo, Artista & Cover */}
                  <div className="col-span-5 flex items-center gap-3 min-w-0 pr-2">
                    <div className="w-10 h-10 rounded-md bg-zinc-800 shrink-0 overflow-hidden shadow-sm flex items-center justify-center border border-zinc-700/40">
                      <TrackCover coverArt={track.coverArt} title={track.title} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-semibold truncate ${
                          isCurrent ? 'text-emerald-400' : 'text-zinc-100 group-hover:text-white'
                        }`}
                      >
                        {track.title}
                      </p>
                      <p className="text-xs text-zinc-400 truncate mt-0.5">{track.artist}</p>
                    </div>
                  </div>

                  {/* Album */}
                  <div className="col-span-3 text-xs text-zinc-400 truncate pr-2">
                    {track.album || '―'}
                  </div>

                  {/* Genere */}
                  <div className="col-span-2 text-xs truncate">
                    {track.genre ? (
                      <span className="px-2 py-0.5 rounded-full bg-zinc-800/80 text-zinc-300 border border-zinc-700/40 text-[11px] font-medium">
                        {track.genre}
                      </span>
                    ) : (
                      <span className="text-zinc-600">―</span>
                    )}
                  </div>

                  {/* Durata, Tag e Rimozione */}
                  <div className="col-span-1 flex items-center justify-end gap-1.5 pr-2 text-xs font-mono text-zinc-400">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenQuickTag(track);
                      }}
                      title="Assegna a Gruppo / Playlist"
                      className="opacity-0 group-hover:opacity-100 w-7 h-7 flex items-center justify-center rounded-full hover:bg-zinc-700/60 text-zinc-300 hover:text-emerald-400 transition-all"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                    {onRemoveTrack && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveTrack(track);
                        }}
                        title={removeTrackLabel}
                        className="opacity-0 group-hover:opacity-100 w-7 h-7 flex items-center justify-center rounded-full hover:bg-zinc-700/60 text-zinc-400 hover:text-red-400 transition-all"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <span>{formatDuration(track.duration)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
