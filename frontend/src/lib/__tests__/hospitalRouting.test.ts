import { describe, it, expect } from 'vitest';
import { filterEligibleHospitals, selectOptimalHospital } from '../hospitalRouting';
import { SEED_HOSPITALS } from '../seedData';
import type { HospitalRecord } from '../../types/domain';

describe('Hospital Routing (Travel-Time, ED/Bed Filter, Re-Routing)', () => {
  it('excludes hospitals without ED, without matching specialty, or with 0 beds', () => {
    const hospitals: HospitalRecord[] = [
      { ...SEED_HOSPITALS[0], id: 'H-NO-ED', hasED: false, availableEmergencyBeds: 10 },
      { ...SEED_HOSPITALS[1], id: 'H-FULL', hasED: true, availableEmergencyBeds: 0 },
      { ...SEED_HOSPITALS[2], id: 'H-NO-BURN', hasED: true, availableEmergencyBeds: 5, specialties: ['cardiac'] },
      { ...SEED_HOSPITALS[3], id: 'H-GOOD', hasED: true, availableEmergencyBeds: 4, specialties: ['burn', 'trauma'] },
    ];
    const eligible = filterEligibleHospitals(hospitals, 'burn');
    expect(eligible.map((h) => h.id)).toEqual(['H-GOOD']);
  });

  it('picks hospital by fastest travel time, NOT straight-line distance', async () => {
    const nearSlow: HospitalRecord = {
      ...SEED_HOSPITALS[1],
      id: 'H-NEAR-SLOW',
      name: 'Congested Nearby Hospital',
      latitude: 28.632,
      longitude: 77.216,
      availableEmergencyBeds: 5,
    };
    const farFast: HospitalRecord = {
      ...SEED_HOSPITALS[0],
      id: 'H-FAR-FAST',
      name: 'Expressway Fast Hospital',
      latitude: 28.567,
      longitude: 77.21,
      availableEmergencyBeds: 10,
    };

    const result = await selectOptimalHospital({
      fromLat: 28.6315,
      fromLng: 77.2167,
      hospitals: [nearSlow, farFast],
      medicalNeed: 'cardiac',
      customTravelTimeEstimator: async (h) => ({
        hospital: h,
        travelTimeSec: h.id === 'H-FAR-FAST' ? 240 : 620,
        distanceM: h.id === 'H-FAR-FAST' ? 4500 : 1100,
        routeCoords: [
          [28.6315, 77.2167],
          [h.latitude, h.longitude],
        ],
        nextTurn: 'Continue on expressway',
        source: 'osrm',
      }),
    });

    expect(result.selected?.hospital.id).toBe('H-FAR-FAST');
    expect(result.selected?.travelTimeSec).toBe(240);
  });

  it('re-routes with a plain-language reason when the assigned hospital becomes full', async () => {
    const updatedHospitals = SEED_HOSPITALS.map((h) =>
      h.id === 'HOS-002' ? { ...h, availableEmergencyBeds: 0, emergency_available: false } : h
    );

    const res = await selectOptimalHospital({
      fromLat: 28.6315,
      fromLng: 77.2167,
      hospitals: updatedHospitals,
      medicalNeed: 'cardiac',
      previousHospitalId: 'HOS-002',
      skipNetwork: true,
    });

    expect(res.selected).not.toBeNull();
    expect(res.selected?.hospital.id).not.toBe('HOS-002');
    expect(res.rerouteReason).toContain('full');
    expect(res.rerouteReason).toContain(res.selected!.hospital.name);
  });
});
