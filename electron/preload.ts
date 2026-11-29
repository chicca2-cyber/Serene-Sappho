import { contextBridge, ipcRenderer } from 'electron';
import { Track } from '../src/types.js';

export interface FlushResult {
  success: boolean;
  saved: boolean;
  error?: string;
}

export interface IElectronAPI {
  openDirectory: () => Promise<string | null>;
  scanDirectory: (folderPath: string) => Promise<Track[]>;
  saveLibrary: (data: unknown) => Promise<{ success: boolean; path?: string; error?: string }>;
  loadLibrary: () => Promise<{
    success: boolean;
    tracks: Track[];
    groups: any[];
    playlists: any[];
    error?: string;
    isFirstRun?: boolean;
    recoveredFromBackup?: boolean;
  }>;
  checkMissingTracks: () => Promise<{
    success: boolean;
    missingTrackIds: string[];
    checkedCount: number;
    error?: string;
  }>;
  onFlushRequest: (callback: () => Promise<FlushResult>) => () => void;
}

const electronAPI: IElectronAPI = {
  openDirectory: () => ipcRenderer.invoke('dialog:openDirectory'),
  scanDirectory: (folderPath: string) => ipcRenderer.invoke('scanner:scanDirectory', folderPath),
  saveLibrary: (data: unknown) => ipcRenderer.invoke('library:save-data', data),
  loadLibrary: () => ipcRenderer.invoke('library:load-data'),
  checkMissingTracks: () => ipcRenderer.invoke('library:check-missing-tracks'),
  onFlushRequest: (callback: () => Promise<FlushResult>) => {
    const listener = async () => {
      try {
        const result = await callback();
        ipcRenderer.send('app:flush-response', result);
      } catch (err: any) {
        ipcRenderer.send('app:flush-response', {
          success: false,
          saved: false,
          error: err?.message || String(err),
        });
      }
    };
    ipcRenderer.on('app:request-flush', listener);
    return () => {
      ipcRenderer.removeListener('app:request-flush', listener);
    };
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
