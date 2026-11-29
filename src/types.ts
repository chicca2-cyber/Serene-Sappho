/**
 * Definizioni di tipo per il core del Media Player.
 */

export interface Track {
  id: string;
  filePath: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // in secondi
  genre?: string;
  year?: number;
  coverArt?: string; // Percorso locale, URL o data URI
  waveform?: number[]; // 64 altezze RMS normalizzate (6-32px)
  fileSize?: number; // Dimensione in byte
  bitrate?: number; // in kbps (es. 320, 1411)
  sampleRate?: number; // in Hz (es. 44100, 48000, 96000)
}

export type RepeatMode = 'off' | 'all' | 'one';
export type TrackSortKey = 'default' | 'title' | 'artist' | 'duration';
export type SortDirection = 'asc' | 'desc';

export interface Group {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PlaybackState {
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number; // in secondi
  duration: number;    // in secondi
  volume: number;      // 0 - 100
  isShuffle: boolean;
  repeatMode: RepeatMode;
  lastError?: string | null;
}

export interface LibraryData {
  version: number;
  lastUpdated: string;
  tracks: Track[];
  groups: Group[];
  playlists: Playlist[];
}
