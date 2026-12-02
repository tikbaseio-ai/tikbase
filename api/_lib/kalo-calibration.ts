// Per-metric calibration hook for the estimate model. IDENTITY BY DEFAULT.
//
// What this is. A place where one ratio per metric can be written down, so the
// modeled figures can be pulled toward what Kalodata reports for the same
// products once there is enough evidence to justify it. What it is not: it is not
// a fit, and nothing here has been derived from Kalodata. The only number in the
// config is 1, and `enabled` is false. Turning it on is a deliberate edit of this
// file, reviewed like any other change, by someone who has read
// `node pipeline/kalo-calibrate.js` and the sample size behind the ratio.
//
// Scope. The estimator applies it to MODELED unit counts only
// (`modeled_units`). A measured snapshot delta is never touched, and a stored
// value is never rewritten: this changes what the model computes the next time it
// runs, nothing more. A figure that a ratio changed drops its error band, because
// the fitted holdout error no longer describes it.
//
// Why a ratio per metric and not a single global one. Kalodata's units, revenue
// and price are different quantities with different biases (see the calibration
// section in /workspace/tikbase-kalo-plan.md), so one multiplier would be wrong
// for at least two of them.
//
// Pure: no I/O, so the behaviour is testable without a database.

export type CalibrationMetric = 'modeled_units';

export interface MetricCalibration {
  /** Multiplier applied to the modeled value. 1 is identity. Must be finite and positive. */
  ratio: number;
  /** Observations behind the ratio. Documentation only; never read by the code. */
  n?: number;
  /** Where the ratio came from and when. Documentation only. */
  basis?: string;
}

export interface KaloCalibration {
  /** Master switch. false means every metric is identity whatever the ratios say. */
  enabled: boolean;
  metrics: Record<CalibrationMetric, MetricCalibration>;
}

/** The shipped config: off, and every ratio 1. */
export const KALO_CALIBRATION: KaloCalibration = {
  enabled: false,
  metrics: {
    modeled_units: { ratio: 1, basis: 'identity: no derived adjustment is applied' },
  },
};

/** A ratio the code is willing to apply: finite, positive, and not absurd. */
export function usableRatio(r: unknown): r is number {
  return typeof r === 'number' && Number.isFinite(r) && r > 0 && r <= 1000;
}

/** True when this metric would actually be changed: switched on and a usable ratio other than 1. */
export function calibrationActive(
  metric: CalibrationMetric,
  cfg: KaloCalibration = KALO_CALIBRATION,
): boolean {
  if (!cfg.enabled) return false;
  const r = cfg.metrics?.[metric]?.ratio;
  return usableRatio(r) && r !== 1;
}

/**
 * The value after calibration. With the switch off, a missing metric, a ratio of
 * 1, or an unusable ratio, the input comes back untouched (same value, no
 * rounding), so default behaviour is byte-identical to before this hook existed.
 */
export function applyCalibration(
  metric: CalibrationMetric,
  value: number,
  cfg: KaloCalibration = KALO_CALIBRATION,
): number {
  if (!calibrationActive(metric, cfg)) return value;
  if (!Number.isFinite(value) || value < 0) return value;
  return Math.round(value * (cfg.metrics[metric].ratio as number));
}
