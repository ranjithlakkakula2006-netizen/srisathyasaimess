// Synthesizes a high-fidelity restaurant kitchen bell chime using the Web Audio API
// Includes browser autoplay unlock handling, harmonic overtones, and fallback mechanisms.

let sharedAudioCtx: AudioContext | null = null;
let isAudioExplicitlyUnlocked = false;

/**
 * Returns a singleton AudioContext instance, initializing it lazily.
 */
function getAudioContext(): AudioContext | null {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return null;

    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioContextClass();
    }
    return sharedAudioCtx;
  } catch (err) {
    console.warn('[SoundAlert] AudioContext initialization failed:', err);
    return null;
  }
}

/**
 * Unlocks the Web Audio context on user gesture (click, tap, keypress).
 * Crucial for satisfying modern browser autoplay policies.
 */
export async function unlockAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    // Play a near-silent 1ms oscillator to ensure the audio engine is fully unlocked
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(0);
    osc.stop(ctx.currentTime + 0.01);

    isAudioExplicitlyUnlocked = true;
    return true;
  } catch (err) {
    console.warn('[SoundAlert] Audio unlock failed:', err);
    return false;
  }
}

export function isAudioUnlocked(): boolean {
  if (!sharedAudioCtx) return false;
  return sharedAudioCtx.state === 'running' || isAudioExplicitlyUnlocked;
}

/**
 * Plays an authentic restaurant kitchen service bell chime:
 * 3-note melodic arpeggio (G5 -> B5 -> E6) with bell harmonics and realistic decay.
 */
export function playOrderNotificationSound(volume: number = 0.3): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // Autoplay policy prevented immediate resume; will unlock on next interaction
      });
    }

    const now = ctx.currentTime;
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(Math.min(Math.max(volume, 0.05), 1), now);
    masterGain.connect(ctx.destination);

    // Chime notes: G5 (784Hz), B5 (987.77Hz), E6 (1318.51Hz)
    const notes = [
      { freq: 783.99, time: 0.0, duration: 0.55 },
      { freq: 987.77, time: 0.12, duration: 0.65 },
      { freq: 1318.51, time: 0.25, duration: 0.95 },
    ];

    notes.forEach(({ freq, time, duration }) => {
      const noteStart = now + time;

      // 1. Fundamental tone (bright sine)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, noteStart);

      gain.gain.setValueAtTime(0.35, noteStart);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + duration);

      osc.connect(gain);
      gain.connect(masterGain);

      osc.start(noteStart);
      osc.stop(noteStart + duration);

      // 2. Harmonic metallic overtone (gives authentic bell resonance)
      const harmonicOsc = ctx.createOscillator();
      const harmonicGain = ctx.createGain();
      harmonicOsc.type = 'sine';
      harmonicOsc.frequency.setValueAtTime(freq * 2.76, noteStart); // Non-integer metallic chime overtone

      harmonicGain.gain.setValueAtTime(0.08, noteStart);
      harmonicGain.gain.exponentialRampToValueAtTime(0.0001, noteStart + duration * 0.4);

      harmonicOsc.connect(harmonicGain);
      harmonicGain.connect(masterGain);

      harmonicOsc.start(noteStart);
      harmonicOsc.stop(noteStart + duration * 0.4);
    });
  } catch (err) {
    console.warn('[SoundAlert] Failed to play order chime:', err);
  }
}

/**
 * Test chime helper with automatic unlock attempt
 */
export async function testOrderNotificationSound(): Promise<void> {
  await unlockAudio();
  playOrderNotificationSound(0.35);
}
