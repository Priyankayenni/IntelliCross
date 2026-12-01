import React, { useEffect, useState } from 'react';
import {
  Ambulance,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Play,
  Pause,
  PlusCircle,
  Clock,
  Building2,
  ShieldCheck,
  ShieldAlert,
  Activity,
} from 'lucide-react';
import { sortVehiclesByPriority } from '../lib/corridorManager';
import { selectOptimalHospital } from '../lib/hospitalRouting';
import { spawnSimulatedFleet, stepSimulatedVehicles } from '../lib/multiVehicleSimulator';
import {
  reserveHospitalBed,
  updateDocument,
  updateHospitalBeds,
  upsertDocument,
} from '../services/trafficService';
import MapPanel from './MapPanel';
import type {
  ActiveVehicleRecord,
  AlertRecord,
  CorridorRecord,
  HospitalRecord,
  IncidentRecord,
  SignalNodeRecord,
  TelemetryPayload,
  UserRole,
} from '../types/domain';

interface OperatorOperationsPanelProps {
  role: UserRole;
  vehicles: ActiveVehicleRecord[];
  hospitals: HospitalRecord[];
  signals: SignalNodeRecord[];
  alerts: AlertRecord[];
  incidents: IncidentRecord[];
  nodeStatesMap: Record<string, SignalNodeRecord>;
  telemetry: TelemetryPayload | null;
  primaryCorridor?: CorridorRecord;
  avgHeatScore: number;
  theme: 'light' | 'dark';
}

export default function OperatorOperationsPanel({
  role,
  vehicles,
  hospitals,
  signals,
  alerts,
  incidents,
  nodeStatesMap,
  telemetry,
  primaryCorridor,
  avgHeatScore,
  theme,
}: OperatorOperationsPanelProps) {
  const [simRunning, setSimRunning] = useState(false);
  const [simCount, setSimCount] = useState<3 | 4 | 5>(4);
  const [simBusy, setSimBusy] = useState(false);
  const [bottomTab, setBottomTab] = useState<'vehicles' | 'timeline'>('vehicles');

  const sortedVehicles = sortVehiclesByPriority(vehicles);
  const activeVehicles = sortedVehicles.filter((v) => v.status !== 'arrived');
  const openAlerts = alerts.filter((a) => a.status === 'open');
  const totalEdBeds = hospitals.reduce((sum, h) => sum + (h.availableEmergencyBeds || 0), 0);
  const maxBeds = Math.max(1, ...hospitals.map((h) => h.availableEmergencyBeds || 0));
  const fastestEtaMin =
    activeVehicles.length > 0
      ? Math.max(1, Math.ceil(Math.min(...activeVehicles.map((v) => v.etaSec || 60)) / 60))
      : null;

  useEffect(() => {
    if (!simRunning) return;
    const interval = setInterval(() => {
      stepSimulatedVehicles(vehicles, hospitals, signals, 2.5);
    }, 2500);
    return () => clearInterval(interval);
  }, [simRunning, vehicles, hospitals, signals]);

  const handleSpawnFleet = async () => {
    setSimBusy(true);
    await spawnSimulatedFleet(simCount, hospitals, signals);
    setSimRunning(true);
    setSimBusy(false);
  };

  // Control Room Operator / Admin handles Driver Re-route requests safely
  const handleOperatorReroute = async (vehicleId: string, alertId?: string) => {
    const vehicle = vehicles.find((v) => v.id === vehicleId);
    if (!vehicle) return;
    const result = await selectOptimalHospital({
      fromLat: vehicle.latitude,
      fromLng: vehicle.longitude,
      hospitals,
      medicalNeed: vehicle.medicalNeed,
      previousHospitalId: vehicle.assignedHospitalId,
      blockedHospitalIds: vehicle.assignedHospitalId ? [vehicle.assignedHospitalId] : [],
    });
    if (!result.selected) return;
    await reserveHospitalBed(result.selected.hospital.id);
    await upsertDocument<ActiveVehicleRecord>('vehicles', {
      ...vehicle,
      assignedHospitalId: result.selected.hospital.id,
      assignedHospitalName: result.selected.hospital.name,
      routeCoords: result.selected.routeCoords,
      etaSec: result.selected.travelTimeSec,
      distanceRemainingM: result.selected.distanceM,
      nextTurn: result.selected.nextTurn,
      rerouteReason: result.rerouteReason || result.plainReason,
      updatedAt: new Date().toISOString(),
    });
    if (alertId) {
      await updateDocument<AlertRecord>('alerts', alertId, {
        status: 'resolved',
        handledBy: role,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Row 1: 4 Neat WunderUI KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="ic-card rounded-2xl p-5 flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-100 dark:border-red-500/30 flex items-center justify-center shrink-0">
            <Ambulance className="w-5 h-5 text-red-600 dark:text-red-400" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Active Vehicles
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                {activeVehicles.length} En Route
              </span>
            </div>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {sortedVehicles.length}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">Sorted automatically by urgency</p>
          </div>
        </div>

        <div className="ic-card rounded-2xl p-5 flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-100 dark:border-emerald-500/30 flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Emergency Beds
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                {hospitals.length} Hospitals
              </span>
            </div>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {totalEdBeds}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">Live beds across nearby EDs</p>
          </div>
        </div>

        <div className="ic-card rounded-2xl p-5 flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-100 dark:border-indigo-500/30 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Fastest ETA
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                Road Time
              </span>
            </div>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {fastestEtaMin !== null ? `${fastestEtaMin} min` : 'Standby'}
            </p>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              {activeVehicles[0]?.assignedHospitalName ?? 'Ready to route'}
            </p>
          </div>
        </div>

        <div className="ic-card rounded-2xl p-5 flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-100 dark:border-amber-500/30 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Open Alerts
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  openAlerts.length > 0
                    ? 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300'
                    : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {openAlerts.length > 0 ? 'Action Needed' : 'All Clear'}
              </span>
            </div>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {openAlerts.length}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">{signals.length} simulated signals synced</p>
          </div>
        </div>
      </div>

      {/* Optional Admin-Only Simulator Strip (Clean, single calm row) */}
      {role === 'admin' && (
        <div className="ic-card rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 border-l-4 border-l-indigo-500">
          <div className="flex items-center gap-3">
            <Activity className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Admin Multi-Vehicle Simulator
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Spawn 3–5 concurrent emergency vehicles to test priority signals &amp; automatic hospital re-routing.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Number of vehicles to simulate"
              value={simCount}
              onChange={(e) => setSimCount(Number(e.target.value) as 3 | 4 | 5)}
              className="touch-target px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold"
            >
              <option value={3}>3 Vehicles</option>
              <option value={4}>4 Vehicles</option>
              <option value={5}>5 Vehicles</option>
            </select>
            <button
              type="button"
              disabled={simBusy}
              onClick={handleSpawnFleet}
              className="touch-target inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors disabled:opacity-60"
            >
              <PlusCircle className="w-4 h-4" />
              <span>{simBusy ? 'Spawning...' : `Spawn ${simCount} Vehicles`}</span>
            </button>
            <button
              type="button"
              onClick={() => setSimRunning((r) => !r)}
              className="touch-target inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold text-xs hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              {simRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{simRunning ? 'Pause' : 'Resume'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Row 2: WunderUI 12-Col Asymmetric Split (8 Cols Map + 4 Cols Hospitals & Alerts Sidebar) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8">
          <MapPanel
            nodeStates={nodeStatesMap}
            evState={telemetry?.ev_state || {}}
            greenWave={telemetry?.green_wave || {}}
            corridorData={primaryCorridor || telemetry?.corridor || {}}
            heatScore={avgHeatScore}
            hospitals={hospitals}
            vehicles={sortedVehicles}
            theme={theme}
          />
        </div>

        {/* Right 4-Col Sidebar: Hospitals (WunderUI Impressions style) + Open Alerts */}
        <div className="lg:col-span-4 flex flex-col gap-6">
          {/* Hospitals & Bed Bars Card */}
          <div className="ic-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Nearby Hospitals
              </h3>
              <span className="text-xs font-medium text-slate-400">ED Beds Available</span>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Total Ready Beds</p>
              <p className="text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {totalEdBeds}
              </p>
            </div>
            <div className="space-y-3.5 pt-1">
              {hospitals.map((h) => {
                const beds = h.availableEmergencyBeds || 0;
                const pct = Math.min(100, Math.round((beds / maxBeds) * 100));
                return (
                  <div key={h.id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] shrink-0 ${
                            beds > 0
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600'
                              : 'bg-red-50 dark:bg-red-500/15 text-red-600'
                          }`}
                        >
                          {h.verified ? (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          ) : (
                            <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                          )}
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {h.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-semibold text-slate-600 dark:text-slate-300">
                          {beds} beds
                        </span>
                        {role === 'admin' && (
                          <button
                            type="button"
                            onClick={() => updateHospitalBeds(h.id, beds, !h.verified)}
                            className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-indigo-50"
                          >
                            {h.verified ? 'Verified ✓' : 'Verify'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          beds > 2 ? 'bg-slate-900 dark:bg-indigo-400' : beds > 0 ? 'bg-amber-500' : 'bg-red-500'
                        }`}
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Open Alerts Card */}
          <div className="ic-card rounded-2xl p-5 flex-1 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Alerts &amp; Decisions
              </h3>
              <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                {openAlerts.length} Open
              </span>
            </div>

            {openAlerts.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-6 text-slate-400 text-xs">
                <CheckCircle2 className="w-7 h-7 text-emerald-500 mb-2" />
                All alerts cleared. System listening normally.
              </div>
            ) : (
              <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                {openAlerts.slice(0, 5).map((a) => (
                  <div
                    key={a.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white text-xs leading-snug">
                        {a.title}
                      </span>
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 shrink-0">
                        {a.confidenceTier}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {a.plainReason}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {a.type === 'reroute' && a.vehicleId && (
                        <button
                          type="button"
                          onClick={() => handleOperatorReroute(a.vehicleId!, a.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500"
                        >
                          <span>Assign Alternate Route</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          updateDocument<AlertRecord>('alerts', a.id, {
                            status: 'confirmed',
                            handledBy: role,
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Confirm</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateDocument<AlertRecord>('alerts', a.id, {
                            status: 'dismissed',
                            handledBy: role,
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium hover:bg-slate-100"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Dismiss</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Row 3: WunderUI Full-Width Clean Structured Table Card (Vehicles / Incident Timeline Tabs) */}
      <div className="ic-card rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBottomTab('vehicles')}
              className={`px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors ${
                bottomTab === 'vehicles'
                  ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/30'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Active Emergency Vehicles ({sortedVehicles.length})
            </button>
            <button
              type="button"
              onClick={() => setBottomTab('timeline')}
              className={`px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors ${
                bottomTab === 'timeline'
                  ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/30'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Incident Timeline ({incidents.length})
            </button>
          </div>
          <span className="text-xs text-slate-400">
            Highest priority &amp; nearest ETA shown first
          </span>
        </div>

        {bottomTab === 'vehicles' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3.5 px-6 w-14">No.</th>
                  <th className="py-3.5 px-4">Vehicle</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Assigned Hospital</th>
                  <th className="py-3.5 px-4">ETA</th>
                  <th className="py-3.5 px-4">Medical Need</th>
                  <th className="py-3.5 px-6 text-right">Priority</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {sortedVehicles.map((v, idx) => (
                  <tr
                    key={v.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-4 px-6 font-mono text-xs text-slate-400">
                      {String(idx + 1).padStart(2, '0')}
                    </td>
                    <td className="py-4 px-4">
                      <div className="flex items-center gap-3">
                        <span className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 flex items-center justify-center text-base shrink-0">
                          {v.vehicleType === 'fire_truck'
                            ? '🚒'
                            : v.vehicleType === 'police'
                            ? '🚓'
                            : '🚑'}
                        </span>
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {v.callSign}
                          </p>
                          <p className="text-xs text-slate-400 capitalize">
                            {v.vehicleType.replace('_', ' ')} · Node {v.currentNodeId}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-4 px-4">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
                          v.status === 'arrived'
                            ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            v.status === 'arrived' ? 'bg-emerald-500' : 'bg-red-500'
                          }`}
                        />
                        {v.status === 'arrived' ? 'Arrived' : 'En Route'}
                      </span>
                    </td>
                    <td className="py-4 px-4">
                      <p className="font-medium text-slate-800 dark:text-slate-200">
                        {v.assignedHospitalName || 'Pending'}
                      </p>
                      {v.rerouteReason && (
                        <p className="text-xs text-amber-600 dark:text-amber-400 mt-0.5">
                          Re-routed: {v.rerouteReason}
                        </p>
                      )}
                    </td>
                    <td className="py-4 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {v.status === 'arrived'
                        ? 'Arrived'
                        : `${Math.max(1, Math.ceil(v.etaSec / 60))} min`}
                    </td>
                    <td className="py-4 px-4 capitalize text-slate-600 dark:text-slate-300">
                      {v.medicalNeed.replace('_', ' ')}
                    </td>
                    <td className="py-4 px-6 text-right">
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {v.priorityScore}
                      </span>
                      <span className="text-xs text-slate-400 ml-1">· S{v.severity}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-6 space-y-3">
            {incidents.length === 0 ? (
              <p className="text-sm text-slate-400">No incident logs recorded yet.</p>
            ) : (
              incidents.slice(0, 10).map((inc) => (
                <div
                  key={inc.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-semibold text-sm text-slate-900 dark:text-white">
                      {inc.title}
                    </p>
                    {inc.timeline.slice(-1).map((entry, idx) => (
                      <p key={idx} className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {new Date(entry.at).toLocaleTimeString()} ·{' '}
                        <strong className="text-slate-700 dark:text-slate-300">{entry.event}</strong> —{' '}
                        {entry.detail}
                      </p>
                    ))}
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold uppercase self-start sm:self-center ${
                      inc.status === 'resolved'
                        ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                    }`}
                  >
                    {inc.status}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
