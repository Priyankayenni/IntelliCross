/**
 * IntelliCross Multi-Modal Decision Combiner
 * ==========================================
 * Fuses camera vision detections, flashing-light clues, and on-device siren detections
 * into one clear action with a plain-language reason for every decision.
 *
 * Rules (exact source of truth):
 *   1. Camera high                              -> High: Alert & auto-route
 *   2. Camera + flashing lights + siren         -> High: Alert & auto-route
 *   3. Camera medium + siren                    -> High: Alert & auto-route
 *   4. Camera medium (no siren)                 -> Medium: Ask operator to confirm
 *   5. Siren only (no camera detection)         -> Warning: "Siren heard, vehicle not seen" (never full action)
 *   6. Camera low & no siren                    -> Low: Log & add to Data Studio review queue
 *   7. Nothing detected                         -> Standby
 */

import type { ConfidenceTier } from '../types/domain';

export interface CombinerInput {
  cameraDetected: boolean;
  cameraConfidenceTier: ConfidenceTier | null;
  cameraConfidence?: number;
  vehicleType?: string;
  flashingLightsDetected: boolean;
  sirenDetected: boolean;
  sirenConfidence?: number;
  isDemoMode?: boolean;
}

export type CombinedAction =
  | 'auto_alert_and_route'
  | 'operator_confirm'
  | 'siren_warning_only'
  | 'log_for_review'
  | 'standby';

export interface CombinedDecision {
  action: CombinedAction;
  effectiveTier: ConfidenceTier;
  shouldAlert: boolean;
  shouldAutoRoute: boolean;
  requiresOperatorConfirm: boolean;
  queueForReview: boolean;
  alertType: 'emergency' | 'confirm_needed' | 'siren_warning' | null;
  plainReason: string;
}

export function combineDetectionSignals(input: CombinerInput): CombinedDecision {
  const vLabel = (input.vehicleType || 'emergency vehicle').replace('_', ' ');
  const camPct =
    input.cameraConfidence !== undefined ? ` (${Math.round(input.cameraConfidence * 100)}%)` : '';
  const sirenPct =
    input.sirenConfidence !== undefined ? ` (${Math.round(input.sirenConfidence * 100)}%)` : '';

  // Case 1: No camera sighting
  if (!input.cameraDetected || input.cameraConfidenceTier === null) {
    if (input.sirenDetected) {
      return {
        action: 'siren_warning_only',
        effectiveTier: 'medium',
        shouldAlert: true,
        shouldAutoRoute: false,
        requiresOperatorConfirm: false,
        queueForReview: false,
        alertType: 'siren_warning',
        plainReason: `Siren heard${sirenPct}, vehicle not seen on camera. Showing warning only — not triggering a full emergency signal or route until visual confirmation.`,
      };
    }
    return {
      action: 'standby',
      effectiveTier: 'low',
      shouldAlert: false,
      shouldAutoRoute: false,
      requiresOperatorConfirm: false,
      queueForReview: false,
      alertType: null,
      plainReason: 'No emergency vehicle or siren detected. Normal monitoring active.',
    };
  }

  // Case 2: Camera + flashing lights + siren -> High
  if (input.flashingLightsDetected && input.sirenDetected) {
    return {
      action: input.isDemoMode ? 'operator_confirm' : 'auto_alert_and_route',
      effectiveTier: 'high',
      shouldAlert: true,
      shouldAutoRoute: !input.isDemoMode,
      requiresOperatorConfirm: Boolean(input.isDemoMode),
      queueForReview: false,
      alertType: input.isDemoMode ? 'confirm_needed' : 'emergency',
      plainReason: input.isDemoMode
        ? `Demo mode: saw ${vLabel}${camPct} with flashing lights and siren${sirenPct}. Operator confirm required until a real ONNX model is loaded.`
        : `High certainty: camera saw ${vLabel}${camPct} with flashing emergency lights AND siren heard${sirenPct}. Alerting and routing to nearest suitable hospital.`,
    };
  }

  // Case 3: Camera high -> Alert and route
  if (input.cameraConfidenceTier === 'high') {
    return {
      action: input.isDemoMode ? 'operator_confirm' : 'auto_alert_and_route',
      effectiveTier: 'high',
      shouldAlert: true,
      shouldAutoRoute: !input.isDemoMode,
      requiresOperatorConfirm: Boolean(input.isDemoMode),
      queueForReview: false,
      alertType: input.isDemoMode ? 'confirm_needed' : 'emergency',
      plainReason: input.isDemoMode
        ? `Demo mode: high optical match for ${vLabel}${camPct}. Confirm manually (real ONNX model not loaded).`
        : `High-confidence camera detection of ${vLabel}${camPct}. Alerting operator and assigning hospital route automatically.`,
    };
  }

  // Case 4: Camera medium + siren -> Upgraded to High
  if (input.cameraConfidenceTier === 'medium' && input.sirenDetected) {
    return {
      action: input.isDemoMode ? 'operator_confirm' : 'auto_alert_and_route',
      effectiveTier: 'high',
      shouldAlert: true,
      shouldAutoRoute: !input.isDemoMode,
      requiresOperatorConfirm: Boolean(input.isDemoMode),
      queueForReview: false,
      alertType: input.isDemoMode ? 'confirm_needed' : 'emergency',
      plainReason: input.isDemoMode
        ? `Demo mode: medium camera match for ${vLabel}${camPct} combined with siren${sirenPct}. Confirm manually.`
        : `Upgraded to High: medium camera detection of ${vLabel}${camPct} was confirmed by siren sound${sirenPct}. Alerting and routing now.`,
    };
  }

  // Case 5: Camera medium (no siren) -> Ask operator to confirm
  if (input.cameraConfidenceTier === 'medium') {
    return {
      action: 'operator_confirm',
      effectiveTier: 'medium',
      shouldAlert: true,
      shouldAutoRoute: false,
      requiresOperatorConfirm: true,
      queueForReview: false,
      alertType: 'confirm_needed',
      plainReason: `Medium-confidence camera sighting of ${vLabel}${camPct} with no siren confirmed. Asking operator to confirm before routing.`,
    };
  }

  // Case 6: Camera low + siren (without flashing lights) -> Warning / confirm
  if (input.sirenDetected) {
    return {
      action: 'siren_warning_only',
      effectiveTier: 'medium',
      shouldAlert: true,
      shouldAutoRoute: false,
      requiresOperatorConfirm: true,
      queueForReview: true,
      alertType: 'siren_warning',
      plainReason: `Siren heard${sirenPct}, but camera confidence for ${vLabel}${camPct} is low. Raised warning and queued frame for review.`,
    };
  }

  // Case 7: Camera low and no siren -> Log and add to review queue
  return {
    action: 'log_for_review',
    effectiveTier: 'low',
    shouldAlert: false,
    shouldAutoRoute: false,
    requiresOperatorConfirm: false,
    queueForReview: true,
    alertType: null,
    plainReason: `Low-confidence camera sighting of ${vLabel}${camPct} and no siren heard. Logged silently and sent to Data Studio Review Queue.`,
  };
}
