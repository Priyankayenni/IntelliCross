/**
 * IntelliCross Admin Multi-Vehicle Simulator
 * ==========================================
 * Spawns 3 to 5 moving emergency vehicles simultaneously, each with its own
 * medical need, severity, priority score, real travel-time hospital route,
 * atomic bed reservation, and conflict-free simulated green wave.
 *
 * Strictly Admin-only. Never controls real traffic signals.
 */

import {
  computeVehiclePriorityScore,
  resolveSignalContention,
  sortVehiclesByPriority,
} from './corridorManager';
import { selectOptimalHospital } from './hospitalRouting';
import { reserveHospitalBed, upsertDocument } from '../services/trafficService';
import type {
  ActiveVehicleRecord,
  AlertRecord,
  HospitalRecord,
  IncidentRecord,
  MedicalNeed,
  SignalNodeRecord,
} from '../types/domain';

interface VehicleTemplate {
  callSign: string;
  vehicleType: 'ambulance' | 'fire_truck' | 'police' | 'other_emergency';
  severity: 1 | 2 | 3 | 4 | 5;
  medicalNeed: MedicalNeed;
  startLat: number;
  startLng: number;
  lane: number;
  currentNodeId: string;
  speedKmph: number;
}

const TEMPLATES: VehicleTemplate[] = [
  {
    callSign: '108-AMB-101',
    vehicleType: 'ambulance',
    severity: 5,
    medicalNeed: 'cardiac',
    startLat: 28.6312,
    startLng: 77.2165,
    lane: 1,
    currentNodeId: 'Node-CP01',
    speedKmph: 46,
  },
  {
    callSign: '108-AMB-204',
    vehicleType: 'ambulance',
    severity: 4,
    medicalNeed: 'trauma',
    startLat: 28.6275,
    startLng: 77.2128,
    lane: 0,
    currentNodeId: 'Node-CP02',
    speedKmph: 42,
  },
  {
    callSign: 'FIRE-DL-09',
    vehicleType: 'fire_truck',
    severity: 4,
    medicalNeed: 'burn',
    startLat: 28.6225,
    startLng: 77.2102,
    lane: 2,
    currentNodeId: 'Node-CP03',
    speedKmph: 38,
  },
  {
    callSign: 'PCR-112-07',
    vehicleType: 'police',
    severity: 3,
    medicalNeed: 'general_emergency',
    startLat: 28.6301,
    startLng: 77.2152,
    lane: 1,
    currentNodeId: 'Node-CP01',
    speedKmph: 50,
  },
  {
    callSign: '108-AMB-312',
    vehicleType: 'ambulance',
    severity: 5,
    medicalNeed: 'pediatric',
    startLat: 28.6248,
    startLng: 77.211,
    lane: 0,
    currentNodeId: 'Node-CP02',
    speedKmph: 44,
  },
];

/**
 * Spawn `count` (3..5) simultaneous emergency vehicles, each routed to the fastest
 * eligible hospital with atomic bed decrement so one hospital is never overloaded.
 */
export async function spawnSimulatedFleet(
  count: 3 | 4 | 5,
  hospitals: HospitalRecord[],
  signals: SignalNodeRecord[]
): Promise<ActiveVehicleRecord[]> {
  const clamped = Math.max(3, Math.min(5, count));
  const chosen = TEMPLATES.slice(0, clamped);
  // Keep working copy of beds so each vehicle accounts for prior reservations immediately
  const workingHospitals: HospitalRecord[] = hospitals.map((h) => ({ ...h }));
  const spawned: ActiveVehicleRecord[] = [];
  const nowIso = new Date().toISOString();

  for (let i = 0; i < chosen.length; i++) {
    const tpl = chosen[i];
    const selection = await selectOptimalHospital({
      fromLat: tpl.startLat,
      fromLng: tpl.startLng,
      hospitals: workingHospitals,
      medicalNeed: tpl.medicalNeed,
      skipNetwork: false,
    });

    const assignedHospital = selection.selected?.hospital ?? null;
    if (assignedHospital) {
      const reserved = await reserveHospitalBed(assignedHospital.id);
      if (reserved.success) {
        const localH = workingHospitals.find((h) => h.id === assignedHospital!.id);
        if (localH) {
          localH.availableEmergencyBeds = reserved.remainingBeds;
          localH.emergency_available = reserved.remainingBeds > 0;
        }
      }
    }

    const etaSec = selection.selected?.travelTimeSec ?? 240;
    const distanceM = selection.selected?.distanceM ?? 2200;
    const vehicleId = `SIM-EV-${i + 1}-${Date.now().toString(36).slice(-4)}`;

    const vehicle: ActiveVehicleRecord = {
      id: vehicleId,
      callSign: tpl.callSign,
      vehicleType: tpl.vehicleType,
      severity: tpl.severity,
      priorityScore: computeVehiclePriorityScore({
        vehicleType: tpl.vehicleType,
        severity: tpl.severity,
        etaSec,
      }),
      medicalNeed: tpl.medicalNeed,
      status: 'en_route',
      latitude: tpl.startLat,
      longitude: tpl.startLng,
      speedKmph: tpl.speedKmph,
      lane: tpl.lane,
      currentNodeId: tpl.currentNodeId,
      distanceToNodeM: 220 + i * 70,
      corridorId: 'corridor-cp-ring',
      assignedHospitalId: assignedHospital?.id ?? null,
      assignedHospitalName: assignedHospital?.name ?? 'Unassigned',
      routeCoords: selection.selected?.routeCoords ?? [[tpl.startLat, tpl.startLng]],
      etaSec,
      distanceRemainingM: distanceM,
      nextTurn: selection.selected?.nextTurn ?? 'Proceed along Connaught Place corridor',
      rerouteReason: null,
      isSimulated: true,
      updatedAt: nowIso,
    };

    await upsertDocument('vehicles', vehicle);
    spawned.push(vehicle);

    const incident: IncidentRecord = {
      id: `inc-${vehicleId}`,
      vehicleId,
      hospitalId: assignedHospital?.id ?? null,
      title: `${tpl.callSign} (${tpl.medicalNeed.replace('_', ' ')}) -> ${assignedHospital?.name ?? 'Pending Hospital'}`,
      status: 'active',
      timeline: [
        {
          at: nowIso,
          actorRole: 'admin',
          event: 'Simulated Vehicle Spawned',
          detail: selection.plainReason,
        },
      ],
      createdAt: nowIso,
    };
    await upsertDocument('incidents', incident);
  }

  // Resolve signal contention cleanly across all nodes
  const prioritized = sortVehiclesByPriority(spawned);
  for (const sig of signals) {
    const approaching = prioritized.filter((v) => v.currentNodeId === sig.node_id);
    if (approaching.length > 0) {
      const res = resolveSignalContention(sig, approaching);
      await upsertDocument('signals', {
        ...sig,
        signal_states: res.signalStates,
        active_green_lane: res.winningLane,
        preemptedByVehicleId: res.winningVehicleId,
        last_update_ts: Date.now() / 1000,
      });
    }
  }

  const alert: AlertRecord = {
    id: `alert-sim-${Date.now()}`,
    vehicleId: prioritized[0]?.id ?? null,
    type: 'emergency',
    severity: 'warning',
    confidenceTier: 'high',
    title: `Admin Simulator: ${clamped} Moving Emergency Vehicles Active`,
    plainReason: `Spawned ${clamped} simulated vehicles with independent hospital routes and priority-ordered simulated signals. Prototype, not for real traffic control.`,
    status: 'open',
    source: 'simulator',
    createdAt: nowIso,
  };
  await upsertDocument('alerts', alert);

  return spawned;
}

/**
 * Advance all active simulated vehicles by `dtSec` along their assigned routes,
 * automatically re-routing any vehicle whose hospital became full.
 */
export async function stepSimulatedVehicles(
  vehicles: ActiveVehicleRecord[],
  hospitals: HospitalRecord[],
  signals: SignalNodeRecord[],
  dtSec = 2.0
): Promise<void> {
  const active = vehicles.filter((v) => v.isSimulated && (v.status === 'en_route' || v.status === 'active'));
  const nowIso = new Date().toISOString();

  for (const v of active) {
    let nextV = { ...v };
    const assigned = hospitals.find((h) => h.id === v.assignedHospitalId);

    // Auto re-route if assigned hospital became full before arrival
    if (assigned && assigned.availableEmergencyBeds <= 0 && v.etaSec > 25) {
      const reroute = await selectOptimalHospital({
        fromLat: v.latitude,
        fromLng: v.longitude,
        hospitals,
        medicalNeed: v.medicalNeed,
        previousHospitalId: assigned.id,
        skipNetwork: true,
      });
      if (reroute.selected) {
        await reserveHospitalBed(reroute.selected.hospital.id);
        nextV = {
          ...nextV,
          assignedHospitalId: reroute.selected.hospital.id,
          assignedHospitalName: reroute.selected.hospital.name,
          routeCoords: reroute.selected.routeCoords,
          etaSec: reroute.selected.travelTimeSec,
          distanceRemainingM: reroute.selected.distanceM,
          nextTurn: reroute.selected.nextTurn,
          rerouteReason: reroute.rerouteReason,
        };
        await upsertDocument('alerts', {
          id: `alert-reroute-${v.id}-${Date.now()}`,
          vehicleId: v.id,
          type: 'reroute',
          severity: 'warning',
          confidenceTier: 'high',
          title: `Re-routed ${v.callSign} to ${reroute.selected.hospital.name}`,
          plainReason: reroute.rerouteReason || reroute.plainReason,
          status: 'open',
          source: 'routing',
          createdAt: nowIso,
        });
      }
    }

    // Move along route toward target hospital
    const speedMps = Math.max(5, nextV.speedKmph / 3.6);
    const stepDistM = speedMps * dtSec;
    const remainingM = Math.max(0, nextV.distanceRemainingM - stepDistM);
    const remainingEta = Math.max(0, Math.round(nextV.etaSec - dtSec));

    const targetCoord =
      nextV.routeCoords.length > 0
        ? nextV.routeCoords[nextV.routeCoords.length - 1]
        : [nextV.latitude, nextV.longitude];

    const fraction = nextV.distanceRemainingM > 0 ? Math.min(1, stepDistM / nextV.distanceRemainingM) : 1;
    const nextLat = nextV.latitude + (targetCoord[0] - nextV.latitude) * fraction;
    const nextLng = nextV.longitude + (targetCoord[1] - nextV.longitude) * fraction;

    // Cycle current node forward as distanceToNode shrinks
    let nextDistToNode = nextV.distanceToNodeM - stepDistM;
    let nextNodeId = nextV.currentNodeId;
    if (nextDistToNode <= 0 && signals.length > 0) {
      const idx = signals.findIndex((s) => s.node_id === nextV.currentNodeId);
      const nextSig = signals[(idx + 1) % signals.length];
      nextNodeId = nextSig.node_id;
      nextDistToNode = Math.max(200, nextSig.distance_from_prev_m || 600);
    }

    const arrived = remainingM <= 25 || remainingEta <= 0;
    const updated: ActiveVehicleRecord = {
      ...nextV,
      latitude: nextLat,
      longitude: nextLng,
      distanceRemainingM: Math.round(remainingM),
      etaSec: remainingEta,
      distanceToNodeM: Math.round(Math.max(0, nextDistToNode)),
      currentNodeId: nextNodeId,
      status: arrived ? 'arrived' : 'en_route',
      priorityScore: computeVehiclePriorityScore({
        vehicleType: nextV.vehicleType,
        severity: nextV.severity,
        etaSec: remainingEta,
      }),
      updatedAt: nowIso,
    };

    await upsertDocument('vehicles', updated);
  }
}
