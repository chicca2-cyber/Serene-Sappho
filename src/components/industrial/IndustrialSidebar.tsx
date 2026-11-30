import React from 'react';
import { 
  FolderPlus, 
  Mic2, 
  Tags, 
  ListMusic, 
  Disc, 
  Sparkles,
  Library,
  Radio,
  Trash2,
  Search
} from 'lucide-react';
import { Group } from '../../types.js';

interface IndustrialSidebarProps {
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

export const IndustrialSidebar: React.FC<IndustrialSidebarProps> = ({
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
    <aside className="w-64 bg-[#EDE8DF] border-r border-[#DFD9CE] flex flex-col h-full select-none shrink-0 relative">
      {/* Brand Header */}
      <div className="p-6 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleSkin}
            title="Clicca per passare alla skin Classic Scuro"
            aria-label="Cambia skin in Classic Scuro"
            className="w-9 h-9 rounded-xl bg-[#DF5830] btn-primary-glow flex items-center justify-center text-white shadow-md cursor-pointer active:scale-95 shrink-0"
          >
            <Radio className="w-5 h-5 text-white" />
          </button>
          <div>
            <h1 className="font-extrabold text-base tracking-tight text-[#2E2B2A] uppercase">
              Serene Sappho
            </h1>
            <p className="text-[10px] text-[#7A7368] font-mono font-bold tracking-wider">
              MUSIC PLAYER // INDUSTRIAL
            </p>
          </div>
        </div>
      </div>

      {/* Main Navigation */}
      <div className="px-3 py-2 space-y-2">
        {/* Tutti i brani - Trattamento Tattile Coerente Card-3D (Attivo: Card-Active) */}
        <button
          onClick={() => onSelectView('all')}
          className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all card-3d ${
            currentView === 'all' && !selectedCategory
              ? 'card-active text-[#DF5830]'
              : 'text-[#5A544C] hover:text-[#2E2B2A]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Library className={`w-4 h-4 ${currentView === 'all' && !selectedCategory ? 'text-[#DF5830]' : 'text-[#7A7368]'}`} />
            <span>Tutti i brani</span>
          </div>
          <span
            className={`text-[10px] font-mono px-2 py-0.5 rounded-md font-bold ${
              currentView === 'all' && !selectedCategory
                ? 'bg-[#DF5830]/15 text-[#DF5830] border border-[#DF5830]/30'
                : 'bg-[#EFEAE1] text-[#7A7368]'
            }`}
          >
            {totalTracksCount}
          </span>
        </button>

        {/* Artisti */}
        <button
          onClick={() => onSelectView('artists')}
          className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all card-3d ${
            currentView === 'artists'
              ? 'card-active text-[#DF5830]'
              : 'text-[#5A544C] hover:text-[#2E2B2A]'
          }`}
        >
          <Mic2 className={`w-4 h-4 ${currentView === 'artists' ? 'text-[#DF5830]' : 'text-[#7A7368]'}`} />
          <span>Artisti</span>
        </button>

        {/* Generi */}
        <button
          onClick={() => onSelectView('genres')}
          className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all card-3d ${
            currentView === 'genres'
              ? 'card-active text-[#DF5830]'
              : 'text-[#5A544C] hover:text-[#2E2B2A]'
          }`}
        >
          <Tags className={`w-4 h-4 ${currentView === 'genres' ? 'text-[#DF5830]' : 'text-[#7A7368]'}`} />
          <span>Generi</span>
        </button>
      </div>

      {/* Action Button: Scan Folder + Check Missing Files */}
      <div className="px-3 py-2 space-y-2">
        <button
          onClick={onOpenFolderDialog}
          disabled={isScanning}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl card-3d text-[#2E2B2A] hover:text-[#DF5830] text-xs font-bold transition-all active:scale-[0.98] disabled:opacity-50"
        >
          {isScanning ? (
            <div className="w-3.5 h-3.5 border-2 border-[#DF5830] border-t-transparent rounded-full animate-spin" />
          ) : (
            <FolderPlus className="w-4 h-4 text-[#DF5830]" />
          )}
          <span>{isScanning ? 'Scansione in corso...' : 'Aggiungi cartella'}</span>
        </button>

        {onCheckMissingTracks && (
          <button
            onClick={onCheckMissingTracks}
            disabled={isCheckingMissing || totalTracksCount === 0}
            title="Controlla se tutti i brani in libreria esistono ancora su disco"
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl card-3d text-[#5A544C] hover:text-[#DF5830] text-[11px] font-mono font-bold transition-all active:scale-[0.98] disabled:opacity-50"
          >
            {isCheckingMissing ? (
              <div className="w-3 h-3 border-2 border-[#DF5830] border-t-transparent rounded-full animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5 text-[#DF5830]" />
            )}
            <span>{isCheckingMissing ? 'Verifica in corso...' : 'Verifica file mancanti'}</span>
          </button>
        )}
      </div>

      {/* Sottile divisore con gap */}
      <div className="mx-4 my-2 h-[1px] bg-[#E8E2D6]" />

      {/* Gruppi e Playlist Dinamiche */}
      <div className="flex-1 overflow-y-auto px-3 py-1">
        <div className="px-2 py-1.5 flex items-center justify-between text-[11px] font-mono font-bold text-[#7A7368] uppercase tracking-wider">
          <span className="flex items-center gap-1.5">
            <ListMusic className="w-3.5 h-3.5" />
            Gruppi & Playlist
          </span>
          <span className="text-[10px] text-[#A89F91]">{groups.length}</span>
        </div>

        {groups.length === 0 ? (
          <div className="px-3 py-4 text-center">
            <p className="text-xs text-[#7A7368]">Nessun gruppo creato.</p>
            <p className="text-[10px] text-[#A89F91] mt-1 font-mono">
              Usa il tasto <span className="text-[#DF5830] font-bold">+</span> sui brani per organizzarli al volo.
            </p>
          </div>
        ) : (
          <div className="space-y-1 mt-1">
            {groups.map((group) => {
              const isSelected = currentView === 'group' && selectedCategory === group.name;
              return (
                <div key={group.id} className="group/item flex items-center gap-1">
                  <button
                    onClick={() => onSelectView('group', group.name)}
                    className={`flex-1 min-w-0 flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all group card-3d ${
                      isSelected
                        ? 'card-active text-[#DF5830] font-bold'
                        : 'text-[#5A544C] hover:text-[#2E2B2A]'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <Disc className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-[#DF5830]' : 'text-[#7A7368]'}`} />
                      <span className="truncate">{group.name}</span>
                    </div>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                        isSelected ? 'bg-[#DF5830]/15 text-[#DF5830] border border-[#DF5830]/30' : 'bg-[#EFEAE1] text-[#7A7368]'
                      }`}
                    >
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
                      className="opacity-0 group-hover/item:opacity-100 p-1.5 rounded-lg text-[#8C857B] hover:text-red-600 transition-opacity shrink-0"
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

      {/* Footer Info: Micro-badge informativo flat senza luci né ombre (non cliccabile) */}
      <div className="p-3 border-t border-[#DFD9CE] bg-[#E8E2D6]">
        <div className="flex items-center gap-2 px-3 py-2 badge-flat-neutral text-[11px] font-mono">
          <Sparkles className="w-3.5 h-3.5 text-[#DF5830]" />
          <span className="truncate font-semibold">Catalogazione on-the-fly attiva</span>
        </div>
      </div>
    </aside>
  );
};
