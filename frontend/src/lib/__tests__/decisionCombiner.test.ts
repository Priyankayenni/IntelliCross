import { describe, it, expect } from 'vitest';
import { combineDetectionSignals } from '../decisionCombiner';

describe('Decision Combiner (Camera + Lights + Siren)', () => {
  it('camera high -> alert and auto-route', () => {
    const res = combineDetectionSignals({
      cameraDetected: true,
      cameraConfidenceTier: 'high',
      cameraConfidence: 0.91,
      vehicleType: 'ambulance',
      flashingLightsDetected: false,
      sirenDetected: false,
    });
    expect(res.action).toBe('auto_alert_and_route');
    expect(res.effectiveTier).toBe('high');
    expect(res.shouldAutoRoute).toBe(true);
    expect(res.plainReason.toLowerCase()).toContain('ambulance');
  });

  it('camera medium alone -> asks operator to confirm', () => {
    const res = combineDetectionSignals({
      cameraDetected: true,
      cameraConfidenceTier: 'medium',
      cameraConfidence: 0.58,
      vehicleType: 'ambulance',
      flashingLightsDetected: false,
      sirenDetected: false,
    });
    expect(res.action).toBe('operator_confirm');
    expect(res.requiresOperatorConfirm).toBe(true);
    expect(res.shouldAutoRoute).toBe(false);
  });

  it('camera medium + siren -> upgrades to high and auto-routes', () => {
    const res = combineDetectionSignals({
      cameraDetected: true,
      cameraConfidenceTier: 'medium',
      cameraConfidence: 0.55,
      vehicleType: 'fire_truck',
      flashingLightsDetected: false,
      sirenDetected: true,
      sirenConfidence: 0.82,
    });
    expect(res.action).toBe('auto_alert_and_route');
    expect(res.effectiveTier).toBe('high');
    expect(res.shouldAutoRoute).toBe(true);
  });

  it('camera + flashing lights + siren -> upgrades to high even if camera tier is low', () => {
    const res = combineDetectionSignals({
      cameraDetected: true,
      cameraConfidenceTier: 'low',
      cameraConfidence: 0.35,
      vehicleType: 'police',
      flashingLightsDetected: true,
      sirenDetected: true,
      sirenConfidence: 0.85,
    });
    expect(res.action).toBe('auto_alert_and_route');
    expect(res.effectiveTier).toBe('high');
  });

  it('siren only -> warning ("Siren heard, vehicle not seen"), never full emergency action', () => {
    const res = combineDetectionSignals({
      cameraDetected: false,
      cameraConfidenceTier: null,
      flashingLightsDetected: false,
      sirenDetected: true,
      sirenConfidence: 0.88,
    });
    expect(res.action).toBe('siren_warning_only');
    expect(res.shouldAutoRoute).toBe(false);
    expect(res.plainReason).toContain('Siren heard');
    expect(res.plainReason).toContain('vehicle not seen');
  });

  it('camera low and no siren -> log and queue for review', () => {
    const res = combineDetectionSignals({
      cameraDetected: true,
      cameraConfidenceTier: 'low',
      cameraConfidence: 0.31,
      vehicleType: 'ambulance',
      flashingLightsDetected: false,
      sirenDetected: false,
    });
    expect(res.action).toBe('log_for_review');
    expect(res.queueForReview).toBe(true);
    expect(res.shouldAlert).toBe(false);
  });
});
