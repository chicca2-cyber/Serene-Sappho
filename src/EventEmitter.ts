/**
 * Implementazione leggera e pura di EventEmitter per Node.js e Browser,
 * priva di dipendenze esterne o shim nativi.
 */
export type EventListener = (...args: any[]) => void;

export class EventEmitter {
  private listenersMap: Map<string, Set<EventListener>> = new Map();

  public on(event: string, listener: EventListener): this {
    if (!this.listenersMap.has(event)) {
      this.listenersMap.set(event, new Set());
    }
    this.listenersMap.get(event)!.add(listener);
    return this;
  }

  public off(event: string, listener: EventListener): this {
    const set = this.listenersMap.get(event);
    if (set) {
      set.delete(listener);
      if (set.size === 0) {
        this.listenersMap.delete(event);
      }
    }
    return this;
  }

  public emit(event: string, ...args: any[]): boolean {
    const set = this.listenersMap.get(event);
    if (!set || set.size === 0) {
      return false;
    }
    for (const listener of Array.from(set)) {
      try {
        listener(...args);
      } catch (err) {
        console.error(`Errore nel listener dell'evento "${event}":`, err);
      }
    }
    return true;
  }
}
