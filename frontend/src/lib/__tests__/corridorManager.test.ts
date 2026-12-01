import { describe, it, expect } from 'vitest';
import {
  applyConflictSafeSignalState,
  calculatePredictiveGreenWave,
  computeLaneClearanceTimeSec,
  computeVehiclePriorityScore,
  hasConflictingGreen,
  haversineDistanceM,
  resolveSignalContention,
  sortVehiclesByPriority,
} from '../corridorManager';
import { SEED_SIGNALS, SEED_CORRIDORS, SEED_VEHICLES } from '../seedData';
import { MultiFrameTracker } from '../tracker';
import type { ActiveVehicleRecord } from '../../types/domain';

describe('corridorManager & priority / conflict safety', () => {
  it('computes realistic geodesic distance between Connaught Place nodes', () => {
    const d = haversineDistanceM(28.6315, 77.2167, 28.6262, 77.2118);
    expect(d).toBeGreaterThan(600);
    expect(d).toBeLessThan(900);
  });

  it('never permits two conflicting lanes to be GREEN simultaneously', () => {
    const next = applyConflictSafeSignalState(['GREEN', 'RED', 'GREEN'], 1, 'GREEN');
    expect(next).toEqual(['RED', 'GREEN', 'RED']);
    expect(hasConflictingGreen(next)).toBe(false);
  });

  it('prioritizes higher-severity / closer ambulance without cancelling lower-priority vehicles', () => {
    const base = SEED_VEHICLES[0];
    const vLow: ActiveVehicleRecord = {
      ...base,
      id: 'EV-POL-202',
      callSign: 'PCR-202',
      vehicleType: 'police',
      severity: 2,
      lane: 0,
      etaSec: 240,
    };
    const vHigh: ActiveVehicleRecord = {
      ...base,
      id: 'EV-AMB-101',
      callSign: '108-AMB-101',
      vehicleType: 'ambulance',
      severity: 5,
      lane: 1,
      etaSec: 90,
    };

    expect(computeVehiclePriorityScore(vHigh)).toBeGreaterThan(computeVehiclePriorityScore(vLow));
    const sorted = sortVehiclesByPriority([vLow, vHigh]);
    expect(sorted[0].id).toBe('EV-AMB-101');

    const res = resolveSignalContention(SEED_SIGNALS[1], [vLow, vHigh]);
    expect(res.winningVehicleId).toBe('EV-AMB-101');
    expect(res.queuedVehicleIds).toContain('EV-POL-202');
    expect(hasConflictingGreen(res.signalStates)).toBe(false);
  });

  it('computes predictive green wave schedules for downstream nodes', () => {
    const sched = calculatePredictiveGreenWave(SEED_SIGNALS, SEED_CORRIDORS[0].node_order, {
      nodeId: 'Node-CP01',
      lane: 1,
      speedKmph: 45,
      distanceToNodeM: 250,
    });
    expect(Object.keys(sched.node_schedules)).toEqual(['Node-CP01', 'Node-CP02', 'Node-CP03']);
    expect(sched.node_schedules['Node-CP01'].hold_sec).toBeGreaterThanOrEqual(25);
    expect(sched.total_corridor_clearance_sec).toBeGreaterThan(0);
  });

  it('enforces minimum safety clearance time even for empty lanes', () => {
    expect(computeLaneClearanceTimeSec({})).toBe(5);
    expect(computeLaneClearanceTimeSec({ bus: 3, autorickshaw: 4 })).toBeGreaterThan(10);
  });
});

describe('MultiFrameTracker (5-of-8 confirmation)', () => {
  it('confirms emergency vehicle only after 5 detections in last 8 frames', () => {
    const tracker = new MultiFrameTracker({ windowSize: 8, confirmThreshold: 5 });
    let lastConfirmed = false;
    for (let f = 0; f < 5; f++) {
      const res = tracker.update([
        { className: 'ambulance', confidence: 0.88, bbox: [100 + f, 100, 240 + f, 200], isEmergency: true },
      ]);
      expect(res[0].trackId).toBe(1);
      lastConfirmed = res[0].isMultiFrameConfirmed;
      if (f < 4) expect(lastConfirmed).toBe(false);
    }
    expect(lastConfirmed).toBe(true);
  });
});
