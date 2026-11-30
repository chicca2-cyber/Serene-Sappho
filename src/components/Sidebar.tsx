import React from 'react';
import { 
  Music, 
  FolderPlus, 
  Mic2, 
  Tags, 
  ListMusic, 
  Disc, 
  Sparkles,
  Library,
  Trash2,
  Search
} from 'lucide-react';
import { Group } from '../types.js';

interface SidebarProps {
  currentView: string;
  selectedCategory: string | null;
  onSelectView: (view: string, category?: string | null) => void;
  groups: Group[];
  totalTracksCount: number;
  onOpenFolderDialog: () => void;
  isScanning: boolean;
  onRemoveGroup?: (group: Group) => void;
  onCheckMissingTracks?: () => void;
  isCheckingMissing?: boolean;
  onToggleSkin?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentView,
  selectedCategory,
  onSelectView,
  groups,
  totalTracksCount,
  onOpenFolderDialog,
  isScanning,
  onRemoveGroup,
  onCheckMissingTracks,
  isCheckingMissing = false,
  onToggleSkin,
}) => {
  return (
    <aside className="w-64 bg-[#0a0a0c] border-r border-zinc-800/80 flex flex-col h-full select-none">
      {/* Brand Header */}
      <div className="p-6 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleSkin}
            title="Clicca per passare alla skin Industrial E-Ink"
            aria-label="Cambia skin in Industrial E-Ink"
            className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 hover:brightness-110 flex items-center justify-center shadow-lg shadow-emerald-500/20 cursor-pointer transition-all active:scale-95 shrink-0"
          >
            <Music className="w-5 h-5 text-black" />
          </button>
          <div>
            <h1 className="font-bold text-base tracking-wide text-white">Serene Sappho</h1>
            <p className="text-[11px] text-zinc-400 font-medium">Music Player</p>
          </div>
        </div>
      </div>

      {/* Main Navigation */}
      <div className="px-3 py-2 space-y-1">
        <button
          onClick={() => onSelectView('all')}
          className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            currentView === 'all' && !selectedCategory
              ? 'bg-zinc-800/90 text-white shadow-sm'
              : 'text-zinc-400 hover:text-white hover:bg-zinc-800/40'
          }`}
        >
          <div className="flex items-center gap-3">
            <Library className={`w-4 h-4 ${currentView === 'all' && !selectedCategory ? 'text-emerald-400' : ''}`} />
            <span>Tutti i brani</span>
          </div>
          <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800/60 text-zinc-400 font-medium">
            {totalTracksCount}
          </span>
        </button>

        <button
          onClick={() => onSelectView('artists')}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            currentView === 'artists'
              ? 'bg-zinc-800/90 text-white shadow-sm'
              : 'text-zinc-400 hover:text-white hover:bg-zinc-800/40'
          }`}
        >
          <Mic2 className={`w-4 h-4 ${currentView === 'artists' ? 'text-emerald-400' : ''}`} />
          <span>Artisti</span>
        </button>

        <button
          onClick={() => onSelectView('genres')}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            currentView === 'genres'
              ? 'bg-zinc-800/90 text-white shadow-sm'
              : 'text-zinc-400 hover:text-white hover:bg-zinc-800/40'
          }`}
        >
          <Tags className={`w-4 h-4 ${currentView === 'genres' ? 'text-emerald-400' : ''}`} />
          <span>Generi</span>
        </button>
      </div>

      {/* Action Button: Scan Folder + Check Missing */}
      <div className="px-4 py-3 space-y-2">
        <button
          onClick={onOpenFolderDialog}
          disabled={isScanning}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-zinc-900 border border-zinc-700/60 hover:border-emerald-500/50 hover:bg-zinc-800/80 text-zinc-200 hover:text-emerald-400 text-xs font-semibold shadow-sm transition-all active:scale-[0.98] disabled:opacity-50"
        >
          {isScanning ? (
            <div className="w-4 h-4 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
          ) : (
            <FolderPlus className="w-4 h-4 text-emerald-400" />
          )}
          <span>{isScanning ? 'Scansione in corso...' : 'Aggiungi cartella'}</span>
        </button>

        {onCheckMissingTracks && (
          <button
            onClick={onCheckMissingTracks}
            disabled={isCheckingMissing || totalTracksCount === 0}
            title="Controlla se tutti i brani in libreria esistono ancora su disco"
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-zinc-900/60 border border-zinc-800 hover:border-emerald-500/40 text-zinc-400 hover:text-emerald-400 text-[11px] font-medium transition-all active:scale-[0.98] disabled:opacity-50"
          >
            {isCheckingMissing ? (
              <div className="w-3.5 h-3.5 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span>{isCheckingMissing ? 'Verifica in corso...' : 'Verifica file mancanti'}</span>
          </button>
        )}
      </div>

      <div className="mx-4 my-1 border-t border-zinc-800/60" />

      {/* Playlist & Gruppi Dinamici */}
      <div className="flex-1 overflow-y-auto px-3 py-2">
        <div className="px-3 py-1.5 flex items-center justify-between text-xs font-semibold text-zinc-400 uppercase tracking-wider">
          <span className="flex items-center gap-1.5">
            <ListMusic className="w-3.5 h-3.5" />
            Gruppi & Playlist
          </span>
          <span className="text-[11px] text-zinc-500">{groups.length}</span>
        </div>

        {groups.length === 0 ? (
          <div className="px-3 py-4 text-center">
            <p className="text-xs text-zinc-400">Nessun gruppo creato.</p>
            <p className="text-[11px] text-zinc-400 mt-1">
              Usa il pulsante <span className="text-emerald-400 font-bold">+</span> sui brani per catalogarli al volo.
            </p>
          </div>
        ) : (
          <div className="space-y-0.5 mt-1">
            {groups.map((group) => {
              const isSelected = currentView === 'group' && selectedCategory === group.name;
              return (
                <div key={group.id} className="group/item flex items-center gap-1">
                  <button
                    onClick={() => onSelectView('group', group.name)}
                    className={`flex-1 min-w-0 flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-all group ${
                      isSelected
                        ? 'bg-emerald-500/15 text-emerald-400 font-semibold'
                        : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/30'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <Disc className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-emerald-400' : 'text-zinc-400 group-hover:text-zinc-400'}`} />
                      <span className="truncate">{group.name}</span>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-zinc-800/60 text-zinc-400 shrink-0">
                      {group.trackIds.length}
                    </span>
                  </button>
                  {onRemoveGroup && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveGroup(group);
                      }}
                      title={`Elimina gruppo "${group.name}"`}
                      className="opacity-0 group-hover/item:opacity-100 p-1.5 rounded-lg text-zinc-500 hover:text-red-400 transition-opacity shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Info */}
      <div className="p-3 border-t border-zinc-800/60 bg-[#09090b]">
        <div className="flex items-center gap-2 text-[11px] text-zinc-400">
          <Sparkles className="w-3 h-3 text-emerald-400" />
          <span>Catalogazione on-the-fly attiva</span>
        </div>
      </div>
    </aside>
  );
};
