import { useEffect, useRef } from 'react';
import { Track } from '../types.js';

export interface UseMediaSessionOptions {
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  onPlay: () => void;
  onPause: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeekTo: (seconds: number) => void;
  onSeekBy: (deltaSeconds: number) => void;
}

function getSafeArtwork(coverArt?: string): MediaImage[] | undefined {
  if (!coverArt || typeof coverArt !== 'string') return undefined;
  // L'overlay SMTC di Windows non può risolvere schemi custom Electron come media://
  if (
    coverArt.startsWith('https://') ||
    coverArt.startsWith('http://') ||
    coverArt.startsWith('data:')
  ) {
    return [{ src: coverArt }];
  }
  return undefined;
}

/**
 * Integra i tasti multimediali hardware e l'overlay di sistema Windows (SMTC)
 * tramite la Web Media Session API standard, con fallback sicuri.
 */
export function useMediaSession(options: UseMediaSessionOptions): void {
  const callbacksRef = useRef({
    onPlay: options.onPlay,
    onPause: options.onPause,
    onPrevious: options.onPrevious,
    onNext: options.onNext,
    onSeekTo: options.onSeekTo,
    onSeekBy: options.onSeekBy,
  });
  callbacksRef.current = {
    onPlay: options.onPlay,
    onPause: options.onPause,
    onPrevious: options.onPrevious,
    onNext: options.onNext,
    onSeekTo: options.onSeekTo,
    onSeekBy: options.onSeekBy,
  };

  const lastPositionUpdateRef = useRef<{
    timestamp: number;
    trackId: string | null;
    isPlaying: boolean;
  }>({
    timestamp: 0,
    trackId: null,
    isPlaying: false,
  });

  // 1. Registrazione degli action handler MediaSession una sola volta al mount
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) {
      return;
    }

    const mediaSession = navigator.mediaSession;
    const actions: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => callbacksRef.current.onPlay()],
      ['pause', () => callbacksRef.current.onPause()],
      ['previoustrack', () => callbacksRef.current.onPrevious()],
      ['nexttrack', () => callbacksRef.current.onNext()],
      [
        'seekbackward',
        (details) => {
          const offset = typeof details?.seekOffset === 'number' && Number.isFinite(details.seekOffset)
            ? details.seekOffset
            : 10;
          callbacksRef.current.onSeekBy(-Math.abs(offset));
        },
      ],
      [
        'seekforward',
        (details) => {
          const offset = typeof details?.seekOffset === 'number' && Number.isFinite(details.seekOffset)
            ? details.seekOffset
            : 10;
          callbacksRef.current.onSeekBy(Math.abs(offset));
        },
      ],
      [
        'seekto',
        (details) => {
          if (typeof details?.seekTime === 'number' && Number.isFinite(details.seekTime)) {
            callbacksRef.current.onSeekTo(Math.max(0, details.seekTime));
          }
        },
      ],
    ];

    for (const [action, handler] of actions) {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {}
    }

    return () => {
      for (const [action] of actions) {
        try {
          mediaSession.setActionHandler(action, null);
        } catch {}
      }
    };
  }, []);

  // 2. Aggiornamento metadati del brano corrente
  const trackId = options.currentTrack?.id ?? null;
  const trackTitle = options.currentTrack?.title ?? '';
  const trackArtist = options.currentTrack?.artist ?? '';
  const trackAlbum = options.currentTrack?.album ?? '';
  const trackCoverArt = options.currentTrack?.coverArt;

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) {
      return;
    }

    const mediaSession = navigator.mediaSession;

    if (!trackId) {
      try {
        mediaSession.metadata = null;
      } catch {}
      return;
    }

    if (typeof MediaMetadata !== 'undefined') {
      const artwork = getSafeArtwork(trackCoverArt);
      try {
        mediaSession.metadata = new MediaMetadata({
          title: trackTitle || 'Brano sconosciuto',
          artist: trackArtist || 'Artista sconosciuto',
          album: trackAlbum || '',
          ...(artwork ? { artwork } : {}),
        });
      } catch {
        // Fallback senza artwork in caso di URL o formato rifiutato
        try {
          mediaSession.metadata = new MediaMetadata({
            title: trackTitle || 'Brano sconosciuto',
            artist: trackArtist || 'Artista sconosciuto',
            album: trackAlbum || '',
          });
        } catch {}
      }
    }
  }, [trackId, trackTitle, trackArtist, trackAlbum, trackCoverArt]);

  // 3. Aggiornamento stato di riproduzione e timeline (con throttling a ~1s)
  const effectiveDuration =
    Number.isFinite(options.duration) && options.duration > 0
      ? options.duration
      : options.currentTrack?.duration &&
          Number.isFinite(options.currentTrack.duration) &&
          options.currentTrack.duration > 0
        ? options.currentTrack.duration
        : 0;

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) {
      return;
    }

    const mediaSession = navigator.mediaSession;
    try {
      mediaSession.playbackState = !trackId ? 'none' : options.isPlaying ? 'playing' : 'paused';
    } catch {}

    if (typeof mediaSession.setPositionState !== 'function') {
      return;
    }

    if (!trackId || effectiveDuration <= 0) {
      return;
    }

    const now = Date.now();
    const prev = lastPositionUpdateRef.current;
    const stateOrTrackChanged = prev.trackId !== trackId || prev.isPlaying !== options.isPlaying;

    if (!stateOrTrackChanged && now - prev.timestamp < 1000) {
      return;
    }

    lastPositionUpdateRef.current = {
      timestamp: now,
      trackId,
      isPlaying: options.isPlaying,
    };

    const safePosition = Number.isFinite(options.currentTime)
      ? Math.max(0, Math.min(options.currentTime, effectiveDuration))
      : 0;

    try {
      mediaSession.setPositionState({
        duration: effectiveDuration,
        playbackRate: 1.0,
        position: safePosition,
      });
    } catch {}
  }, [trackId, options.isPlaying, options.currentTime, effectiveDuration]);
}
