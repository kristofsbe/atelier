// Keep the recorder and server limits in sync without bundling Effect into the extension.
export const RECORD_MS = 6 * 60_000
export const RECORD_BYTES = 120_000_000

export function recordingWarning(ms: number, bytes: number) {
  if (bytes >= RECORD_BYTES * 0.9) return "Approaching 120 MB. This part will save automatically."
  if (ms >= RECORD_MS * 0.9) return "Approaching 6 minutes. This part will save automatically."
  return ""
}

// Prefer higher temporal resolution for small UI gestures without spending a
// full-screen bitrate on a small region. The browser's VBR encoder still
// decides how many bits each actual frame needs.
export function videoBitrate(width: number, height: number, fps: number) {
  const scale = Math.sqrt(Math.max(1, width * height) / (1280 * 720))
  const motion = Math.sqrt(Math.max(15, Math.min(fps, 60)) / 30)
  return Math.round(Math.min(7_500_000, Math.max(1_200_000, 2_600_000 * scale * motion)))
}

export function captureRate(cores: number, smooth?: boolean) {
  // VP8 MediaCapabilities is not exposed by every extension environment.
  return smooth === false || (smooth === undefined && cores < 6) ? 30 : 60
}
