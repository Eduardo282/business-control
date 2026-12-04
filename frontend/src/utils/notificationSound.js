// One shared AudioContext per tab: browsers cap live instances, so never create one per message.
let audioContext = null;

function getAudioContext() {
  if (typeof window === "undefined") return null;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!audioContext || audioContext.state === "closed") audioContext = new AudioContextClass();
  return audioContext;
}

/**
 * Plays a short sine "ping" using the shared AudioContext.
 * @param {{ frequency?: number, duration?: number, volume?: number }} [options]
 */
export function playNotificationTone({ frequency = 660, duration = 0.25, volume = 0.08 } = {}) {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.frequency.value = frequency;
  osc.type = "sine";
  gain.gain.value = volume;
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
  osc.onended = () => {
    osc.disconnect();
    gain.disconnect();
  };
  osc.start(ctx.currentTime);
  osc.stop(ctx.currentTime + duration);
}
