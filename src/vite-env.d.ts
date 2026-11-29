/// <reference types="vite/client" />

declare global {
  interface Window {
    electronAPI?: {
      openDirectory: () => Promise<string | null>;
      scanDirectory: (folderPath: string) => Promise<any[]>;
      saveLibrary: (data: unknown) => Promise<{ success: boolean; path?: string; error?: string }>;
      loadLibrary: () => Promise<{
        success: boolean;
        tracks: any[];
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
      onFlushRequest: (
        callback: () => Promise<{ success: boolean; saved: boolean; error?: string }>
      ) => () => void;
    };
  }
}

export {};
