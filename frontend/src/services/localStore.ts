/**
 * Reactive Local Fallback Store
 * =============================
 * Used automatically when Firebase env vars are not yet supplied (or in offline tests).
 * Provides the exact same real-time subscription and CRUD semantics as Firestore.
 */

import {
  SEED_ALERTS,
  SEED_CLASS_REGISTRY,
  SEED_CORRIDORS,
  SEED_DATASETS,
  SEED_EVALUATIONS,
  SEED_HOSPITALS,
  SEED_INCIDENTS,
  SEED_MODELS,
  SEED_SIGNALS,
  SEED_VEHICLES,
} from '../lib/seedData';

const STORAGE_PREFIX = 'ic_store_v5_';

export type CollectionName =
  | 'hospitals'
  | 'signals'
  | 'corridors'
  | 'vehicles'
  | 'alerts'
  | 'detections'
  | 'incidents'
  | 'contactLogs'
  | 'users'
  | 'datasets'
  | 'images'
  | 'labels'
  | 'audioClips'
  | 'models'
  | 'modelEvaluations'
  | 'feedback'
  | 'classRegistry';

const INITIAL_SEEDS: Partial<Record<CollectionName, Array<{ id: string }>>> = {
  hospitals: SEED_HOSPITALS,
  signals: SEED_SIGNALS,
  corridors: SEED_CORRIDORS,
  vehicles: SEED_VEHICLES,
  alerts: SEED_ALERTS,
  incidents: SEED_INCIDENTS,
  datasets: SEED_DATASETS,
  models: SEED_MODELS,
  modelEvaluations: SEED_EVALUATIONS,
  classRegistry: SEED_CLASS_REGISTRY,
};

type Listener<T> = (items: T[]) => void;

class ReactiveLocalStore {
  private cache = new Map<CollectionName, any[]>();
  private listeners = new Map<CollectionName, Set<Listener<any>>>();

  private load<T extends { id: string }>(col: CollectionName): T[] {
    if (this.cache.has(col)) {
      return this.cache.get(col) as T[];
    }
    let data: T[] | null = null;
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(STORAGE_PREFIX + col);
        if (raw) data = JSON.parse(raw);
      } catch {
        data = null;
      }
    }
    if (!data) {
      data = ((INITIAL_SEEDS[col] ?? []) as unknown as T[]).map((x) => ({ ...x }));
      this.persist(col, data);
    }
    this.cache.set(col, data);
    return data;
  }

  private persist(col: CollectionName, items: any[]) {
    this.cache.set(col, items);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_PREFIX + col, JSON.stringify(items));
      } catch {
        // Ignore quota errors on large local sessions
      }
    }
    const subs = this.listeners.get(col);
    if (subs) {
      subs.forEach((cb) => cb([...items]));
    }
  }

  getAll<T extends { id: string }>(col: CollectionName): T[] {
    return [...this.load<T>(col)];
  }

  subscribe<T extends { id: string }>(col: CollectionName, cb: Listener<T>): () => void {
    if (!this.listeners.has(col)) {
      this.listeners.set(col, new Set());
    }
    this.listeners.get(col)!.add(cb);
    cb(this.getAll<T>(col));
    return () => {
      this.listeners.get(col)?.delete(cb);
    };
  }

  upsert<T extends { id: string }>(col: CollectionName, item: T): T {
    const list = this.load<T>(col);
    const idx = list.findIndex((x) => x.id === item.id);
    const next = [...list];
    if (idx >= 0) {
      next[idx] = { ...next[idx], ...item };
    } else {
      next.unshift(item);
    }
    this.persist(col, next);
    return item;
  }

  update<T extends { id: string }>(col: CollectionName, id: string, patch: Partial<T>): T | null {
    const list = this.load<T>(col);
    const idx = list.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    const updated = { ...list[idx], ...patch };
    const next = [...list];
    next[idx] = updated;
    this.persist(col, next);
    return updated;
  }

  remove(col: CollectionName, id: string): void {
    const list = this.load<{ id: string }>(col);
    this.persist(
      col,
      list.filter((x) => x.id !== id)
    );
  }

  resetAll(): void {
    this.cache.clear();
    if (typeof window !== 'undefined') {
      Object.keys(localStorage).forEach((k) => {
        if (k.startsWith(STORAGE_PREFIX)) localStorage.removeItem(k);
      });
    }
    for (const [col, subs] of this.listeners.entries()) {
      const fresh = this.load(col);
      subs.forEach((cb) => cb([...fresh]));
    }
  }
}

export const localStore = new ReactiveLocalStore();
