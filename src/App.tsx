import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Search, FolderPlus, Sparkles, Mic2, Tags, Music2 } from 'lucide-react';
import { Track, Group, PlaybackState, TrackSortKey, SortDirection } from './types.js';
import { MediaPlayer } from './MediaPlayer.js';
import { AudioController } from './AudioController.js';
import { WebAudioDriver, IWebAudioInsert, WebAudioInsertFactory } from './WebAudioDriver.js';
import { Sidebar } from './components/Sidebar.js';
import { TrackList } from './components/TrackList.js';
import { PlayerBar } from './components/PlayerBar.js';
import { QuickTagModal } from './components/QuickTagModal.js';
import { IndustrialSidebar } from './components/industrial/IndustrialSidebar.js';
import { IndustrialTrackList } from './components/industrial/IndustrialTrackList.js';
import { IndustrialPlayerBar } from './components/industrial/IndustrialPlayerBar.js';
import { VinylDeck } from './components/industrial/VinylDeck.js';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts.js';
import { useMediaSession } from './hooks/useMediaSession.js';
import { loadPlayerSession, savePlayerSession } from './utils/sessionPersistence.js';
import { useDspTone } from './addons/dsp-tone/useDspTone.js';
import { DspToneRack, DspToneKnobStrip } from './addons/dsp-tone/DspToneRack.js';
import { useSpatial8D } from './addons/spatial-8d/useSpatial8D.js';
import { Spatial8DControl } from './addons/spatial-8d/Spatial8DControl.js';

function composeInsertChain(factories: WebAudioInsertFactory[]): WebAudioInsertFactory {
  return (ctx: AudioContext): IWebAudioInsert => {
    const instances: IWebAudioInsert[] = [];
    try {
      for (const factory of factories) {
        instances.push(factory(ctx));
      }
      for (let i = 0; i < instances.length - 1; i++) {
        instances[i].output.connect(instances[i + 1].input);
      }
    } catch (err) {
      for (const inst of instances) {
        try {
          inst.output.disconnect();
        } catch {}
        try {
          inst.dispose?.();
        } catch {}
      }
      throw err;
    }

    if (instances.length === 0) {
      const passthrough = ctx.createGain();
      return {
        input: passthrough,
        output: passthrough,
        dispose: () => {
          try {
            passthrough.disconnect();
          } catch {}
        },
      };
    }

    return {
      input: instances[0].input,
      output: instances[instances.length - 1].output,
      dispose: () => {
        for (const inst of instances) {
          try {
            inst.output.disconnect();
          } catch {}
          try {
            inst.dispose?.();
          } catch {}
        }
      },
    };
  };
}

export const App: React.FC = () => {
  // Skin switchable: 'industrial' (nuovo stile paper/tape-deck) oppure 'classic' (dark hi-fi)
  const [skin, setSkin] = useState<'industrial' | 'classic'>(() => {
    try {
      return (localStorage.getItem('aura_player_skin') as 'industrial' | 'classic') || 'industrial';
    } catch {
      return 'industrial';
    }
  });

  const toggleSkin = () => {
    const nextSkin = skin === 'industrial' ? 'classic' : 'industrial';
    setSkin(nextSkin);
    try {
      localStorage.setItem('aura_player_skin', nextSkin);
    } catch (e) {
      console.warn('Impossibile salvare preferenza skin:', e);
    }
  };

  // Istanza Singleton del Media Player collegata al driver WebAudio nativo
  const { player, driver } = useMemo(() => {
    const driver = new WebAudioDriver();
    const controller = new AudioController(driver);
    return { player: new MediaPlayer(controller), driver };
  }, []);

  // Stato e ciclo di vita DSP mantenuti fuori dal ramo condizionale della skin
  const dspTone = useDspTone(null);
  const spatial8D = useSpatial8D(null);

  useEffect(() => {
    const composed = composeInsertChain([dspTone.insertFactory, spatial8D.insertFactory]);
    driver.setInsertEffect(composed);
    return () => {
      driver.setInsertEffect(null);
    };
  }, [driver, dspTone.insertFactory, spatial8D.insertFactory]);

  const [playbackState, setPlaybackState] = useState<PlaybackState>(player.getState());
  const [allTracks, setAllTracks] = useState<Track[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [currentView, setCurrentView] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortKey, setSortKey] = useState<TrackSortKey>('default');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [isCheckingMissing, setIsCheckingMissing] = useState<boolean>(false);
  const [taggingTrack, setTaggingTrack] = useState<Track | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const playbackNoticeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastNonZeroVolumeRef = useRef<number>(80);
  const isSessionRestoredRef = useRef<boolean>(false);
  const viewStateRef = useRef<{
    currentView: string;
    selectedCategory: string | null;
    sortKey: TrackSortKey;
    sortDir: SortDirection;
  }>({
    currentView,
    selectedCategory,
    sortKey,
    sortDir,
  });
  viewStateRef.current = { currentView, selectedCategory, sortKey, sortDir };

  const showPlaybackNotice = (msg: string) => {
    setPlaybackNotice(msg);
    if (playbackNoticeTimerRef.current) {
      clearTimeout(playbackNoticeTimerRef.current);
    }
    playbackNoticeTimerRef.current = setTimeout(() => {
      setPlaybackNotice(null);
      playbackNoticeTimerRef.current = null;
    }, 5000);
  };

  useEffect(() => {
    if (playbackState.lastError) {
      showPlaybackNotice(playbackState.lastError);
    }
  }, [playbackState.lastError]);

  const isLibraryReadyRef = useRef<boolean>(false);
  const isDirtyRef = useRef<boolean>(false);
  const isSavingRef = useRef<boolean>(false);
  const mutationVersionRef = useRef<number>(0);
  const savedVersionRef = useRef<number>(0);
  const activeSavePromiseRef = useRef<Promise<{ success: boolean; saved: boolean; error?: string }> | null>(null);

  // Esegue la persistenza reale verificando la versione di mutazione e serializzando le richieste
  const performSave = async (): Promise<{ success: boolean; saved: boolean; error?: string }> => {
    const api = window.electronAPI;
    if (!api || !isLibraryReadyRef.current) {
      return {
        success: false,
        saved: false,
        error: !api ? 'Electron API non disponibile' : 'Libreria non pronta o in stato di errore',
      };
    }

    // Se un salvataggio è già attivo, attendi il suo completamento anziché lanciarne uno concorrente
    while (activeSavePromiseRef.current) {
      const activeResult = await activeSavePromiseRef.current;
      if (!activeResult.success) {
        return activeResult;
      }
      // Se il salvataggio appena concluso ha già salvato la versione attuale o successiva, non serve salvare di nuovo
      if (savedVersionRef.current >= mutationVersionRef.current) {
        isDirtyRef.current = false;
        return activeResult;
      }
      // Se nel frattempo è intervenuta una nuova mutazione, prosegui per salvare la nuova versione
    }

    // Se non ci sono modifiche da salvare rispetto all'ultima versione persistita, termina subito senza scritture
    if (savedVersionRef.current >= mutationVersionRef.current) {
      isDirtyRef.current = false;
      return { success: true, saved: false };
    }

    const versionToSave = mutationVersionRef.current;
    isSavingRef.current = true;

    const savePromise = (async () => {
      try {
        const payload = player.library.toData();
        const res = await api.saveLibrary(payload);
        if (res.success) {
          // Aggiorna la versione salvata solo fino alla versione catturata nello snapshot
          if (versionToSave > savedVersionRef.current) {
            savedVersionRef.current = versionToSave;
          }
          // Lo stato dirty rimane true se nel frattempo sono intervenute mutazioni più recenti
          isDirtyRef.current = mutationVersionRef.current > savedVersionRef.current;
          return { success: true, saved: true };
        } else {
          console.error('[App] Salvataggio rifiutato dal Main process:', res.error);
          return { success: false, saved: false, error: res.error };
        }
      } catch (err: any) {
        console.error('[App] Errore salvataggio libreria:', err);
        return { success: false, saved: false, error: err?.message || String(err) };
      } finally {
        isSavingRef.current = false;
        activeSavePromiseRef.current = null;
      }
    })();

    activeSavePromiseRef.current = savePromise;
    return await savePromise;
  };

  // Flush forzato di ogni salvataggio pendente (richiesto da Main prima della chiusura)
  const flushPendingSave = async (): Promise<{ success: boolean; saved: boolean; error?: string }> => {
    if (saveDebounceTimer.current) {
      clearTimeout(saveDebounceTimer.current);
      saveDebounceTimer.current = null;
    }

    let didSave = false;

    // Se a riposo e non ci sono salvataggi attivi né modifiche pendenti, esci subito
    if (!activeSavePromiseRef.current && savedVersionRef.current >= mutationVersionRef.current) {
      isDirtyRef.current = false;
      return { success: true, saved: false };
    }

    // Ciclo di sicurezza con limite massimo iterazioni per prevenire eventuali loop infiniti
    const MAX_FLUSH_RETRIES = 5;
    let retries = 0;

    while (mutationVersionRef.current > savedVersionRef.current || activeSavePromiseRef.current) {
      if (++retries > MAX_FLUSH_RETRIES) {
        return {
          success: false,
          saved: didSave,
          error: 'Superato il numero massimo di tentativi di flush alla chiusura.',
        };
      }

      const res = await performSave();
      if (!res.success) {
        return res;
      }
      if (res.saved) {
        didSave = true;
      }
    }

    isDirtyRef.current = mutationVersionRef.current > savedVersionRef.current;
    return { success: true, saved: didSave };
  };

  // Salvataggio con debouncing per evitare scritture multiple ravvicinate
  const saveDebounceTimer = useRef<any>(null);
  const saveCurrentLibrary = () => {
    mutationVersionRef.current += 1;
    isDirtyRef.current = true;
    const api = window.electronAPI;
    if (!api || !isLibraryReadyRef.current) {
      if (!isLibraryReadyRef.current) {
        console.warn('[App] Salvataggio evitato: la libreria non è stata caricata correttamente o si trova in stato di errore.');
      }
      return;
    }
    if (saveDebounceTimer.current) {
      clearTimeout(saveDebounceTimer.current);
    }
    saveDebounceTimer.current = setTimeout(async () => {
      saveDebounceTimer.current = null;
      await performSave();
    }, 250);
  };

  // Registrazione del listener di flush per chiusura coordinata dell'applicazione
  useEffect(() => {
    if (!window.electronAPI?.onFlushRequest) return;

    const cleanup = window.electronAPI.onFlushRequest(async () => {
      return await flushPendingSave();
    });

    return () => {
      cleanup();
    };
  }, []);

  // Sincronizzazione con gli eventi reattivi del MediaPlayer
  useEffect(() => {
    let isCancelled = false;
    const handleStateChange = (state: PlaybackState) => {
      setPlaybackState(state);
    };

    player.on('stateChange', handleStateChange);

    // Caricamento iniziale della libreria da disco
    const initLibrary = async () => {
      if (window.electronAPI) {
        try {
          const res = await window.electronAPI.loadLibrary();
          if (!isCancelled) {
            if (res.success) {
              isLibraryReadyRef.current = true;
              setLibraryError(null);
              player.library.loadFromData({
                tracks: res.tracks,
                groups: res.groups,
                playlists: res.playlists,
              });
              mutationVersionRef.current = 0;
              savedVersionRef.current = 0;
              isDirtyRef.current = false;
              const loadedTracks = player.library.getAllTracks();
              const loadedGroups = player.library.getAllGroups();
              setAllTracks(loadedTracks);
              setGroups(loadedGroups);

              // Ripristina stato sessione prima del caricamento della coda
              const savedSession = loadPlayerSession();
              if (savedSession.volume !== undefined) {
                player.setVolume(savedSession.volume);
                if (savedSession.volume > 0) {
                  lastNonZeroVolumeRef.current = savedSession.volume;
                }
              }
              if (savedSession.isShuffle !== undefined) {
                player.setShuffle(savedSession.isShuffle);
              }
              if (savedSession.repeatMode !== undefined) {
                player.setRepeatMode(savedSession.repeatMode);
              }
              if (savedSession.currentView !== undefined) {
                if (savedSession.currentView === 'group') {
                  const groupExists =
                    typeof savedSession.selectedCategory === 'string' &&
                    loadedGroups.some((g) => g.name.toLowerCase() === savedSession.selectedCategory!.toLowerCase());
                  if (groupExists) {
                    setCurrentView('group');
                    setSelectedCategory(savedSession.selectedCategory ?? null);
                  }
                } else {
                  setCurrentView(savedSession.currentView);
                  setSelectedCategory(
                    savedSession.currentView === 'all' ? null : (savedSession.selectedCategory ?? null)
                  );
                }
              }
              if (savedSession.sortKey !== undefined) {
                setSortKey(savedSession.sortKey);
              }
              if (savedSession.sortDir !== undefined) {
                setSortDir(savedSession.sortDir);
              }

              isSessionRestoredRef.current = true;

              if (loadedTracks.length > 0) {
                const savedIndex = savedSession.lastTrackId
                  ? loadedTracks.findIndex((t) => t.id === savedSession.lastTrackId)
                  : -1;
                const startIndex = savedIndex !== -1 ? savedIndex : 0;

                player.loadQueue(loadedTracks, startIndex, false).catch((err) => {
                  if (err?.name === 'AbortError') return;
                  console.warn('[App] Errore caricamento coda iniziale:', err);
                });
              }
            } else {
              isLibraryReadyRef.current = false;
              const errMsg = res.error || 'Impossibile caricare la libreria esistente da disco.';
              setLibraryError(errMsg);
              console.error('[App] Errore caricamento libreria:', errMsg);
            }
          }
        } catch (err: any) {
          if (!isCancelled) {
            isLibraryReadyRef.current = false;
            setLibraryError(err?.message || 'Errore imprevisto inizializzazione libreria.');
            console.warn('Inizializzazione libreria:', err);
          }
        }
      } else if (!isCancelled) {
        const savedSession = loadPlayerSession();
        if (savedSession.volume !== undefined) {
          player.setVolume(savedSession.volume);
          if (savedSession.volume > 0) {
            lastNonZeroVolumeRef.current = savedSession.volume;
          }
        }
        if (savedSession.isShuffle !== undefined) {
          player.setShuffle(savedSession.isShuffle);
        }
        if (savedSession.repeatMode !== undefined) {
          player.setRepeatMode(savedSession.repeatMode);
        }
        if (savedSession.currentView !== undefined && savedSession.currentView !== 'group') {
          setCurrentView(savedSession.currentView);
          setSelectedCategory(
            savedSession.currentView === 'all' ? null : (savedSession.selectedCategory ?? null)
          );
        }
        if (savedSession.sortKey !== undefined) {
          setSortKey(savedSession.sortKey);
        }
        if (savedSession.sortDir !== undefined) {
          setSortDir(savedSession.sortDir);
        }
        isSessionRestoredRef.current = true;
      }
    };

    initLibrary();

    return () => {
      isCancelled = true;
      player.off('stateChange', handleStateChange);
    };
  }, [player]);

  // Salva lo stato sessione al cambio di traccia, volume, shuffle, repeat, vista o ordinamento (mai su currentTime)
  useEffect(() => {
    if (!isSessionRestoredRef.current) return;
    savePlayerSession({
      lastTrackId: playbackState.currentTrack?.id ?? null,
      volume: playbackState.volume,
      isShuffle: playbackState.isShuffle,
      repeatMode: playbackState.repeatMode,
      currentView,
      selectedCategory,
      sortKey,
      sortDir,
    });
  }, [
    playbackState.currentTrack?.id,
    playbackState.volume,
    playbackState.isShuffle,
    playbackState.repeatMode,
    currentView,
    selectedCategory,
    sortKey,
    sortDir,
  ]);

  // Salvataggio difensivo della sessione su chiusura/navigazione finestra
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleFlushSession = () => {
      if (!isSessionRestoredRef.current) return;
      const st = player.getState();
      savePlayerSession({
        lastTrackId: st.currentTrack?.id ?? null,
        volume: st.volume,
        isShuffle: st.isShuffle,
        repeatMode: st.repeatMode,
        currentView: viewStateRef.current.currentView,
        selectedCategory: viewStateRef.current.selectedCategory,
        sortKey: viewStateRef.current.sortKey,
        sortDir: viewStateRef.current.sortDir,
      });
    };
    window.addEventListener('beforeunload', handleFlushSession);
    window.addEventListener('pagehide', handleFlushSession);
    return () => {
      window.removeEventListener('beforeunload', handleFlushSession);
      window.removeEventListener('pagehide', handleFlushSession);
    };
  }, [player]);

  // Gestione Scansione Cartella Locale
  const handleOpenFolderDialog = async () => {
    if (!window.electronAPI) {
      alert("L'API Desktop Electron non è attiva (stai eseguendo in un browser standard?).");
      return;
    }

    if (!isLibraryReadyRef.current && libraryError) {
      alert(`Scansione bloccata per sicurezza: la libreria su disco non è stata caricata correttamente (${libraryError}). Il salvataggio è disabilitato per preservare i file originali.`);
      return;
    }

    try {
      const selectedFolder = await window.electronAPI.openDirectory();
      if (!selectedFolder) return;

      setIsScanning(true);
      const scannedTracks: Track[] = await window.electronAPI.scanDirectory(selectedFolder);

      if (scannedTracks.length > 0) {
        player.library.addTracks(scannedTracks);
        const updatedTracks = player.library.getAllTracks();
        setAllTracks(updatedTracks);

        // Auto-creazione di gruppi per genere
        for (const t of scannedTracks) {
          if (t.genre) {
            player.library.assignOrCreateGroup(t.id, t.genre);
          }
        }
        setGroups(player.library.getAllGroups());

        // Salva lo stato completo aggiornato su disco tramite il Main Process
        saveCurrentLibrary();

        // Se non c'è nulla in riproduzione, carica la nuova coda
        if (!player.getState().currentTrack) {
          player.loadQueue(updatedTracks, 0, false).catch((err) => {
            if (err?.name === 'AbortError') return;
            console.warn('[App] Errore caricamento coda post-scansione:', err);
          });
        }
      } else {
        alert('Nessun file audio (.mp3, .flac, .wav, .m4a) trovato nella cartella selezionata.');
      }
    } catch (err: any) {
      alert(`Errore durante la scansione: ${err.message}`);
    } finally {
      setIsScanning(false);
    }
  };

  // Navigazione e filtri
  const handleSelectView = (view: string, category: string | null = null) => {
    setCurrentView(view);
    setSelectedCategory(category);
  };

  // Assegnazione gruppo on-the-fly
  const handleAssignGroup = async (trackId: string, groupName: string) => {
    if (!isLibraryReadyRef.current) {
      console.warn('[App] Assegnazione gruppo ignorata: libreria non pronta o in stato di errore.');
      return;
    }
    player.assignOrCreateGroup(trackId, groupName);
    setGroups([...player.library.getAllGroups()]);
    saveCurrentLibrary();
  };

  // Rimozione traccia (dal solo gruppo se in vista 'group', altrimenti dalla libreria senza toccare file su disco)
  const handleRemoveTrack = async (track: Track) => {
    if (!isLibraryReadyRef.current && window.electronAPI) {
      showPlaybackNotice('Rimozione bloccata: la libreria non è pronta o è in stato di errore.');
      return;
    }

    if (currentView === 'group' && selectedCategory) {
      const removedFromGroup = player.library.removeTrackFromGroup(track.id, selectedCategory);
      if (removedFromGroup) {
        setGroups([...player.library.getAllGroups()]);
        saveCurrentLibrary();
      }
      return;
    }

    const confirmed = window.confirm(
      `Rimuovere "${track.title}" dalla libreria di Aura Music Player?\n\nIl file audio sul disco NON verrà eliminato.`
    );
    if (!confirmed) return;

    const removed = player.library.removeTrack(track.id);
    if (!removed) return;

    setAllTracks(player.library.getAllTracks());
    setGroups([...player.library.getAllGroups()]);
    saveCurrentLibrary();
    await player.removeTracksFromQueue([track.id]);
  };

  // Rimozione gruppo dalla libreria (le tracce restano intatte in "Tutti i brani")
  const handleRemoveGroup = (group: Group) => {
    if (!isLibraryReadyRef.current && window.electronAPI) {
      showPlaybackNotice('Rimozione gruppo bloccata: la libreria non è pronta o è in stato di errore.');
      return;
    }

    const confirmed = window.confirm(
      `Eliminare il gruppo "${group.name}"?\n\nI brani contenuti resteranno disponibili in "Tutti i brani".`
    );
    if (!confirmed) return;

    const removed = player.library.removeGroup(group.id);
    if (!removed) return;

    setGroups([...player.library.getAllGroups()]);
    if (currentView === 'group' && selectedCategory?.toLowerCase() === group.name.toLowerCase()) {
      setCurrentView('all');
      setSelectedCategory(null);
    }
    saveCurrentLibrary();
  };

  // Verifica file mancanti sul disco tramite IPC sicuro del Main Process
  const handleCheckMissingTracks = async () => {
    if (!window.electronAPI) {
      showPlaybackNotice('Verifica file mancanti disponibile solo nella app Desktop Electron.');
      return;
    }
    if (!isLibraryReadyRef.current) {
      showPlaybackNotice('Libreria non pronta o in stato di errore: verifica annullata.');
      return;
    }

    setIsCheckingMissing(true);
    try {
      await flushPendingSave();
      const res = await window.electronAPI.checkMissingTracks();
      if (!res.success) {
        showPlaybackNotice(res.error || 'Impossibile verificare i file mancanti.');
        return;
      }

      if (res.missingTrackIds.length === 0) {
        showPlaybackNotice(`Verifica completata: tutti i ${res.checkedCount} brani risultano presenti sul disco.`);
        return;
      }

      const missingCount = res.missingTrackIds.length;
      const confirmed = window.confirm(
        `Trovati ${missingCount} brani non più presenti o non validi sul disco (su ${res.checkedCount} verificati).\n\nVuoi rimuoverli dalla libreria? (Nessun file verrà toccato sul disco.)`
      );
      if (!confirmed) return;

      const removedCount = player.library.removeTracks(res.missingTrackIds);
      if (removedCount > 0) {
        setAllTracks(player.library.getAllTracks());
        setGroups([...player.library.getAllGroups()]);
        saveCurrentLibrary();
        await player.removeTracksFromQueue(res.missingTrackIds);
      }
      showPlaybackNotice(`Pulizia completata: rimossi ${removedCount} brani mancanti dalla libreria.`);
    } catch (err: any) {
      showPlaybackNotice(`Errore durante la verifica dei file mancanti: ${err?.message || 'errore'}`);
    } finally {
      setIsCheckingMissing(false);
    }
  };

  // Riproduzione traccia con contesto
  const handlePlayTrack = (track: Track) => {
    player.playTrack(track, filteredTracks).catch((err) => {
      if (err?.name === 'AbortError') return;
      console.warn('[App] Errore durante playTrack:', err);
      if (!playbackState.lastError) {
        showPlaybackNotice(`Impossibile riprodurre "${track.title}": ${err?.message || 'file non supportato o non trovato'}`);
      }
    });
  };

  const handleTogglePlay = () => {
    player.togglePlay().catch((err) => {
      if (err?.name === 'AbortError') return;
      console.warn('[App] Errore durante togglePlay:', err);
      if (!playbackState.lastError) {
        showPlaybackNotice(`Errore riproduzione: ${err?.message || 'impossibile avviare il brano'}`);
      }
    });
  };

  const handleNext = () => {
    player.next().catch((err) => {
      if (err?.name === 'AbortError') return;
      console.warn('[App] Errore durante next:', err);
      if (!playbackState.lastError) {
        showPlaybackNotice(`Impossibile passare al brano successivo: ${err?.message || 'errore'}`);
      }
    });
  };

  const handlePrevious = () => {
    player.previous().catch((err) => {
      if (err?.name === 'AbortError') return;
      console.warn('[App] Errore durante previous:', err);
      if (!playbackState.lastError) {
        showPlaybackNotice(`Impossibile tornare al brano precedente: ${err?.message || 'errore'}`);
      }
    });
  };

  const handleSeekBy = (deltaSeconds: number) => {
    const st = player.getState();
    const maxDur =
      Number.isFinite(st.duration) && st.duration > 0
        ? st.duration
        : st.currentTrack?.duration && Number.isFinite(st.currentTrack.duration) && st.currentTrack.duration > 0
          ? st.currentTrack.duration
          : 0;
    if (maxDur <= 0) return;
    const baseTime = Number.isFinite(st.currentTime) ? st.currentTime : 0;
    const target = Math.max(0, Math.min(maxDur, baseTime + deltaSeconds));
    player.seek(target);
  };

  const handleVolumeBy = (deltaPercent: number) => {
    const currentVol = player.getState().volume;
    const nextVol = Math.max(0, Math.min(100, currentVol + deltaPercent));
    if (nextVol > 0) {
      lastNonZeroVolumeRef.current = nextVol;
    }
    player.setVolume(nextVol);
  };

  const handleToggleMute = () => {
    const currentVol = player.getState().volume;
    if (currentVol > 0) {
      lastNonZeroVolumeRef.current = currentVol;
      player.setVolume(0);
    } else {
      player.setVolume(lastNonZeroVolumeRef.current || 80);
    }
  };

  const handleFocusSearch = () => {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  };

  const handleMediaPlay = () => {
    if (!player.getState().isPlaying) {
      handleTogglePlay();
    }
  };

  const handleMediaPause = () => {
    if (player.getState().isPlaying) {
      handleTogglePlay();
    }
  };

  useKeyboardShortcuts({
    isDisabled: Boolean(taggingTrack),
    onTogglePlay: handleTogglePlay,
    onNext: handleNext,
    onPrevious: handlePrevious,
    onSeekBy: handleSeekBy,
    onVolumeBy: handleVolumeBy,
    onToggleMute: handleToggleMute,
    onToggleShuffle: () => player.toggleShuffle(),
    onCycleRepeat: () => player.cycleRepeatMode(),
    onFocusSearch: handleFocusSearch,
  });

  useMediaSession({
    currentTrack: playbackState.currentTrack,
    isPlaying: playbackState.isPlaying,
    currentTime: playbackState.currentTime,
    duration: playbackState.duration,
    onPlay: handleMediaPlay,
    onPause: handleMediaPause,
    onPrevious: handlePrevious,
    onNext: handleNext,
    onSeekTo: (seconds) => player.seek(seconds),
    onSeekBy: handleSeekBy,
  });

  const handleChangeSort = (nextKey: TrackSortKey) => {
    if (nextKey === 'default') {
      setSortKey('default');
      setSortDir('asc');
      return;
    }
    if (nextKey === sortKey) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(nextKey);
      setSortDir('asc');
    }
  };

  const handleToggleSortDir = () => {
    if (sortKey === 'default') return;
    setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
  };

  // Calcolo delle tracce filtrate e ordinate senza mutare allTracks né disturbare la riproduzione
  const filteredTracks = useMemo(() => {
    let result = allTracks;

    if (currentView === 'group' && selectedCategory) {
      result = player.library.getTracksByGroup(selectedCategory);
    } else if (currentView === 'artists' && selectedCategory) {
      result = allTracks.filter((t) => t.artist.toLowerCase() === selectedCategory.toLowerCase());
    } else if (currentView === 'genres' && selectedCategory) {
      result = allTracks.filter((t) => (t.genre || '').toLowerCase() === selectedCategory.toLowerCase());
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q) ||
          (t.genre && t.genre.toLowerCase().includes(q))
      );
    }

    if (sortKey === 'default') {
      return result;
    }

    const factor = sortDir === 'asc' ? 1 : -1;
    const compareText = (a: string, b: string) =>
      a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

    return [...result].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'title') {
        cmp = compareText(a.title || '', b.title || '');
        if (cmp === 0) cmp = compareText(a.artist || '', b.artist || '');
      } else if (sortKey === 'artist') {
        cmp = compareText(a.artist || '', b.artist || '');
        if (cmp === 0) cmp = compareText(a.title || '', b.title || '');
      } else if (sortKey === 'duration') {
        const durA = Number.isFinite(a.duration) ? a.duration : 0;
        const durB = Number.isFinite(b.duration) ? b.duration : 0;
        cmp = durA - durB;
        if (cmp === 0) cmp = compareText(a.title || '', b.title || '');
      }
      if (cmp === 0) {
        cmp = compareText(a.id, b.id);
      }
      return cmp * factor;
    });
  }, [allTracks, currentView, selectedCategory, searchQuery, sortKey, sortDir, player, groups]);

  // Lista aggregata per Artisti o Generi
  const aggregatedCategories = useMemo(() => {
    if (currentView === 'artists') {
      const map = new Map<string, number>();
      for (const t of allTracks) {
        map.set(t.artist, (map.get(t.artist) || 0) + 1);
      }
      return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
    }
    if (currentView === 'genres') {
      const map = new Map<string, number>();
      for (const t of allTracks) {
        const g = t.genre || 'Sconosciuto';
        map.set(g, (map.get(g) || 0) + 1);
      }
      return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
    }
    return [];
  }, [allTracks, currentView]);

  const viewTitle = useMemo(() => {
    if (currentView === 'all') return 'Tutti i brani';
    if (currentView === 'group') return `Gruppo: ${selectedCategory}`;
    if (currentView === 'artists') return selectedCategory ? `Artista: ${selectedCategory}` : 'Tutti gli Artisti';
    if (currentView === 'genres') return selectedCategory ? `Genere: ${selectedCategory}` : 'Tutti i Generi';
    return 'Libreria Musicale';
  }, [currentView, selectedCategory]);

  return (
    <div
      className={`flex flex-col h-screen w-screen overflow-hidden select-none ${
        skin === 'industrial' ? 'bg-[#F6F4EF] text-[#2E2B2A]' : 'bg-[#0f0f11] text-zinc-100'
      }`}
    >
      {/* Banner di avviso critico se il caricamento della libreria da disco è fallito */}
      {libraryError && (
        <div className="bg-red-950/95 border-b border-red-500/60 px-4 py-2 text-xs text-red-100 flex items-center justify-between shrink-0 z-50 shadow-md">
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold uppercase tracking-wider text-red-400">⚠ ATTENZIONE:</span>
            <span>{libraryError}</span>
          </div>
        </div>
      )}

      {/* Banner non bloccante per errori di riproduzione audio */}
      {playbackNotice && (
        <div className="bg-amber-950/95 border-b border-amber-500/60 px-4 py-2 text-xs text-amber-100 flex items-center justify-between shrink-0 z-50 shadow-md transition-all">
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold uppercase tracking-wider text-amber-400">⚠ RIPRODUZIONE:</span>
            <span>{playbackNotice}</span>
          </div>
          <button
            onClick={() => setPlaybackNotice(null)}
            className="text-amber-300 hover:text-white px-2 py-0.5 rounded text-xs font-mono"
          >
            ✕
          </button>
        </div>
      )}

      {skin === 'industrial' ? (
        /* ================= VISTA INDUSTRIAL E-INK / TAPE DECK ================= */
        <>
          <div className="flex flex-1 overflow-hidden p-3 gap-3">
            {/* Sidebar Industrial */}
            <IndustrialSidebar
              currentView={currentView}
              selectedCategory={selectedCategory}
              onSelectView={handleSelectView}
              groups={groups}
              totalTracksCount={allTracks.length}
              onOpenFolderDialog={handleOpenFolderDialog}
              isScanning={isScanning}
              onRemoveGroup={handleRemoveGroup}
              onCheckMissingTracks={handleCheckMissingTracks}
              isCheckingMissing={isCheckingMissing}
              onToggleSkin={toggleSkin}
            />

            {/* Main Content Area */}
            <main className="flex-1 flex flex-col h-full overflow-hidden">
              {/* Header Superiore */}
              <header className="h-12 mb-3 px-1 flex items-center justify-between shrink-0">
                {/* Search Input in stile Industrial */}
                <div className="relative w-80">
                  <Search className="w-4 h-4 text-[#8C857B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder="Cerca brano, artista, album..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 bg-[#FAF8F5] border border-[#D5CEC0] rounded-lg text-xs font-mono text-[#2E2B2A] placeholder-[#8C857B] focus:outline-none focus:border-[#DF5830] transition-colors shadow-sm"
                  />
                </div>

                {/* Pulsanti Azione */}
                <div className="flex items-center gap-2.5">
                  <DspToneRack controller={dspTone} skin="industrial" />

                  {/* Pulsante Indicizza Cartella */}
                  <button
                    onClick={handleOpenFolderDialog}
                    disabled={isScanning}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#DF5830] hover:bg-[#FF7033] text-white text-xs font-bold transition-all btn-primary-glow active:scale-95 disabled:opacity-50 shadow-md"
                  >
                    <FolderPlus className="w-4 h-4" />
                    <span>Indicizza Cartella</span>
                  </button>
                </div>
              </header>

              {/* Rendering dinamico: Griglia Artisti/Generi oppure Split View Vinile + Tracklist */}
              {((currentView === 'artists' || currentView === 'genres') && !selectedCategory) ? (
                <div className="flex-1 overflow-y-auto pr-1">
                  <h2 className="text-xl font-black mb-4 text-[#2E2B2A] uppercase tracking-tight">{viewTitle}</h2>
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                    {aggregatedCategories.map((item) => (
                      <div
                        key={item.name}
                        onClick={() => setSelectedCategory(item.name)}
                        className="p-4 rounded-xl card-3d cursor-pointer transition-all group"
                      >
                        <div className="w-10 h-10 rounded-lg bg-[#DF5830]/10 text-[#DF5830] flex items-center justify-center mb-3 group-hover:bg-[#DF5830] group-hover:text-white transition-all shadow-sm">
                          {currentView === 'artists' ? <Mic2 className="w-5 h-5" /> : <Tags className="w-5 h-5" />}
                        </div>
                        <h3 className="font-bold text-xs text-[#2E2B2A] group-hover:text-[#DF5830] truncate">
                          {item.name}
                        </h3>
                        <p className="text-[10px] text-[#8C857B] font-mono mt-0.5">{item.count} brani</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex overflow-hidden gap-3 min-[1400px]:gap-5">
                  {/* Deck Vinile Circolare Rotante (Copertina reale, Zero ricalcolo canvas) */}
                  <VinylDeck
                    currentTrack={playbackState.currentTrack}
                    isPlaying={playbackState.isPlaying}
                  />

                  {/* Tracklist con Card 3D in Rilievo, gap dimezzato a 4px */}
                  <IndustrialTrackList
                    tracks={filteredTracks}
                    currentTrack={playbackState.currentTrack}
                    isPlaying={playbackState.isPlaying}
                    onPlayTrack={handlePlayTrack}
                    onOpenQuickTag={(track) => setTaggingTrack(track)}
                    onRemoveTrack={handleRemoveTrack}
                    removeTrackLabel={
                      currentView === 'group' && selectedCategory
                        ? `Rimuovi dal gruppo "${selectedCategory}"`
                        : 'Rimuovi brano dalla libreria'
                    }
                    title={viewTitle}
                    sortKey={sortKey}
                    sortDir={sortDir}
                    onChangeSort={handleChangeSort}
                    onToggleSortDir={handleToggleSortDir}
                    subtitle={
                      selectedCategory ? (
                        <button
                          onClick={() => setSelectedCategory(null)}
                          className="text-[#DF5830] hover:underline text-xs flex items-center gap-1 font-mono font-bold"
                        >
                          ← Torna a tutti i {currentView === 'artists' ? 'artisti' : 'generi'}
                        </button>
                      ) : undefined
                    }
                  />
                </div>
              )}
            </main>
          </div>

          {/* Barra Player Industriale con Waveform densa a barre di 5px e Manopola Rotary 3D */}
          <IndustrialPlayerBar
            state={playbackState}
            onTogglePlay={handleTogglePlay}
            onNext={handleNext}
            onPrevious={handlePrevious}
            onToggleShuffle={() => player.toggleShuffle()}
            onCycleRepeat={() => player.cycleRepeatMode()}
            onSeek={(seconds) => player.seek(seconds)}
            onVolumeChange={(vol) => player.setVolume(vol)}
            onOpenQuickTag={(track) => setTaggingTrack(track)}
            dspControls={
              <DspToneKnobStrip
                controller={dspTone}
                skin="industrial"
                extraControlSlot={<Spatial8DControl controller={spatial8D} skin="industrial" />}
              />
            }
          />
        </>
      ) : (
        /* ================= VISTA CLASSIC SCURO (Precedente) ================= */
        <>
          <div className="flex flex-1 overflow-hidden">
            {/* Sidebar Classic */}
            <Sidebar
              currentView={currentView}
              selectedCategory={selectedCategory}
              onSelectView={handleSelectView}
              groups={groups}
              totalTracksCount={allTracks.length}
              onOpenFolderDialog={handleOpenFolderDialog}
              isScanning={isScanning}
              onRemoveGroup={handleRemoveGroup}
              onCheckMissingTracks={handleCheckMissingTracks}
              isCheckingMissing={isCheckingMissing}
              onToggleSkin={toggleSkin}
            />

            {/* Main Content Area */}
            <main className="flex-1 flex flex-col h-full overflow-hidden bg-[#121215]">
              <header className="h-16 px-8 border-b border-zinc-800/80 flex items-center justify-between shrink-0 bg-[#0d0d10]">
                <div className="relative w-80">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder="Cerca brano, artista, album..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 bg-zinc-900 border border-zinc-700/60 rounded-full text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-emerald-500 transition-colors"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <DspToneRack controller={dspTone} skin="classic" />

                  <button
                    onClick={handleOpenFolderDialog}
                    disabled={isScanning}
                    className="flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold transition-all shadow-md active:scale-95 disabled:opacity-50"
                  >
                    <FolderPlus className="w-4 h-4" />
                    <span>Indicizza Cartella</span>
                  </button>
                </div>
              </header>

              {((currentView === 'artists' || currentView === 'genres') && !selectedCategory) ? (
                <div className="flex-1 overflow-y-auto p-8">
                  <h2 className="text-2xl font-bold mb-6 text-white">{viewTitle}</h2>
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                    {aggregatedCategories.map((item) => (
                      <div
                        key={item.name}
                        onClick={() => setSelectedCategory(item.name)}
                        className="p-5 rounded-2xl bg-zinc-900/80 hover:bg-zinc-800 border border-zinc-800/80 hover:border-emerald-500/40 cursor-pointer transition-all group"
                      >
                        <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 text-emerald-400 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                          {currentView === 'artists' ? <Mic2 className="w-6 h-6" /> : <Tags className="w-6 h-6" />}
                        </div>
                        <h3 className="font-bold text-sm text-zinc-100 group-hover:text-emerald-400 truncate">
                          {item.name}
                        </h3>
                        <p className="text-xs text-zinc-500 mt-1">{item.count} brani</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <TrackList
                  tracks={filteredTracks}
                  currentTrack={playbackState.currentTrack}
                  isPlaying={playbackState.isPlaying}
                  onPlayTrack={handlePlayTrack}
                  onOpenQuickTag={(track) => setTaggingTrack(track)}
                  onRemoveTrack={handleRemoveTrack}
                  removeTrackLabel={
                    currentView === 'group' && selectedCategory
                      ? `Rimuovi dal gruppo "${selectedCategory}"`
                      : 'Rimuovi brano dalla libreria'
                  }
                  title={viewTitle}
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onChangeSort={handleChangeSort}
                  onToggleSortDir={handleToggleSortDir}
                  subtitle={
                    selectedCategory ? (
                      <button
                        onClick={() => setSelectedCategory(null)}
                        className="text-emerald-400 hover:underline text-xs flex items-center gap-1 mt-1"
                      >
                        ← Torna a tutti i {currentView === 'artists' ? 'artisti' : 'generi'}
                      </button>
                    ) : undefined
                  }
                />
              )}
            </main>
          </div>

          <PlayerBar
            state={playbackState}
            onTogglePlay={handleTogglePlay}
            onNext={handleNext}
            onPrevious={handlePrevious}
            onToggleShuffle={() => player.toggleShuffle()}
            onCycleRepeat={() => player.cycleRepeatMode()}
            onSeek={(seconds) => player.seek(seconds)}
            onVolumeChange={(vol) => player.setVolume(vol)}
            onOpenQuickTag={(track) => setTaggingTrack(track)}
            dspControls={
              <DspToneKnobStrip
                controller={dspTone}
                skin="classic"
                extraControlSlot={<Spatial8DControl controller={spatial8D} skin="classic" />}
              />
            }
          />
        </>
      )}

      {/* Modal Catalogazione Rapida On-The-Fly (Comune ad entrambe le skin) */}
      {taggingTrack && (
        <QuickTagModal
          track={taggingTrack}
          existingGroups={groups}
          onClose={() => setTaggingTrack(null)}
          onAssignGroup={handleAssignGroup}
        />
      )}
    </div>
  );
};

export default App;
