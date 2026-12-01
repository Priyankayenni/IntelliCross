/**
 * IntelliCross - TypeScript Port of backend/corridor_manager.py
 * + Multi-Vehicle Priority & Conflict-Free Signal Preemption
 * =============================================================
 * NOTE: All signal control is SIMULATED ONLY ("Prototype, not for real traffic control").
 * Safety invariants enforced:
 *   1. Conflicting lanes/directions can NEVER both be GREEN simultaneously.
 *   2. Multiple simultaneous emergency vehicles keep independent routes & schedules;
 *      higher-priority vehicle wins contested signals without cancelling lower-priority vehicles.
 */

import { CLEARANCE_TIME_FACTORS, type LaneComposition } from './trafficEngine';
import type {
  ActiveVehicleRecord,
  GreenWaveSchedulePayload,
  SignalNodeRecord,
  SignalState,
} from '../types/domain';

export function haversineDistanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeLaneClearanceTimeSec(composition: LaneComposition): number {
  let totalClearance = 0.0;
  for (const [vclass, count] of Object.entries(composition)) {
    if (count > 0 && CLEARANCE_TIME_FACTORS[vclass] !== undefined) {
      const baseTime = CLEARANCE_TIME_FACTORS[vclass];
      const platoonFactor = 1.0 + (count - 1) * 0.3;
      totalClearance += baseTime * platoonFactor;
    }
  }
  return Math.max(totalClearance, 5.0);
}

/**
 * Enforce mutual exclusion so conflicting directions NEVER have simultaneous GREEN.
 */
export function applyConflictSafeSignalState(
  currentStates: SignalState[],
  targetLane: number,
  targetState: SignalState = 'GREEN',
  conflictingPairs: [number, number][] = [
    [0, 1],
    [1, 2],
    [0, 2],
  ]
): SignalState[] {
  const next: SignalState[] = ['RED', 'RED', 'RED'];
  if (targetLane < 0 || targetLane >= 3) {
    return next;
  }

  // Start from current states when non-conflicting, but ALWAYS enforce RED on conflicts
  for (let i = 0; i < 3; i++) {
    next[i] = currentStates[i] ?? 'RED';
  }
  next[targetLane] = targetState;

  if (targetState === 'GREEN') {
    for (const [a, b] of conflictingPairs) {
      if (a === targetLane && next[b] === 'GREEN') next[b] = 'RED';
      if (b === targetLane && next[a] === 'GREEN') next[a] = 'RED';
    }
    // Strict single-green safety for 3-lane corridor preemption
    for (let i = 0; i < 3; i++) {
      if (i !== targetLane && next[i] === 'GREEN') {
        next[i] = 'RED';
      }
    }
  }
  return next;
}

export function hasConflictingGreen(
  signalStates: SignalState[],
  conflictingPairs: [number, number][] = [
    [0, 1],
    [1, 2],
    [0, 2],
  ]
): boolean {
  for (const [a, b] of conflictingPairs) {
    if (signalStates[a] === 'GREEN' && signalStates[b] === 'GREEN') {
      return true;
    }
  }
  return false;
}

const VEHICLE_TYPE_PRIORITY_WEIGHT: Record<string, number> = {
  ambulance: 100,
  fire_truck: 95,
  police: 85,
  other_emergency: 75,
};

/**
 * Compute priority score for an emergency vehicle based on:
 *   1. Vehicle type (ambulance > fire truck > police > other)
 *   2. Severity (1..5)
 *   3. Nearest ETA (shorter ETA gets higher urgency bonus)
 */
export function computeVehiclePriorityScore(vehicle: {
  vehicleType: string;
  severity: number;
  etaSec: number;
}): number {
  const typeWeight = VEHICLE_TYPE_PRIORITY_WEIGHT[vehicle.vehicleType] ?? 70;
  const severityWeight = Math.max(1, Math.min(5, vehicle.severity)) * 25;
  const etaBonus = Math.max(0, 60 - Math.min(60, vehicle.etaSec / 10));
  return Math.round((typeWeight + severityWeight + etaBonus) * 10) / 10;
}

export function sortVehiclesByPriority(vehicles: ActiveVehicleRecord[]): ActiveVehicleRecord[] {
  return [...vehicles].sort((a, b) => {
    const scoreDiff = computeVehiclePriorityScore(b) - computeVehiclePriorityScore(a);
    if (Math.abs(scoreDiff) > 0.001) return scoreDiff;
    return a.etaSec - b.etaSec;
  });
}

export interface SignalConflictResolution {
  signalId: string;
  winningVehicleId: string | null;
  winningLane: number;
  queuedVehicleIds: string[];
  signalStates: SignalState[];
  reason: string;
}

/**
 * Resolve multiple vehicles competing for the same simulated intersection signal.
 * Higher-priority vehicle holds GREEN; lower-priority vehicles remain active and queued (never cancelled).
 */
export function resolveSignalContention(
  signal: SignalNodeRecord,
  approachingVehicles: ActiveVehicleRecord[]
): SignalConflictResolution {
  const active = approachingVehicles.filter(
    (v) => v.status === 'active' || v.status === 'en_route'
  );

  if (active.length === 0) {
    return {
      signalId: signal.id,
      winningVehicleId: null,
      winningLane: signal.active_green_lane,
      queuedVehicleIds: [],
      signalStates: signal.signal_states,
      reason: 'No active emergency vehicles approaching; normal simulated cycle active.',
    };
  }

  const sorted = sortVehiclesByPriority(active);
  const winner = sorted[0];
  const queued = sorted.slice(1).map((v) => v.id);
  const safeStates = applyConflictSafeSignalState(
    signal.signal_states,
    winner.lane,
    'GREEN',
    signal.conflictingLanePairs
  );

  const reason =
    queued.length > 0
      ? `${winner.callSign} (${winner.vehicleType}, severity ${winner.severity}, ETA ${Math.round(winner.etaSec)}s) granted priority green on Lane ${winner.lane + 1}; ${queued.length} other vehicle(s) remain active in queue without cancellation.`
      : `${winner.callSign} granted green wave on Lane ${winner.lane + 1} (simulated signal).`;

  return {
    signalId: signal.id,
    winningVehicleId: winner.id,
    winningLane: winner.lane,
    queuedVehicleIds: queued,
    signalStates: safeStates,
    reason,
  };
}

/**
 * Compute predictive green wave schedule matching backend/corridor_manager.py
 */
export function calculatePredictiveGreenWave(
  nodes: SignalNodeRecord[],
  nodeOrder: string[],
  evState: {
    nodeId: string;
    lane: number;
    speedKmph: number;
    distanceToNodeM: number;
    mockMode?: boolean;
  },
  nowSec = Date.now() / 1000
): GreenWaveSchedulePayload {
  const nodeMap = new Map(nodes.map((n) => [n.node_id, n]));
  const evLane = Math.max(0, Math.min(2, evState.lane));
  const evSpeedKmph = Math.max(15.0, Math.min(100.0, evState.speedKmph));
  const targetNodeId = nodeMap.has(evState.nodeId) ? evState.nodeId : nodeOrder[0];

  if (!targetNodeId || !nodeMap.has(targetNodeId)) {
    return {
      ev_node_id: 'unknown',
      ev_lane: evLane,
      ev_speed_kmph: evSpeedKmph,
      ev_distance_to_node_m: 0,
      node_schedules: {},
      wave_speed_kmph: evSpeedKmph,
      total_corridor_clearance_sec: 0,
      confidence: 0,
      computed_at: nowSec,
    };
  }

  const PRE_TRIGGER_MARGIN_SEC = 8.0;
  const MIN_HOLD_SEC = 25.0;
  const CLEARANCE_BUFFER_FACTOR = 1.3;

  const startIdx = nodeOrder.indexOf(targetNodeId);
  const nodeSchedules: Record<string, { trigger_at_sec: number; hold_sec: number }> = {};
  let cumulativeTime = 0.0;
  const evSpeedMps = evSpeedKmph / 3.6;

  for (let idx = startIdx; idx < nodeOrder.length; idx++) {
    const nodeId = nodeOrder[idx];
    const node = nodeMap.get(nodeId);
    if (!node) continue;

    let distanceToNode: number;
    if (idx === startIdx) {
      distanceToNode = Math.max(0, evState.distanceToNodeM);
    } else {
      distanceToNode = evState.distanceToNodeM;
      for (let j = startIdx + 1; j <= idx; j++) {
        distanceToNode += nodeMap.get(nodeOrder[j])?.distance_from_prev_m ?? 0;
      }
    }

    const travelTimeSec = evSpeedMps > 0 ? distanceToNode / evSpeedMps : 999;
    const clearanceTime =
      computeLaneClearanceTimeSec(node.vehicle_composition ?? {}) * CLEARANCE_BUFFER_FACTOR;
    const evPassageTime = (node.distance_from_prev_m / 2) / evSpeedMps;
    const holdDuration = Math.max(MIN_HOLD_SEC, clearanceTime + evPassageTime + 5.0);

    let triggerTime = Math.max(0.0, travelTimeSec - PRE_TRIGGER_MARGIN_SEC);
    const cyclePhase = (triggerTime + node.offset_sec) % node.cycle_length_sec;
    if (cyclePhase > node.cycle_length_sec - node.green_duration_sec) {
      triggerTime += node.cycle_length_sec - cyclePhase;
    }

    const scheduledTrigger = Math.round((triggerTime + cumulativeTime) * 10) / 10;
    const scheduledHold = Math.round(holdDuration * 10) / 10;
    nodeSchedules[nodeId] = {
      trigger_at_sec: scheduledTrigger,
      hold_sec: scheduledHold,
    };
    cumulativeTime = triggerTime + holdDuration;
  }

  const lastNodeId = nodeOrder[nodeOrder.length - 1];
  const lastSched = nodeSchedules[lastNodeId];
  const totalClearance = lastSched ? lastSched.trigger_at_sec + lastSched.hold_sec : 0;

  let confidence = evState.mockMode ? 0.6 : 0.9;
  for (let idx = startIdx; idx < nodeOrder.length; idx++) {
    const node = nodeMap.get(nodeOrder[idx]);
    if (node && nowSec - node.last_update_ts > 10.0) {
      confidence *= 0.8;
    }
  }

  return {
    ev_node_id: targetNodeId,
    ev_lane: evLane,
    ev_speed_kmph: evSpeedKmph,
    ev_distance_to_node_m: evState.distanceToNodeM,
    node_schedules: nodeSchedules,
    wave_speed_kmph: evSpeedKmph,
    total_corridor_clearance_sec: Math.round(totalClearance * 10) / 10,
    confidence: Math.round(Math.max(0.3, Math.min(1.0, confidence)) * 100) / 100,
    computed_at: nowSec,
  };
}
