import { describe, it, expect } from 'vitest';
import {
  calculatePerspectiveLane,
  computeLaneDensity,
  calculateDynamicRoute,
  optimizeSignalTiming,
} from '../trafficEngine';

describe('trafficEngine (TypeScript port of traffic_engine.py)', () => {
  it('maps perspective lanes accurately near bottom and near horizon', () => {
    expect(calculatePerspectiveLane(200, 450, 854, 480)).toBe(0);
    expect(calculatePerspectiveLane(427, 450, 854, 480)).toBe(1);
    expect(calculatePerspectiveLane(700, 450, 854, 480)).toBe(2);

    // Near horizon road converges around x=358..495
    expect(calculatePerspectiveLane(380, 200, 854, 480)).toBe(0);
    expect(calculatePerspectiveLane(470, 200, 854, 480)).toBe(2);
  });

  it('computes densities and detects emergency lane', () => {
    const res = computeLaneDensity(
      [
        { x: 200, y: 400, class_name: 'car', confidence: 0.9 },
        { x: 210, y: 380, class_name: 'motorcycle', confidence: 0.85 },
        { x: 427, y: 420, class_name: 'ambulance', confidence: 0.95, is_emergency: true },
        { x: 700, y: 400, class_name: 'truck', confidence: 0.88 },
      ],
      854,
      3,
      480
    );

    expect(res.densities).toHaveLength(3);
    expect(res.emergencyLane).toBe(1);
    expect(res.composition[1].emergency).toBe(1);
    expect(res.densities[0]).toBeGreaterThan(0);
  });

  it('overrides direction to emergency lane even when denser', () => {
    const route = calculateDynamicRoute([10, 80, 20], 1);
    expect(route.emergencyFlag).toBe(true);
    expect(route.direction).toBe('Straight');
    expect(route.targetSpeedKmph).toBeGreaterThanOrEqual(40);
    expect(route.targetSpeedKmph).toBeLessThanOrEqual(100);
  });

  it('selects least-dense lane during normal operation', () => {
    const route = calculateDynamicRoute([65, 50, 15], null);
    expect(route.emergencyFlag).toBe(false);
    expect(route.direction).toBe('Right');
    expect(route.targetSpeedKmph).toBeGreaterThan(50);
  });

  it('optimizes signal timing within valid Webster bounds', () => {
    const timing = optimizeSignalTiming([30, 70, 45], [{ car: 5 }, { bus: 2, car: 4 }, { motorcycle: 6 }]);
    expect(timing.cycle_length).toBeGreaterThanOrEqual(60);
    expect(timing.cycle_length).toBeLessThanOrEqual(180);
    expect(timing.green_times).toHaveLength(3);
  });
});
