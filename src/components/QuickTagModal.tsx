import React, { useState } from 'react';
import { X, Tag, Plus, Check } from 'lucide-react';
import { Track, Group } from '../types.js';

interface QuickTagModalProps {
  track: Track;
  existingGroups: Group[];
  onClose: () => void;
  onAssignGroup: (trackId: string, groupName: string) => void;
}

export const QuickTagModal: React.FC<QuickTagModalProps> = ({
  track,
  existingGroups,
  onClose,
  onAssignGroup,
}) => {
  const [inputName, setInputName] = useState('');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleSubmit = (nameToUse: string) => {
    const trimmed = nameToUse.trim();
    if (!trimmed) return;

    onAssignGroup(track.id, trimmed);
    setSuccessMessage(`Aggiunto a "${trimmed}"`);
    setInputName('');

    setTimeout(() => {
      onClose();
    }, 600);
  };

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div 
        className="w-full max-w-md bg-[#18181c] border border-zinc-700/80 rounded-2xl shadow-2xl p-6 text-zinc-100 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
              <Tag className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm">Catalogazione Rapida</h3>
              <p className="text-xs text-zinc-400 truncate max-w-[280px]">
                {track.title} • {track.artist}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Input crea al volo */}
        <div className="mt-4">
          <label className="text-xs font-semibold text-zinc-300 block mb-1.5">
            Crea o assegna a un gruppo
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Es. Synthwave, Relax, Workout..."
              value={inputName}
              onChange={(e) => setInputName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSubmit(inputName);
              }}
              autoFocus
              className="flex-1 px-3.5 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-500 transition-colors"
            />
            <button
              onClick={() => handleSubmit(inputName)}
              disabled={!inputName.trim()}
              className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-black font-semibold text-xs rounded-xl flex items-center gap-1.5 transition-all active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>Aggiungi</span>
            </button>
          </div>
        </div>

        {/* Feedback animato */}
        {successMessage && (
          <div className="mt-3 py-1.5 px-3 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
            <Check className="w-3.5 h-3.5" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Gruppi Esistenti */}
        <div className="mt-5">
          <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider block mb-2">
            Gruppi Esistenti ({existingGroups.length})
          </span>
          {existingGroups.length === 0 ? (
            <p className="text-xs text-zinc-500">Nessun gruppo ancora creato.</p>
          ) : (
            <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto pr-1">
              {existingGroups.map((grp) => {
                const isAlreadyIncluded = grp.trackIds.includes(track.id);
                return (
                  <button
                    key={grp.id}
                    onClick={() => handleSubmit(grp.name)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all flex items-center gap-1.5 active:scale-95 ${
                      isAlreadyIncluded
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                        : 'bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:border-emerald-500/60 hover:text-white'
                    }`}
                  >
                    <span>{grp.name}</span>
                    {isAlreadyIncluded ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <span className="text-[10px] text-zinc-500">({grp.trackIds.length})</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
