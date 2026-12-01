import React, { useMemo, useState } from 'react';
import {
  Navigation,
  Clock,
  Hospital,
  TrafficCone,
  AlertTriangle,
  PhoneCall,
  CheckCircle2,
  ShieldCheck,
  Radio,
} from 'lucide-react';
import { MapContainer, TileLayer, Marker, Polyline, Popup } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { upsertDocument } from '../services/trafficService';
import type {
  ActiveVehicleRecord,
  AlertRecord,
  ContactLogRecord,
  HospitalRecord,
  SignalNodeRecord,
} from '../types/domain';

interface DriverViewPageProps {
  /** Strictly ONLY this driver's own vehicle (no fleet access) */
  vehicle: ActiveVehicleRecord | null;
  /** Strictly ONLY the hospital assigned to this driver's route (name & address only) */
  assignedHospital: Pick<HospitalRecord, 'id' | 'name' | 'address' | 'latitude' | 'longitude' | 'phone'> | null;
  /** Read-only simulated signals ahead along the driver's corridor */
  signals: SignalNodeRecord[];
  theme?: 'light' | 'dark';
}

const createDriverIcon = (type: string) => {
  const emoji = type === 'fire_truck' ? '🚒' : type === 'police' ? '🚓' : '🚑';
  return L.divIcon({
    html: `<div style="width:38px;height:38px;border-radius:50%;background:#4f46e5;border:3px solid #fff;box-shadow:0 4px 16px rgba(79,70,229,0.45);display:flex;align-items:center;justify-content:center;font-size:18px;">${emoji}</div>`,
    className: '',
    iconSize: [38, 38],
    iconAnchor: [19, 19],
  });
};

const createTargetHospitalIcon = () =>
  L.divIcon({
    html: `<div style="width:32px;height:32px;border-radius:50%;background:#dc2626;border:3px solid #fff;box-shadow:0 3px 12px rgba(220,38,38,0.4);display:flex;align-items:center;justify-content:center;font-size:15px;">🏥</div>`,
    className: '',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });

export default function DriverViewPage({
  vehicle,
  assignedHospital,
  signals,
  theme = 'light',
}: DriverViewPageProps) {
  const [requestReason, setRequestReason] = useState<string>('Road blocked ahead — need alternate route');
  const [requestSent, setRequestSent] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const tileUrl =
    theme === 'dark'
      ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
      : 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';

  const mapCenter = useMemo<[number, number]>(() => {
    if (vehicle) return [vehicle.latitude, vehicle.longitude];
    return [28.6279, 77.2124];
  }, [vehicle]);

  // Driver NEVER mutates routes, vehicles, or hospital beds directly.
  // Instead, driver submits a request to the Control Room Operator for call/re-routing.
  const handleRequestControlRoom = async () => {
    if (!vehicle) return;
    setSending(true);
    const nowIso = new Date().toISOString();

    await upsertDocument<ContactLogRecord>('contactLogs', {
      id: `clog-drv-${Date.now()}`,
      vehicleId: vehicle.id,
      action: 'hospital_notify',
      role: 'driver',
      notes: `Control Room Call / Route Request from ${vehicle.callSign}: ${requestReason}`,
      createdAt: nowIso,
    });

    await upsertDocument<AlertRecord>('alerts', {
      id: `alert-drv-req-${Date.now()}`,
      vehicleId: vehicle.id,
      type: 'reroute',
      severity: 'warning',
      confidenceTier: 'high',
      title: `Driver Request (${vehicle.callSign}): Control Room Call / Re-route`,
      plainReason: `${vehicle.callSign} requested Control Room assistance: "${requestReason}". Please call driver or assign an alternate route.`,
      status: 'open',
      source: 'routing',
      createdAt: nowIso,
    });

    setRequestSent(
      `Control Room notified at ${new Date().toLocaleTimeString()}. An Operator will re-route your navigation or call you back.`
    );
    setSending(false);
  };

  if (!vehicle) {
    return (
      <div className="ic-card rounded-2xl p-8 text-center space-y-3 max-w-2xl mx-auto">
        <Navigation className="w-12 h-12 text-slate-400 mx-auto" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">
          No Active Dispatch Assigned to Your Unit
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          When the Control Room assigns an emergency route to your vehicle, turn-by-turn navigation will appear here automatically.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Driver Unit Header (Locked strictly to own vehicle — zero fleet visibility) */}
      <div className="ic-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-500/20 flex items-center justify-center text-2xl shrink-0">
            {vehicle.vehicleType === 'fire_truck'
              ? '🚒'
              : vehicle.vehicleType === 'police'
              ? '🚓'
              : '🚑'}
          </div>
          <div>
            <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 uppercase tracking-wide">
              Driver Navigation · Your Vehicle Only
            </p>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">{vehicle.callSign}</h2>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          Read-Only Route · Managed by Control Room
        </span>
      </div>

      {/* Re-route Notification from Control Room */}
      {vehicle.rerouteReason && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-500/40 flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm text-amber-900 dark:text-amber-200">
              Route Updated by Control Room
            </p>
            <p className="text-sm text-amber-800 dark:text-slate-200 mt-0.5">
              {vehicle.rerouteReason}
            </p>
          </div>
        </div>
      )}

      {/* Main Navigation Split: Turn-by-Turn & ETA (Left) + Own-Vehicle Map (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-5">
          {/* Big Panic-Proof Next Turn Card */}
          <div className="ic-card rounded-2xl p-6 border-l-4 border-l-indigo-600 space-y-4">
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
              <Navigation className="w-5 h-5" />
              <span className="text-xs font-bold uppercase tracking-wider">Next Turn</span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white leading-snug">
              {vehicle.nextTurn}
            </p>

            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70">
                <p className="text-xs text-slate-500 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-emerald-600" /> Estimated Arrival
                </p>
                <p className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                  {vehicle.status === 'arrived'
                    ? 'ARRIVED'
                    : `${Math.max(1, Math.ceil(vehicle.etaSec / 60))} min`}
                </p>
                <p className="text-xs text-slate-400 font-mono">
                  {(vehicle.distanceRemainingM / 1000).toFixed(1)} km left
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70">
                <p className="text-xs text-slate-500 flex items-center gap-1">
                  <Hospital className="w-3.5 h-3.5 text-red-600" /> Destination
                </p>
                <p className="text-sm font-bold text-slate-900 dark:text-white mt-1 leading-snug">
                  {assignedHospital?.name ?? vehicle.assignedHospitalName ?? 'Assigned by Control Room'}
                </p>
                <p className="text-xs text-slate-400 mt-0.5 line-clamp-2">
                  {assignedHospital?.address ?? ''}
                </p>
              </div>
            </div>
          </div>

          {/* Request Control Room Call / Re-route (Does NOT manipulate fleet or hospital data) */}
          <div className="ic-card rounded-2xl p-5 space-y-3.5">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Radio className="w-5 h-5 text-red-600" />
              <span>Request Control Room Call / Route Help</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Need a new route or road-block help? Notify the Control Room Operator — they will re-route you safely.
            </p>
            <select
              aria-label="Reason for Control Room call"
              value={requestReason}
              onChange={(e) => setRequestReason(e.target.value)}
              className="touch-target w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            >
              <option value="Road blocked ahead — need alternate route">
                Road blocked ahead — need alternate route
              </option>
              <option value="Heavy traffic jam — request Control Room callback">
                Heavy traffic jam — request Control Room callback
              </option>
              <option value="Patient condition escalated — need specialist hospital">
                Patient condition escalated — need specialist hospital
              </option>
            </select>
            <button
              type="button"
              disabled={sending}
              onClick={handleRequestControlRoom}
              className="touch-target w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm transition-colors disabled:opacity-60"
            >
              <PhoneCall className="w-4 h-4" />
              <span>{sending ? 'Sending Request...' : 'Request Control Room Call & Route Update'}</span>
            </button>

            {requestSent && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{requestSent}</span>
              </div>
            )}
          </div>
        </div>

        {/* Own-Vehicle Route Map ONLY (No other fleet vehicles, no other hospitals) */}
        <div className="lg:col-span-7 ic-card rounded-2xl overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Your Route Map</h3>
            <span className="text-xs text-slate-400">Private to {vehicle.callSign}</span>
          </div>
          <div className="h-[360px] relative isolate z-0 flex-1">
            <MapContainer
              center={mapCenter}
              zoom={14}
              scrollWheelZoom={true}
              className="w-full h-full"
              style={{ zIndex: 1 }}
            >
              <TileLayer
                key={theme}
                attribution='&copy; OpenStreetMap &copy; CARTO'
                url={tileUrl}
                subdomains="abcd"
                maxZoom={19}
              />
              {vehicle.routeCoords.length >= 2 && (
                <Polyline
                  positions={vehicle.routeCoords}
                  pathOptions={{ color: '#dc2626', weight: 5, opacity: 0.9 }}
                />
              )}
              <Marker
                position={[vehicle.latitude, vehicle.longitude]}
                icon={createDriverIcon(vehicle.vehicleType)}
              >
                <Popup>Your Vehicle: {vehicle.callSign}</Popup>
              </Marker>
              {assignedHospital && (
                <Marker
                  position={[assignedHospital.latitude, assignedHospital.longitude]}
                  icon={createTargetHospitalIcon()}
                >
                  <Popup>{assignedHospital.name}</Popup>
                </Marker>
              )}
            </MapContainer>
          </div>
        </div>
      </div>

      {/* Simulated Signals Ahead (Read-Only for Driver's Lane) */}
      <div className="ic-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <TrafficCone className="w-5 h-5 text-emerald-600" />
            <span>Signals Ahead on Your Lane (Simulated · Read-Only)</span>
          </h3>
          <span className="text-xs text-amber-700 dark:text-amber-300 font-medium">
            Prototype, not for real traffic control
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {signals.map((sig) => {
            const state = sig.signal_states?.[vehicle.lane] ?? 'RED';
            return (
              <div
                key={sig.id}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                    {sig.name}
                  </p>
                  <p className="text-xs text-slate-400 font-mono">Lane {vehicle.lane + 1}</p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-mono font-bold ${
                    state === 'GREEN'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : state === 'YELLOW'
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                      : 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300'
                  }`}
                >
                  {state}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
