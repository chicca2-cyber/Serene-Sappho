import { RepeatMode, TrackSortKey, SortDirection } from '../types.js';

export const SESSION_STORAGE_KEY = 'aura_player_session_v1';

export type ValidView = 'all' | 'group' | 'artists' | 'genres';

export interface PlayerSessionState {
  lastTrackId: string | null;
  volume: number; // Scala percentuale 0 - 100
  isShuffle: boolean;
  repeatMode: RepeatMode;
  currentView: ValidView;
  selectedCategory: string | null;
  sortKey?: TrackSortKey;
  sortDir?: SortDirection;
}

const VALID_VIEWS = new Set<string>(['all', 'group', 'artists', 'genres']);
const VALID_REPEAT_MODES = new Set<string>(['off', 'all', 'one']);
const VALID_SORT_KEYS = new Set<string>(['default', 'title', 'artist', 'duration']);
const VALID_SORT_DIRS = new Set<string>(['asc', 'desc']);

function clampVolume(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function isValidView(view: unknown): view is ValidView {
  return typeof view === 'string' && VALID_VIEWS.has(view);
}

function isValidRepeatMode(mode: unknown): mode is RepeatMode {
  return typeof mode === 'string' && VALID_REPEAT_MODES.has(mode);
}

function isValidSortKey(key: unknown): key is TrackSortKey {
  return typeof key === 'string' && VALID_SORT_KEYS.has(key);
}

function isValidSortDir(dir: unknown): dir is SortDirection {
  return typeof dir === 'string' && VALID_SORT_DIRS.has(dir);
}

/**
 * Carica in modo difensivo lo stato sessione salvato in localStorage.
 * Non lancia mai eccezioni in ambienti headless o restrittivi.
 */
export function loadPlayerSession(): Partial<PlayerSessionState> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return {};
    }
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    const result: Partial<PlayerSessionState> = {};

    if (parsed.lastTrackId === null || (typeof parsed.lastTrackId === 'string' && parsed.lastTrackId.trim().length > 0)) {
      result.lastTrackId = parsed.lastTrackId;
    }

    if (typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)) {
      result.volume = clampVolume(parsed.volume);
    }

    if (typeof parsed.isShuffle === 'boolean') {
      result.isShuffle = parsed.isShuffle;
    }

    if (isValidRepeatMode(parsed.repeatMode)) {
      result.repeatMode = parsed.repeatMode;
    }

    if (isValidView(parsed.currentView)) {
      result.currentView = parsed.currentView;
      if (parsed.selectedCategory === null || (typeof parsed.selectedCategory === 'string' && parsed.selectedCategory.trim().length > 0)) {
        result.selectedCategory = parsed.selectedCategory;
      } else {
        result.selectedCategory = null;
      }
    }

    if (isValidSortKey(parsed.sortKey)) {
      result.sortKey = parsed.sortKey;
    }

    if (isValidSortDir(parsed.sortDir)) {
      result.sortDir = parsed.sortDir;
    }

    return result;
  } catch {
    return {};
  }
}

/**
 * Persiste in localStorage lo stato sessione leggero (escluso currentTime).
 * Non lancia mai eccezioni se lo storage non è disponibile o pieno.
 */
export function savePlayerSession(state: {
  lastTrackId: string | null;
  volume: number;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  currentView: string;
  selectedCategory: string | null;
  sortKey?: TrackSortKey;
  sortDir?: SortDirection;
}): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }

    const normalizedView: ValidView = isValidView(state.currentView) ? state.currentView : 'all';
    const normalizedCategory =
      typeof state.selectedCategory === 'string' && state.selectedCategory.trim().length > 0
        ? state.selectedCategory
        : null;

    const payload: PlayerSessionState = {
      lastTrackId:
        typeof state.lastTrackId === 'string' && state.lastTrackId.trim().length > 0
          ? state.lastTrackId
          : null,
      volume:
        typeof state.volume === 'number' && Number.isFinite(state.volume)
          ? clampVolume(state.volume)
          : 80,
      isShuffle: Boolean(state.isShuffle),
      repeatMode: isValidRepeatMode(state.repeatMode) ? state.repeatMode : 'off',
      currentView: normalizedView,
      selectedCategory: normalizedView === 'all' ? null : normalizedCategory,
      sortKey: isValidSortKey(state.sortKey) ? state.sortKey : 'default',
      sortDir: isValidSortDir(state.sortDir) ? state.sortDir : 'asc',
    };

    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignora errori di accesso o quota su localStorage
  }
}
