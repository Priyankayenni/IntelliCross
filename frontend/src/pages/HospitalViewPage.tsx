import React, { useMemo } from 'react';
import {
  Building2,
  Ambulance,
  Plus,
  Minus,
  CheckCircle2,
  ShieldCheck,
  ShieldAlert,
  Clock,
  Lock,
} from 'lucide-react';
import { updateHospitalBeds, upsertDocument } from '../services/trafficService';
import type { ActiveVehicleRecord, HospitalRecord, IncidentRecord } from '../types/domain';

interface HospitalViewPageProps {
  /** Strictly ONLY this hospital's own record */
  hospital: HospitalRecord | null;
  /** Strictly ONLY vehicles explicitly routed to this hospital */
  incomingVehicles: ActiveVehicleRecord[];
  /** Strictly ONLY incidents linked to this hospital */
  incidents: IncidentRecord[];
}

export default function HospitalViewPage({
  hospital,
  incomingVehicles,
  incidents,
}: HospitalViewPageProps) {
  const enRoute = useMemo(
    () =>
      incomingVehicles
        .filter((v) => v.status !== 'arrived')
        .sort((a, b) => a.etaSec - b.etaSec),
    [incomingVehicles]
  );

  const arrived = useMemo(
    () => incomingVehicles.filter((v) => v.status === 'arrived'),
    [incomingVehicles]
  );

  const handleConfirmArrival = async (vehicle: ActiveVehicleRecord) => {
    const nowIso = new Date().toISOString();
    await upsertDocument('vehicles', {
      ...vehicle,
      status: 'arrived',
      etaSec: 0,
      distanceRemainingM: 0,
      updatedAt: nowIso,
    });

    const inc = incidents.find((i) => i.vehicleId === vehicle.id);
    if (inc) {
      await upsertDocument('incidents', {
        ...inc,
        status: 'resolved',
        resolvedAt: nowIso,
        timeline: [
          ...inc.timeline,
          {
            at: nowIso,
            actorRole: 'hospital',
            event: 'Arrival Confirmed by Hospital Staff',
            detail: `${vehicle.callSign} arrived at ${hospital?.name ?? 'Hospital'} Emergency Department.`,
          },
        ],
      });
    }
  };

  if (!hospital) {
    return (
      <div className="ic-card rounded-2xl p-8 text-center text-slate-500 max-w-2xl mx-auto">
        No hospital assigned to your station yet.
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Hospital Header (Scoped strictly to own hospital — zero other hospitals exposed) */}
      <div className="ic-card rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wide">
              Hospital Emergency Department Portal · Own Hospital Only
            </p>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2 mt-1">
              <Building2 className="w-6 h-6 text-red-600" />
              <span>{hospital.name}</span>
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {hospital.address} · Phone: {hospital.phone}
            </p>
          </div>

          {/* Read-only Verification Badge (ONLY Admin can verify hospitals to preserve integrity!) */}
          <div
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border ${
              hospital.verified
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200'
            }`}
          >
            {hospital.verified ? (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>Verified by Admin</span>
              </>
            ) : (
              <>
                <ShieldAlert className="w-4 h-4" />
                <span>Pending Admin Verification</span>
              </>
            )}
          </div>
        </div>

        {/* Own Bed Count Control */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 space-y-3">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Update Your Available Emergency Beds
            </p>
            <div className="flex items-center justify-between gap-4">
              <button
                type="button"
                aria-label="Decrease emergency beds"
                onClick={() => updateHospitalBeds(hospital.id, hospital.availableEmergencyBeds - 1)}
                className="touch-target w-14 h-14 rounded-2xl bg-red-50 dark:bg-red-500/20 border border-red-200 dark:border-red-500/40 text-red-600 dark:text-red-300 flex items-center justify-center hover:bg-red-100"
              >
                <Minus className="w-6 h-6" />
              </button>
              <div className="text-center">
                <p
                  className={`text-4xl font-extrabold font-mono ${
                    hospital.availableEmergencyBeds > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {hospital.availableEmergencyBeds}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {hospital.availableEmergencyBeds === 0
                    ? 'FULL — Control Room will route new ambulances elsewhere'
                    : 'Emergency beds ready'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Increase emergency beds"
                onClick={() => updateHospitalBeds(hospital.id, hospital.availableEmergencyBeds + 1)}
                className="touch-target w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-500/20 border border-emerald-200 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 flex items-center justify-center hover:bg-emerald-100"
              >
                <Plus className="w-6 h-6" />
              </button>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 flex flex-col justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Registered Emergency Capabilities
              </p>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {hospital.specialties.map((s) => (
                  <span
                    key={s}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 capitalize"
                  >
                    {s.replace('_', ' ')}
                  </span>
                ))}
              </div>
            </div>
            <p className="text-xs text-slate-400 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              Other hospitals, signals, and AI training data are hidden from Hospital Staff for data integrity.
            </p>
          </div>
        </div>
      </div>

      {/* Incoming Emergency Vehicles Routed to THIS Hospital Only */}
      <div className="ic-card rounded-2xl p-6 space-y-4">
        <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Ambulance className="w-5 h-5 text-red-600" />
          <span>Incoming Ambulances to {hospital.name} ({enRoute.length})</span>
        </h3>
        {enRoute.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No incoming emergency vehicles routed to your Emergency Department right now.
          </p>
        ) : (
          <div className="space-y-3">
            {enRoute.map((v) => (
              <div
                key={v.id}
                className="p-4 rounded-2xl bg-red-50/70 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-lg text-slate-900 dark:text-white">
                      {v.callSign}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-600 text-white">
                      Severity {v.severity}/5
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-indigo-700 dark:text-indigo-300 capitalize">
                      Need: {v.medicalNeed.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2 font-mono">
                    <Clock className="w-4 h-4 text-emerald-600" />
                    <span>
                      ETA: {Math.max(1, Math.ceil(v.etaSec / 60))} min (
                      {(v.distanceRemainingM / 1000).toFixed(1)} km away)
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleConfirmArrival(v)}
                  className="touch-target inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-500 shrink-0"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  <span>Confirm Arrival</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {arrived.length > 0 && (
        <div className="ic-card rounded-2xl p-5 space-y-3">
          <h4 className="font-bold text-emerald-700 dark:text-emerald-300 text-sm">
            Confirmed Arrivals ({arrived.length})
          </h4>
          <div className="flex flex-wrap gap-2">
            {arrived.map((v) => (
              <span
                key={v.id}
                className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200 text-xs font-mono"
              >
                ✓ {v.callSign} ({v.medicalNeed.replace('_', ' ')})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
