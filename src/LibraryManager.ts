import { Track, Group, Playlist, LibraryData } from './types.js';

/**
 * Gestore della libreria musicale e catalogazione dinamica.
 * Fornisce catalogazione "on-the-fly" di gruppi/tag e persistenza su file JSON.
 */
export class LibraryManager {
  private tracks: Map<string, Track> = new Map();
  private groups: Map<string, Group> = new Map();
  private playlists: Map<string, Playlist> = new Map();

  /**
   * Registra una o più tracce nella libreria.
   */
  public addTrack(track: Track): void {
    this.tracks.set(track.id, track);
  }

  public addTracks(tracks: Track[]): void {
    for (const track of tracks) {
      this.tracks.set(track.id, track);
    }
  }

  public getTrack(id: string): Track | undefined {
    return this.tracks.get(id);
  }

  public getAllTracks(): Track[] {
    return Array.from(this.tracks.values());
  }

  /**
   * Catalogazione rapida "on-the-fly":
   * Se il gruppo esiste già (ricerca case-insensitive), aggiunge la traccia (senza duplicati).
   * Altrimenti crea un nuovo gruppo e associa immediatamente la traccia.
   */
  public assignOrCreateGroup(trackId: string, groupName: string): Group {
    const trimmedName = groupName.trim();
    if (!trimmedName) {
      throw new Error("Il nome del gruppo non può essere vuoto.");
    }

    const now = new Date().toISOString();

    // Ricerca gruppo esistente (case-insensitive)
    let targetGroup: Group | undefined = Array.from(this.groups.values()).find(
      (g) => g.name.toLowerCase() === trimmedName.toLowerCase()
    );

    if (targetGroup) {
      if (!targetGroup.trackIds.includes(trackId)) {
        targetGroup.trackIds.push(trackId);
        targetGroup.updatedAt = now;
      }
    } else {
      const newId = `grp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      targetGroup = {
        id: newId,
        name: trimmedName,
        trackIds: [trackId],
        createdAt: now,
        updatedAt: now,
      };
      this.groups.set(newId, targetGroup);
    }

    return targetGroup;
  }

  /**
   * Rimuove una traccia da un gruppo (lascia il gruppo visibile anche se vuoto).
   */
  public removeTrackFromGroup(trackId: string, groupIdOrName: string): boolean {
    const group = this.getGroup(groupIdOrName);
    if (!group) return false;

    const initialLength = group.trackIds.length;
    group.trackIds = group.trackIds.filter((id) => id !== trackId);
    if (group.trackIds.length !== initialLength) {
      group.updatedAt = new Date().toISOString();
      return true;
    }
    return false;
  }

  /**
   * Rimuove una o più tracce dalla libreria e ripulisce i riferimenti in gruppi e playlist
   * (mantenendo visibili i gruppi anche se restano con 0 tracce).
   */
  public removeTracks(trackIds: string[]): number {
    if (!Array.isArray(trackIds) || trackIds.length === 0) return 0;
    const idSet = new Set(trackIds);
    let removedCount = 0;

    for (const id of idSet) {
      if (this.tracks.delete(id)) {
        removedCount++;
      }
    }

    const now = new Date().toISOString();

    for (const group of this.groups.values()) {
      const prevLen = group.trackIds.length;
      const nextIds = group.trackIds.filter((id) => !idSet.has(id));
      if (nextIds.length !== prevLen) {
        group.trackIds = nextIds;
        group.updatedAt = now;
      }
    }

    for (const playlist of this.playlists.values()) {
      const prevLen = playlist.trackIds.length;
      const nextIds = playlist.trackIds.filter((id) => !idSet.has(id));
      if (nextIds.length !== prevLen) {
        playlist.trackIds = nextIds;
        playlist.updatedAt = now;
      }
    }

    return removedCount;
  }

  /**
   * Rimuove una singola traccia dalla libreria e dai riferimenti in gruppi/playlist.
   */
  public removeTrack(trackId: string): boolean {
    return this.removeTracks([trackId]) > 0;
  }

  /**
   * Rimuove un gruppo dalla libreria lasciando intatte le tracce in "Tutti i brani".
   */
  public removeGroup(groupIdOrName: string): boolean {
    const group = this.getGroup(groupIdOrName);
    if (!group) return false;
    return this.groups.delete(group.id);
  }

  public getGroup(idOrName: string): Group | undefined {
    const byId = this.groups.get(idOrName);
    if (byId) return byId;

    return Array.from(this.groups.values()).find(
      (g) => g.name.toLowerCase() === idOrName.toLowerCase()
    );
  }

  public getAllGroups(): Group[] {
    return Array.from(this.groups.values());
  }

  public getTracksByGroup(groupIdOrName: string): Track[] {
    const group = this.getGroup(groupIdOrName);
    if (!group) return [];

    return group.trackIds
      .map((id) => this.tracks.get(id))
      .filter((t): t is Track => t !== undefined);
  }

  /**
   * Creazione e gestione Playlist ordinate.
   */
  public createPlaylist(name: string, trackIds: string[] = []): Playlist {
    const now = new Date().toISOString();
    const id = `pl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const playlist: Playlist = {
      id,
      name: name.trim(),
      trackIds: [...trackIds],
      createdAt: now,
      updatedAt: now,
    };
    this.playlists.set(id, playlist);
    return playlist;
  }

  public getPlaylist(id: string): Playlist | undefined {
    return this.playlists.get(id);
  }

  public getAllPlaylists(): Playlist[] {
    return Array.from(this.playlists.values());
  }

  public getTracksByPlaylist(playlistId: string): Track[] {
    const playlist = this.playlists.get(playlistId);
    if (!playlist) return [];

    return playlist.trackIds
      .map((id) => this.tracks.get(id))
      .filter((t): t is Track => t !== undefined);
  }

  /**
   * Restituisce lo stato serializzabile della libreria.
   */
  public toData(): LibraryData {
    return {
      version: 1,
      lastUpdated: new Date().toISOString(),
      tracks: this.getAllTracks(),
      groups: this.getAllGroups(),
      playlists: this.getAllPlaylists(),
    };
  }

  /**
   * Inizializza o aggiorna lo stato interno a partire da un oggetto LibraryData.
   */
  public loadFromData(data: Partial<LibraryData>): void {
    this.tracks.clear();
    this.groups.clear();
    this.playlists.clear();

    if (Array.isArray(data.tracks)) {
      for (const t of data.tracks) {
        if (t && typeof t === 'object' && typeof t.id === 'string' && t.id.trim()) {
          if (t.duration === null || t.duration === undefined || typeof t.duration !== 'number' || !Number.isFinite(t.duration) || t.duration < 0) {
            t.duration = (typeof t.duration === 'number' && Number.isFinite(t.duration) && t.duration >= 0) ? t.duration : 0;
          }
          this.tracks.set(t.id, t);
        }
      }
    }

    if (Array.isArray(data.groups)) {
      for (const g of data.groups) {
        this.groups.set(g.id, g);
      }
    }

    if (Array.isArray(data.playlists)) {
      for (const p of data.playlists) {
        this.playlists.set(p.id, p);
      }
    }
  }

  /**
   * Serializza lo stato dell'intera libreria e lo salva su file JSON con backup .bak e scrittura atomica.
   */
  public async saveToFile(filePath: string): Promise<void> {
    const data: LibraryData = this.toData();

    const fs = await import('fs');
    const path = await import('path');
    const dir = path.dirname(filePath);
    await fs.promises.mkdir(dir, { recursive: true });

    // Se il file esiste ed è valido, salvalo preventivamente in .bak
    if (fs.existsSync(filePath)) {
      try {
        const { readAndValidateLibraryFile } = await import('./utils/libraryPersistence.js');
        const check = await readAndValidateLibraryFile(filePath);
        if (check.success) {
          await fs.promises.copyFile(filePath, `${filePath}.bak`);
        }
      } catch {}
    }

    const tempPath = `${filePath}.tmp`;
    await fs.promises.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf-8');
    await fs.promises.rename(tempPath, filePath);
  }

  /**
   * Carica la libreria da un file JSON precedentemente serializzato, con recupero da .bak se corrotto.
   */
  public async loadFromFile(filePath: string): Promise<boolean> {
    try {
      const { readAndValidateLibraryFile } = await import('./utils/libraryPersistence.js');
      const res = await readAndValidateLibraryFile(filePath);
      if (res.success && res.data) {
        this.loadFromData(res.data);
        return true;
      }
      throw new Error(res.error || 'File non valido');
    } catch {
      // Tentativo di recupero trasparente da .bak
      try {
        const bakPath = `${filePath}.bak`;
        const { readAndValidateLibraryFile } = await import('./utils/libraryPersistence.js');
        const bakRes = await readAndValidateLibraryFile(bakPath);
        if (bakRes.success && bakRes.data) {
          this.loadFromData(bakRes.data);
          return true;
        }
      } catch {}
      return false;
    }
  }
}
