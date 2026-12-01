/**
 * IntelliCross Unified Service Layer
 * ==================================
 * - Abstracts Cloud Firestore real-time `onSnapshot` listeners vs local fallback store
 * - Supports `VITE_USE_FIREBASE=false` switch to revert to the legacy FastAPI backend
 * - Preserves exact payload shapes (`corridor`, `ev_state`, `green_wave`, `nodes`, `routing`, `hospitals`)
 *   so existing dashboard components (VideoPanel, ActionDashboard, CorridorTracker, MapPanel) stay intact.
 */

import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  runTransaction,
} from 'firebase/firestore';
import { firestoreDb, firebaseAuth, getFirebaseStatus, USE_FIREBASE, ensureAnonymousAuth } from '../lib/firebase';
import { localStore, type CollectionName } from './localStore';
import { calculateDynamicRoute } from '../lib/trafficEngine';
import {
  calculatePredictiveGreenWave,
  resolveSignalContention,
  sortVehiclesByPriority,
} from '../lib/corridorManager';
import type {
  ActiveVehicleRecord,
  AlertRecord,
  AudioClipRecord,
  BoundingBoxLabel,
  ClassRegistryRecord,
  ContactLogRecord,
  CorridorRecord,
  DatasetVersionRecord,
  DetectionRecord,
  FeedbackRecord,
  HospitalRecord,
  IncidentRecord,
  ModelEvaluationRecord,
  ModelVersionRecord,
  SignalNodeRecord,
  TelemetryPayload,
  TrainingImageRecord,
  UserProfileRecord,
} from '../types/domain';

function isFirestoreLive(): boolean {
  return USE_FIREBASE && getFirebaseStatus().configured && Boolean(firestoreDb);
}

export type FirestoreConnectionStatus = 'local' | 'connecting' | 'online' | 'offline';

const firestoreListeners = new Map<number, FirestoreConnectionStatus>();
const connectionStatusListeners = new Set<(status: FirestoreConnectionStatus) => void>();
let nextFirestoreListenerId = 1;

function currentFirestoreStatus(): FirestoreConnectionStatus {
  if (!isFirestoreLive()) return 'local';
  const states = [...firestoreListeners.values()];
  if (states.includes('offline')) return 'offline';
  if (states.length > 0 && states.every((state) => state === 'online')) return 'online';
  return 'connecting';
}

function updateFirestoreListener(id: number, status: FirestoreConnectionStatus) {
  firestoreListeners.set(id, status);
  const current = currentFirestoreStatus();
  connectionStatusListeners.forEach((listener) => listener(current));
}

export function getFirestoreConnectionStatus(): FirestoreConnectionStatus {
  return currentFirestoreStatus();
}

export function subscribeFirestoreConnection(
  listener: (status: FirestoreConnectionStatus) => void
): () => void {
  connectionStatusListeners.add(listener);
  listener(currentFirestoreStatus());
  return () => connectionStatusListeners.delete(listener);
}

/**
 * Generic real-time collection subscriber (Firestore onSnapshot or localStore fallback).
 */
export function subscribeCollection<T extends { id: string }>(
  colName: CollectionName,
  onData: (items: T[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!isFirestoreLive() || !firestoreDb) {
    return localStore.subscribe<T>(colName, onData);
  }

  const listenerId = nextFirestoreListenerId++;
  let unsubFallback: (() => void) | null = null;
  let unsubFirestore: (() => void) | null = null;
  let active = true;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryDelay = 1000;
  let hasServerSnapshot = false;
  let authReady = false;

  const colRef = collection(firestoreDb, colName);
  const attachListener = () => {
    if (!active || !authReady) return;
    updateFirestoreListener(listenerId, 'connecting');
    unsubFirestore?.();
    unsubFirestore = onSnapshot(
      colRef,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!active) return;
        retryDelay = 1000;
        if (!snapshot.metadata.fromCache) hasServerSnapshot = true;
        updateFirestoreListener(
          listenerId,
          snapshot.metadata.fromCache ? (hasServerSnapshot ? 'offline' : 'connecting') : 'online'
        );
        if (unsubFallback) {
          unsubFallback();
          unsubFallback = null;
        }
        const items = snapshot.docs.map((d) => ({
          ...(d.data() as Record<string, any>),
          id: d.id,
        })) as T[];
        if (items.length === 0 && localStore.getAll<T>(colName).length > 0) {
          onData(localStore.getAll<T>(colName));
        } else {
          onData(items);
        }
      },
      (err) => {
        console.warn(`[IntelliCross] Firestore listener error on ${colName}, using local store:`, err);
        updateFirestoreListener(listenerId, 'offline');
        onError?.(err);
        if (active && !unsubFallback) {
          unsubFallback = localStore.subscribe<T>(colName, onData);
        }
        if (active && !retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            startAfterAuth();
            retryDelay = Math.min(retryDelay * 2, 30000);
          }, retryDelay);
        }
      }
    );
  };

  const startAfterAuth = () => {
    if (!active) return;
    updateFirestoreListener(listenerId, 'connecting');
    ensureAnonymousAuth()
      .then(() => {
        if (!active) return;
        if (!firebaseAuth?.currentUser) {
          updateFirestoreListener(listenerId, 'offline');
          if (!unsubFallback) unsubFallback = localStore.subscribe<T>(colName, onData);
          if (!retryTimer) {
            retryTimer = setTimeout(() => {
              retryTimer = null;
              retryDelay = Math.min(retryDelay * 2, 30000);
              startAfterAuth();
            }, retryDelay);
          }
          return;
        }
        authReady = true;
        attachListener();
      })
      .catch((err: Error) => {
        console.warn('[IntelliCross] Firebase authentication unavailable, using local store:', err);
        updateFirestoreListener(listenerId, 'offline');
        if (!unsubFallback) unsubFallback = localStore.subscribe<T>(colName, onData);
        if (!retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            retryDelay = Math.min(retryDelay * 2, 30000);
            startAfterAuth();
          }, retryDelay);
        }
      });
  };

  updateFirestoreListener(listenerId, 'connecting');
  startAfterAuth();

  return () => {
    active = false;
    if (retryTimer) clearTimeout(retryTimer);
    unsubFirestore?.();
    unsubFallback?.();
    firestoreListeners.delete(listenerId);
    const current = currentFirestoreStatus();
    connectionStatusListeners.forEach((listener) => listener(current));
  };
}

export async function upsertDocument<T extends { id: string }>(
  colName: CollectionName,
  item: T
): Promise<T> {
  // Always keep local store mirrored for snappy UI / offline resilience
  localStore.upsert(colName, item);
  if (isFirestoreLive() && firestoreDb) {
    try {
      await ensureAnonymousAuth();
      const ref = doc(firestoreDb, colName, item.id);
      await setDoc(ref, item, { merge: true });
    } catch (err) {
      console.warn(`[IntelliCross] Firestore upsert failed on ${colName}/${item.id}:`, err);
    }
  }
  return item;
}

export async function updateDocument<T extends { id: string }>(
  colName: CollectionName,
  id: string,
  patch: Partial<T>
): Promise<void> {
  localStore.update(colName, id, patch);
  if (isFirestoreLive() && firestoreDb) {
    try {
      await ensureAnonymousAuth();
      const ref = doc(firestoreDb, colName, id);
      await updateDoc(ref, patch as Record<string, any>);
    } catch (err) {
      console.warn(`[IntelliCross] Firestore update failed on ${colName}/${id}:`, err);
    }
  }
}

export async function removeDocument(colName: CollectionName, id: string): Promise<void> {
  localStore.remove(colName, id);
  if (isFirestoreLive() && firestoreDb) {
    try {
      await ensureAnonymousAuth();
      await deleteDoc(doc(firestoreDb, colName, id));
    } catch (err) {
      console.warn(`[IntelliCross] Firestore delete failed on ${colName}/${id}:`, err);
    }
  }
}

/**
 * Atomic bed decrement so multiple vehicles are never all sent to one full hospital.
 */
export async function reserveHospitalBed(
  hospitalId: string
): Promise<{ success: boolean; remainingBeds: number; reason: string }> {
  const localHospitals = localStore.getAll<HospitalRecord>('hospitals');
  const localTarget = localHospitals.find((h) => h.id === hospitalId);

  if (isFirestoreLive() && firestoreDb) {
    try {
      await ensureAnonymousAuth();
      const ref = doc(firestoreDb, 'hospitals', hospitalId);
      const remaining = await runTransaction(firestoreDb, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error('Hospital not found');
        const data = snap.data() as HospitalRecord;
        if (!data.hasED || data.availableEmergencyBeds <= 0) {
          throw new Error('No emergency beds left');
        }
        const nextBeds = data.availableEmergencyBeds - 1;
        tx.update(ref, {
          availableEmergencyBeds: nextBeds,
          emergency_available: nextBeds > 0,
          updatedAt: new Date().toISOString(),
        });
        return nextBeds;
      });
      localStore.update<HospitalRecord>('hospitals', hospitalId, {
        availableEmergencyBeds: remaining,
        emergency_available: remaining > 0,
        updatedAt: new Date().toISOString(),
      });
      return { success: true, remainingBeds: remaining, reason: 'Emergency bed reserved.' };
    } catch (err: any) {
      return {
        success: false,
        remainingBeds: localTarget?.availableEmergencyBeds ?? 0,
        reason: err?.message || 'Unable to reserve bed.',
      };
    }
  }

  if (!localTarget) {
    return { success: false, remainingBeds: 0, reason: 'Hospital not found.' };
  }
  if (!localTarget.hasED || localTarget.availableEmergencyBeds <= 0) {
    return {
      success: false,
      remainingBeds: 0,
      reason: `${localTarget.name} currently has 0 available emergency beds.`,
    };
  }
  const nextBeds = localTarget.availableEmergencyBeds - 1;
  localStore.update<HospitalRecord>('hospitals', hospitalId, {
    availableEmergencyBeds: nextBeds,
    emergency_available: nextBeds > 0,
    updatedAt: new Date().toISOString(),
  });
  return { success: true, remainingBeds: nextBeds, reason: 'Emergency bed reserved.' };
}

export async function updateHospitalBeds(
  hospitalId: string,
  availableEmergencyBeds: number,
  verified?: boolean,
  updatedBy = 'hospital_staff'
): Promise<void> {
  const clamped = Math.max(0, Math.round(availableEmergencyBeds));
  const patch: Partial<HospitalRecord> = {
    availableEmergencyBeds: clamped,
    emergency_available: clamped > 0,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  if (verified !== undefined) {
    patch.verified = verified;
  }
  await updateDocument<HospitalRecord>('hospitals', hospitalId, patch);
}

/**
 * Build legacy-compatible TelemetryPayload from Firestore / LocalStore state
 * so existing VideoPanel, ActionDashboard, CorridorTracker, and MapPanel work identically.
 */
export function buildTelemetryPayload(
  corridor: CorridorRecord | undefined,
  signals: SignalNodeRecord[],
  vehicles: ActiveVehicleRecord[],
  detections: DetectionRecord[] = []
): TelemetryPayload {
  const activeCorridor: CorridorRecord = corridor ?? {
    id: 'corridor-cp-ring',
    name: 'Connaught Place Radial Ring Road',
    node_order: signals.map((s) => s.node_id),
    length_m: signals.reduce((s, n) => s + (n.distance_from_prev_m || 0), 0),
    activeVehicleIds: vehicles.map((v) => v.id),
    updatedAt: new Date().toISOString(),
  };

  const activeVehicles = sortVehiclesByPriority(
    vehicles.filter((v) => v.status === 'active' || v.status === 'en_route')
  );
  const topEv = activeVehicles[0] ?? null;

  // Apply multi-vehicle contention resolution per signal node
  const nodeMap: Record<string, SignalNodeRecord> = {};
  for (const sig of signals) {
    const approaching = activeVehicles.filter((v) => v.currentNodeId === sig.node_id);
    const resolved = resolveSignalContention(sig, approaching);
    nodeMap[sig.node_id] = {
      ...sig,
      signal_states: resolved.signalStates,
      active_green_lane: resolved.winningLane,
      preemptedByVehicleId: resolved.winningVehicleId,
    };
  }

  const avgDensities = [0, 1, 2].map((laneIdx) => {
    if (signals.length === 0) return 30;
    const avg =
      signals.reduce((sum, s) => sum + (s.lane_densities?.[laneIdx] ?? 30), 0) / signals.length;
    return Math.round(avg * 10) / 10;
  });

  const routeResult = calculateDynamicRoute(avgDensities, topEv ? topEv.lane : null);
  const greenWave = topEv
    ? calculatePredictiveGreenWave(signals, activeCorridor.node_order, {
        nodeId: topEv.currentNodeId,
        lane: topEv.lane,
        speedKmph: topEv.speedKmph,
        distanceToNodeM: topEv.distanceToNodeM,
        mockMode: topEv.isSimulated,
      })
    : null;

  return {
    timestamp: new Date().toISOString(),
    vision_mode: detections.some((d) => !d.isDemoMode) ? 'live' : 'mock',
    vision_healthy: true,
    corridor: {
      name: activeCorridor.name,
      length_m: activeCorridor.length_m,
      node_order: activeCorridor.node_order,
    },
    ev_state: topEv
      ? {
          active: true,
          node_id: topEv.currentNodeId,
          lane: topEv.lane,
          speed_kmph: topEv.speedKmph,
          distance_to_node_m: topEv.distanceToNodeM,
          position_ratio: null,
          mock_mode: topEv.isSimulated,
        }
      : {
          active: false,
          node_id: null,
          lane: 1,
          speed_kmph: 0,
          distance_to_node_m: 0,
          position_ratio: null,
          mock_mode: true,
        },
    green_wave: greenWave,
    nodes: nodeMap,
    detections: detections.slice(0, 20).map((d) => ({
      class_name: d.class_name,
      confidence: d.confidence,
      bbox: d.bbox,
      x: d.x,
      y: d.y,
      is_emergency: d.is_emergency,
    })),
    routing: {
      lane_densities: avgDensities,
      recommended_direction: routeResult.direction,
      recommended_speed_kmph: routeResult.targetSpeedKmph,
      emergency_detected: routeResult.emergencyFlag,
      emergency_lane: topEv ? topEv.lane : null,
    },
  };
}

/**
 * Legacy FastAPI WebSocket subscriber (used only when VITE_USE_FIREBASE=false).
 */
export function subscribeLegacyFastApiTelemetry(
  onTelemetry: (payload: TelemetryPayload) => void,
  onConnectionChange?: (connected: boolean) => void
): () => void {
  const apiUrl = (import.meta.env?.VITE_API_URL || '').replace(/\/+$/, '');
  const wsBase = (import.meta.env?.VITE_WS_URL || (apiUrl ? apiUrl.replace(/^http(s?):/, 'ws$1:') : '')).replace(
    /\/+$/,
    ''
  );
  if (!wsBase) {
    onConnectionChange?.(false);
    return () => {};
  }
  let ws: WebSocket | null = null;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    if (closed) return;
    ws = new WebSocket(`${wsBase}/ws/traffic`);
    ws.onopen = () => onConnectionChange?.(true);
    ws.onmessage = (e) => {
      try {
        onTelemetry(JSON.parse(e.data) as TelemetryPayload);
      } catch {
        // Ignore malformed packet
      }
    };
    ws.onclose = () => {
      onConnectionChange?.(false);
      if (!closed) {
        timer = setTimeout(connect, 3000);
      }
    };
    ws.onerror = () => ws?.close();
  };

  connect();
  return () => {
    closed = true;
    if (timer) clearTimeout(timer);
    ws?.close();
  };
}

// Convenience typed collection subscribers
export const subscribeHospitals = (cb: (items: HospitalRecord[]) => void) =>
  subscribeCollection<HospitalRecord>('hospitals', cb);
export const subscribeSignals = (cb: (items: SignalNodeRecord[]) => void) =>
  subscribeCollection<SignalNodeRecord>('signals', cb);
export const subscribeCorridors = (cb: (items: CorridorRecord[]) => void) =>
  subscribeCollection<CorridorRecord>('corridors', cb);
export const subscribeVehicles = (cb: (items: ActiveVehicleRecord[]) => void) =>
  subscribeCollection<ActiveVehicleRecord>('vehicles', cb);
export const subscribeAlerts = (cb: (items: AlertRecord[]) => void) =>
  subscribeCollection<AlertRecord>('alerts', cb);
export const subscribeDetections = (cb: (items: DetectionRecord[]) => void) =>
  subscribeCollection<DetectionRecord>('detections', cb);
export const subscribeIncidents = (cb: (items: IncidentRecord[]) => void) =>
  subscribeCollection<IncidentRecord>('incidents', cb);
export const subscribeContactLogs = (cb: (items: ContactLogRecord[]) => void) =>
  subscribeCollection<ContactLogRecord>('contactLogs', cb);
export const subscribeDatasets = (cb: (items: DatasetVersionRecord[]) => void) =>
  subscribeCollection<DatasetVersionRecord>('datasets', cb);
export const subscribeTrainingImages = (cb: (items: TrainingImageRecord[]) => void) =>
  subscribeCollection<TrainingImageRecord>('images', cb);
export const subscribeLabels = (cb: (items: BoundingBoxLabel[]) => void) =>
  subscribeCollection<BoundingBoxLabel>('labels', cb);
export const subscribeAudioClips = (cb: (items: AudioClipRecord[]) => void) =>
  subscribeCollection<AudioClipRecord>('audioClips', cb);
export const subscribeModels = (cb: (items: ModelVersionRecord[]) => void) =>
  subscribeCollection<ModelVersionRecord>('models', cb);
export const subscribeModelEvaluations = (cb: (items: ModelEvaluationRecord[]) => void) =>
  subscribeCollection<ModelEvaluationRecord>('modelEvaluations', cb);
export const subscribeFeedback = (cb: (items: FeedbackRecord[]) => void) =>
  subscribeCollection<FeedbackRecord>('feedback', cb);
export const subscribeClassRegistry = (cb: (items: ClassRegistryRecord[]) => void) =>
  subscribeCollection<ClassRegistryRecord>('classRegistry', cb);

export function getDataBackendMode(): 'firebase' | 'legacy_ws' | 'local' {
  if (!USE_FIREBASE) return 'legacy_ws';
  const status = getFirebaseStatus();
  return status.configured && firestoreDb ? 'firebase' : 'local';
}

export async function saveUserProfile(profile: UserProfileRecord): Promise<void> {
  await upsertDocument('users', { ...profile, id: profile.uid } as any);
}
