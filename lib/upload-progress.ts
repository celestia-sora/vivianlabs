export const UPLOAD_SIMULATION_CAP = 95;

const SIM_TAU_MS = 2600;
const DISPLAY_TAU_MS = 180;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function stepSimulation(current: number, dtMs: number, cap = UPLOAD_SIMULATION_CAP): number {
  const dt = clamp(Number.isFinite(dtMs) ? dtMs : 16, 0, 100);
  const safeCurrent = clamp(Number.isFinite(current) ? current : 0, 0, cap);
  const factor = 1 - Math.exp(-dt / SIM_TAU_MS);
  return clamp(safeCurrent + (cap - safeCurrent) * factor, 0, cap);
}

export function easeDisplayed(current: number, desired: number, dtMs: number): number {
  const dt = clamp(Number.isFinite(dtMs) ? dtMs : 16, 0, 100);
  const safeCurrent = Number.isFinite(current) ? current : 0;
  const safeDesired = clamp(Number.isFinite(desired) ? desired : 0, 0, 100);
  if (safeDesired <= safeCurrent) return safeCurrent;
  const factor = 1 - Math.exp(-dt / DISPLAY_TAU_MS);
  return clamp(safeCurrent + (safeDesired - safeCurrent) * factor, safeCurrent, safeDesired);
}

export function desiredUploadPercent(simulated: number, actual: number | null): number {
  const sim = clamp(Number.isFinite(simulated) ? simulated : 0, 0, UPLOAD_SIMULATION_CAP);
  if (typeof actual !== "number" || !Number.isFinite(actual)) return sim;
  return Math.max(sim, clamp(actual, 0, UPLOAD_SIMULATION_CAP));
}
