import { useEffect, useRef } from 'react';

export interface UseKeyboardShortcutsOptions {
  isDisabled?: boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeekBy: (deltaSeconds: number) => void;
  onVolumeBy: (deltaPercent: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onFocusSearch: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('[contenteditable="true"]'));
}

/**
 * Registra le scorciatoie da tastiera globali in-app evitando interferenze
 * quando il focus è su campi di testo, select o modali aperti.
 */
export function useKeyboardShortcuts(options: UseKeyboardShortcutsOptions): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const current = optionsRef.current;
      if (current.isDisabled) return;

      const lowerKey = e.key.toLowerCase();

      // Ctrl+F / Cmd+F porta il focus sulla barra di ricerca anche se altri input sono attivi
      if ((e.ctrlKey || e.metaKey) && !e.altKey && lowerKey === 'f') {
        e.preventDefault();
        current.onFocusSearch();
        return;
      }

      // Ignora ogni altra scorciatoia se l'utente sta scrivendo in un elemento editabile
      if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) {
        return;
      }

      const hasNoModifiers = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;

      if ((e.code === 'Space' || e.key === ' ') && hasNoModifiers) {
        e.preventDefault();
        if (!e.repeat) {
          current.onTogglePlay();
        }
        return;
      }

      if (e.key === 'ArrowRight') {
        if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
          e.preventDefault();
          if (!e.repeat) {
            current.onNext();
          }
        } else if (hasNoModifiers) {
          e.preventDefault();
          current.onSeekBy(5);
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
          e.preventDefault();
          if (!e.repeat) {
            current.onPrevious();
          }
        } else if (hasNoModifiers) {
          e.preventDefault();
          current.onSeekBy(-5);
        }
        return;
      }

      if (e.key === 'ArrowUp' && hasNoModifiers) {
        e.preventDefault();
        current.onVolumeBy(5);
        return;
      }

      if (e.key === 'ArrowDown' && hasNoModifiers) {
        e.preventDefault();
        current.onVolumeBy(-5);
        return;
      }

      if (!hasNoModifiers) return;

      if (lowerKey === 'q') {
        e.preventDefault();
        if (!e.repeat) {
          current.onPrevious();
        }
      } else if (lowerKey === 'e') {
        e.preventDefault();
        if (!e.repeat) {
          current.onNext();
        }
      } else if (lowerKey === 'm') {
        e.preventDefault();
        if (!e.repeat) {
          current.onToggleMute();
        }
      } else if (lowerKey === 's') {
        e.preventDefault();
        if (!e.repeat) {
          current.onToggleShuffle();
        }
      } else if (lowerKey === 'r') {
        e.preventDefault();
        if (!e.repeat) {
          current.onCycleRepeat();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);
}
