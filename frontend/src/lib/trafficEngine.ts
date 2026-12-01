/**
 * IntelliCross - TypeScript Port of backend/traffic_engine.py
 * ===========================================================
 * Core algorithms for Indian heterogeneous traffic analysis:
 * - Perspective-aware logical lane partitioning
 * - Lane density and vehicle composition computation
 * - Dynamic routing & advisory speed with emergency override
 * - Webster's intersection throughput and signal timing optimization
 */

import type { VehicleClassKey } from '../types/domain';

export const IDD_CLASSES = [
  'car',
  'bus',
  'truck',
  'motorcycle',
  'rider',
  'person',
  'autorickshaw',
  'animal',
  'traffic sign',
  'traffic light',
  'ambulance',
  'firetruck',
  'fire_truck',
  'police',
  'other_emergency',
] as const;

export const EMERGENCY_CLASSES = [
  'ambulance',
  'firetruck',
  'fire_truck',
  'police',
  'other_emergency',
] as const;

export const CLEARANCE_TIME_FACTORS: Record<string, number> = {
  car: 2.0,
  bus: 4.5,
  truck: 5.0,
  motorcycle: 1.2,
  autorickshaw: 2.5,
  person: 3.0,
  animal: 6.0,
  emergency: 1.0,
  ambulance: 1.0,
  fire_truck: 1.5,
  police: 1.0,
  other_emergency: 1.2,
};

export const SATURATION_FLOW: Record<string, number> = {
  car: 1800,
  bus: 1200,
  truck: 1000,
  motorcycle: 2400,
  autorickshaw: 2000,
};

const CLASS_TO_VEHICLE_CLASS: Record<string, VehicleClassKey> = {
  car: 'car',
  bus: 'bus',
  truck: 'truck',
  motorcycle: 'motorcycle',
  rider: 'motorcycle',
  person: 'person',
  autorickshaw: 'autorickshaw',
  animal: 'animal',
  ambulance: 'emergency',
  firetruck: 'emergency',
  fire_truck: 'emergency',
  police: 'emergency',
  other_emergency: 'emergency',
};

export interface RawDetectionInput {
  x?: number;
  y?: number;
  class_name?: string;
  confidence?: number;
  is_emergency?: boolean;
}

export type LaneComposition = Record<string, number>;

export interface LaneDensityResult {
  densities: number[];
  composition: LaneComposition[];
  emergencyLane: number | null;
}

export interface DynamicRouteResult {
  direction: 'Left' | 'Straight' | 'Right';
  targetSpeedKmph: number;
  emergencyFlag: boolean;
}

export interface LaneThroughputMetrics {
  capacity_veh_hr: number;
  demand_veh_hr: number;
  degree_of_saturation: number;
  avg_delay_sec: number;
  queue_length_veh: number;
}

export interface OptimizedSignalTiming {
  cycle_length: number;
  green_times: number[];
  total_critical_ratio: number;
  lost_time: number;
}

/**
 * Perspective road geometry lane calculator matching backend/traffic_engine.py
 */
export function calculatePerspectiveLane(
  x: number,
  y: number,
  frameWidth: number,
  frameHeight: number,
  horizonRatio = 0.38,
  numLanes = 3
): number {
  const horizonY = frameHeight * horizonRatio;
  const roadBottomLeft = frameWidth * 0.15;
  const roadBottomRight = frameWidth * 0.85;
  const roadTopLeft = frameWidth * 0.42;
  const roadTopRight = frameWidth * 0.58;

  let depth: number;
  if (y <= horizonY) {
    depth = 1.0;
  } else {
    depth = (frameHeight - y) / Math.max(1.0, frameHeight - horizonY);
  }
  depth = Math.max(0.0, Math.min(1.0, depth));

  const leftX = roadBottomLeft + (roadTopLeft - roadBottomLeft) * depth;
  const rightX = roadBottomRight + (roadTopRight - roadBottomRight) * depth;
  const roadWidth = Math.max(1.0, rightX - leftX);

  const relX = (x - leftX) / roadWidth;
  const lane = Math.floor(relX * numLanes);
  return Math.max(0, Math.min(numLanes - 1, lane));
}

function emptyComposition(): LaneComposition {
  return {
    car: 0,
    bus: 0,
    truck: 0,
    motorcycle: 0,
    autorickshaw: 0,
    person: 0,
    animal: 0,
    emergency: 0,
  };
}

export function computeLaneDensity(
  detections: RawDetectionInput[],
  frameWidth: number,
  numLanes = 3,
  frameHeight?: number
): LaneDensityResult {
  const laneWidth = frameWidth / numLanes;
  const laneCounts = new Array<number>(numLanes).fill(0);
  const laneComposition: LaneComposition[] = Array.from({ length: numLanes }, emptyComposition);
  let emergencyLane: number | null = null;

  for (const det of detections) {
    const xCenter = det.x ?? 0;
    const yCenter = det.y ?? 0;
    const className = (det.class_name ?? '').toLowerCase();
    const isEv =
      Boolean(det.is_emergency) ||
      (EMERGENCY_CLASSES as readonly string[]).includes(className);

    let laneIndex: number;
    if (frameHeight !== undefined && yCenter > 0) {
      laneIndex = calculatePerspectiveLane(xCenter, yCenter, frameWidth, frameHeight, 0.38, numLanes);
    } else {
      laneIndex = Math.min(Math.max(0, Math.floor(xCenter / laneWidth)), numLanes - 1);
    }

    laneCounts[laneIndex] += 1;
    const vclass: VehicleClassKey = isEv
      ? 'emergency'
      : CLASS_TO_VEHICLE_CLASS[className] ?? 'car';
    laneComposition[laneIndex][vclass] = (laneComposition[laneIndex][vclass] ?? 0) + 1;

    if (isEv) {
      emergencyLane = laneIndex;
    }
  }

  const maxCapacity = 20;
  const densities = laneCounts.map((count) => Math.min((count / maxCapacity) * 100, 100.0));

  return {
    densities,
    composition: laneComposition,
    emergencyLane,
  };
}

const DIRECTION_MAP: Record<number, 'Left' | 'Straight' | 'Right'> = {
  0: 'Left',
  1: 'Straight',
  2: 'Right',
};

export function calculateDynamicRoute(
  densityMatrix: number[],
  emergencyLane: number | null = null,
  vehicleComposition?: LaneComposition[]
): DynamicRouteResult {
  const normalized =
    densityMatrix.length < 3
      ? [...densityMatrix, ...new Array<number>(3 - densityMatrix.length).fill(0)]
      : densityMatrix.slice(0, 3);

  if (emergencyLane !== null && emergencyLane !== undefined) {
    const clampedLane = Math.max(0, Math.min(2, emergencyLane));
    const direction = DIRECTION_MAP[clampedLane] ?? 'Straight';
    const laneDensity = normalized[clampedLane];
    const clearanceFactor = 100 - laneDensity;
    let targetSpeed = Math.min(100.0, 40 + (clearanceFactor / 100) * 60);

    if (vehicleComposition && clampedLane < vehicleComposition.length) {
      const comp = vehicleComposition[clampedLane];
      const heavyCount = (comp.bus ?? 0) + (comp.truck ?? 0);
      if (heavyCount > 2) {
        targetSpeed *= 0.8;
      }
    }

    return {
      direction,
      targetSpeedKmph: Math.round(targetSpeed * 10) / 10,
      emergencyFlag: true,
    };
  }

  let bestLane = 0;
  for (let i = 1; i < normalized.length; i++) {
    if (normalized[i] < normalized[bestLane]) {
      bestLane = i;
    }
  }

  const direction = DIRECTION_MAP[bestLane] ?? 'Straight';
  const clearanceFactor = 100 - normalized[bestLane];
  let targetSpeed = 20 + (clearanceFactor / 100) * 60;

  if (vehicleComposition && bestLane < vehicleComposition.length) {
    const comp = vehicleComposition[bestLane];
    const total = Math.max(
      1,
      Object.values(comp).reduce((sum, v) => sum + v, 0)
    );
    const heavyRatio = ((comp.bus ?? 0) + (comp.truck ?? 0)) / total;
    targetSpeed *= 1.0 - 0.3 * heavyRatio;

    const twoWheelerRatio = ((comp.motorcycle ?? 0) + (comp.autorickshaw ?? 0)) / total;
    targetSpeed *= 1.0 + 0.1 * twoWheelerRatio;
  }

  targetSpeed = Math.max(15.0, Math.min(80.0, targetSpeed));
  return {
    direction,
    targetSpeedKmph: Math.round(targetSpeed * 10) / 10,
    emergencyFlag: false,
  };
}

export function computeIntersectionThroughput(
  densities: number[],
  composition: LaneComposition[],
  signalTiming: { cycle_length?: number; green_times?: number[] }
): Record<string, LaneThroughputMetrics> {
  const results: Record<string, LaneThroughputMetrics> = {};
  const cycleLength = signalTiming.cycle_length ?? 120;
  const greenTimes = signalTiming.green_times ?? [30, 30, 30];

  for (let laneIdx = 0; laneIdx < 3; laneIdx++) {
    const density = densities[laneIdx] ?? 0;
    const comp = composition[laneIdx] ?? {};
    const totalVeh = Object.values(comp).reduce((a, b) => a + b, 0);

    let saturationFlow = 1800;
    if (totalVeh > 0) {
      let weightedSat = 0;
      for (const [vclass, count] of Object.entries(comp)) {
        weightedSat += (SATURATION_FLOW[vclass] ?? 1800) * count;
      }
      saturationFlow = weightedSat / totalVeh;
    }

    const greenTime = greenTimes[laneIdx] ?? 30;
    const capacity = saturationFlow * (greenTime / cycleLength);
    const demand = (density / 100) * 20 * 3600 / 100;
    const x = capacity > 0 ? demand / capacity : 1.0;

    let delay = 999;
    if (x < 0.95) {
      delay =
        demand > 0
          ? (cycleLength * Math.pow(1 - greenTime / cycleLength, 2)) / (2 * (1 - x)) +
            Math.pow(x, 2) / (2 * demand * (1 - x))
          : 0;
    }
    const queue = delay < 999 ? (demand * delay) / 3600 : 999;

    results[`lane_${laneIdx}`] = {
      capacity_veh_hr: Math.round(capacity * 10) / 10,
      demand_veh_hr: Math.round(demand * 10) / 10,
      degree_of_saturation: Math.round(x * 100) / 100,
      avg_delay_sec: Math.round(delay * 10) / 10,
      queue_length_veh: Math.round(queue * 10) / 10,
    };
  }

  return results;
}

export function optimizeSignalTiming(
  densities: number[],
  composition: LaneComposition[],
  _cycleLength = 120,
  minGreen = 10,
  lostTime = 12
): OptimizedSignalTiming {
  const yValues: number[] = [];

  for (let laneIdx = 0; laneIdx < 3; laneIdx++) {
    const density = densities[laneIdx] ?? 0;
    const comp = composition[laneIdx] ?? {};
    const totalVeh = Object.values(comp).reduce((a, b) => a + b, 0);

    let satFlow = 1800;
    if (totalVeh > 0) {
      let weightedSat = 0;
      for (const [vclass, count] of Object.entries(comp)) {
        weightedSat += (SATURATION_FLOW[vclass] ?? 1800) * count;
      }
      satFlow = weightedSat / totalVeh;
    }

    const demand = (density / 100) * 20 * 3600 / 100;
    yValues.push(satFlow > 0 ? demand / satFlow : 0);
  }

  const Y = yValues.reduce((a, b) => a + b, 0);
  const cOpt =
    Y < 0.95 ? Math.max(60, Math.min(180, (1.5 * lostTime + 5) / (1 - Y))) : 180;

  const availableGreen = cOpt - lostTime;
  const greenTimes = yValues.map((y) =>
    Math.round(Y > 0 ? Math.max(minGreen, (y / Y) * availableGreen) : availableGreen / 3)
  );

  return {
    cycle_length: Math.round(cOpt),
    green_times: greenTimes,
    total_critical_ratio: Math.round(Y * 1000) / 1000,
    lost_time: lostTime,
  };
}
