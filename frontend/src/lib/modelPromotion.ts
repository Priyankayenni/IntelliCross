/**
 * IntelliCross Model Promotion Gate
 * =================================
 * Compares a candidate model against the currently active promoted model.
 * Promotion is ALLOWED ONLY IF:
 *   1. Candidate has a real measured frozen-test evaluation (`isMeasured === true` & `isFrozenTest === true`)
 *   2. Recall does NOT drop for ANY emergency class compared to the current active model
 *   3. False alarms per hour do NOT rise sharply (<= max allowed increase, default +1.0 / hr or +20%)
 */

import type { ModelEvaluationRecord } from '../types/domain';

export interface PromotionGateResult {
  allowed: boolean;
  verdict: 'better' | 'worse' | 'equal' | 'unmeasured';
  reasons: string[];
  recallDeltas: Record<string, number>;
  falseAlarmDelta: number;
  mAP50Delta: number;
}

export function evaluatePromotionGate(
  candidateEval: ModelEvaluationRecord | undefined,
  currentEval: ModelEvaluationRecord | undefined,
  maxFalseAlarmIncreasePerHr = 1.0
): PromotionGateResult {
  if (!candidateEval || !candidateEval.isMeasured || !candidateEval.isFrozenTest) {
    return {
      allowed: false,
      verdict: 'unmeasured',
      reasons: [
        'Candidate model has not been evaluated on the Frozen Test Set yet. Run /ml/evaluate.py and import evaluation_report.json first.',
      ],
      recallDeltas: {},
      falseAlarmDelta: 0,
      mAP50Delta: 0,
    };
  }

  // If the current active model is the unmeasured v0 baseline, any valid measured candidate may be promoted
  if (!currentEval || !currentEval.isMeasured) {
    const recallDeltas: Record<string, number> = {};
    for (const [cls, stats] of Object.entries(candidateEval.perClass)) {
      recallDeltas[cls] = stats.recall;
    }
    return {
      allowed: true,
      verdict: 'better',
      reasons: [
        'Current model is the unmeasured demo baseline. This candidate has measured Frozen Test Set scores and is eligible for promotion.',
      ],
      recallDeltas,
      falseAlarmDelta: candidateEval.overall.falseAlarmsPerHour,
      mAP50Delta: candidateEval.overall.mAP50,
    };
  }

  const reasons: string[] = [];
  const recallDeltas: Record<string, number> = {};
  let anyRecallDrop = false;

  const allClasses = new Set([
    ...Object.keys(currentEval.perClass),
    ...Object.keys(candidateEval.perClass),
  ]);

  for (const cls of allClasses) {
    const prevR = currentEval.perClass[cls]?.recall ?? 0;
    const nextR = candidateEval.perClass[cls]?.recall ?? 0;
    const delta = Math.round((nextR - prevR) * 10000) / 10000;
    recallDeltas[cls] = delta;
    if (delta < -0.0001) {
      anyRecallDrop = true;
      reasons.push(
        `Blocked: Recall dropped for "${cls}" (${(prevR * 100).toFixed(1)}% -> ${(nextR * 100).toFixed(1)}%).`
      );
    }
  }

  const falseAlarmDelta =
    Math.round((candidateEval.overall.falseAlarmsPerHour - currentEval.overall.falseAlarmsPerHour) * 100) / 100;
  const sharpFalseAlarmRise =
    falseAlarmDelta > maxFalseAlarmIncreasePerHr ||
    (currentEval.overall.falseAlarmsPerHour > 0 &&
      falseAlarmDelta / currentEval.overall.falseAlarmsPerHour > 0.2);

  if (sharpFalseAlarmRise) {
    reasons.push(
      `Blocked: False alarms per hour rose sharply (${currentEval.overall.falseAlarmsPerHour}/hr -> ${candidateEval.overall.falseAlarmsPerHour}/hr).`
    );
  }

  const mAP50Delta =
    Math.round((candidateEval.overall.mAP50 - currentEval.overall.mAP50) * 10000) / 10000;

  const allowed = !anyRecallDrop && !sharpFalseAlarmRise;
  let verdict: PromotionGateResult['verdict'] = 'equal';
  if (!allowed || mAP50Delta < -0.005) {
    verdict = 'worse';
  } else if (mAP50Delta > 0.005 || Object.values(recallDeltas).some((d) => d > 0.005)) {
    verdict = 'better';
  }

  if (allowed) {
    reasons.push(
      `Passed gate: No class recall regression and false alarms/hr are within limits (mAP50 change: ${
        mAP50Delta >= 0 ? '+' : ''
      }${(mAP50Delta * 100).toFixed(1)}%).`
    );
  }

  return {
    allowed,
    verdict,
    reasons,
    recallDeltas,
    falseAlarmDelta,
    mAP50Delta,
  };
}
