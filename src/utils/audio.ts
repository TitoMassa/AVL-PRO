/**
 * Authentic EFISAT U+ Pro / U+ Touch Audio Synthesizer (Web Audio API)
 * & Efi Audio Voice Announcement Engine (Web Speech API es-AR / es-ES)
 */

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      audioCtx = new Ctx();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq: number, durationSec: number, type: OscillatorType = 'sine', volume = 0.14, delaySec = 0) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const start = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(start + durationSec + 0.02);
}

/** Short tactile U+ hardware key click / confirmation beep */
export function playKeyBeep(enabled = true) {
  if (!enabled) return;
  playTone(1180, 0.055, 'triangle', 0.09);
}

/** Control point passage confirmation chime (two rising tones) */
export function playControlPointChime(enabled = true) {
  if (!enabled) return;
  playTone(880, 0.09, 'sine', 0.14, 0);
  playTone(1320, 0.14, 'sine', 0.16, 0.1);
}

/** Incoming dispatch message alert from Smart Move Pro */
export function playIncomingMessageBeep(enabled = true) {
  if (!enabled) return;
  playTone(987, 0.11, 'square', 0.08, 0);
  playTone(1318, 0.11, 'square', 0.08, 0.13);
  playTone(987, 0.14, 'square', 0.08, 0.26);
}

/** Speeding / Hazard / Deviation warning double-tone */
export function playWarningAlarm(enabled = true) {
  if (!enabled) return;
  playTone(740, 0.14, 'sawtooth', 0.11, 0);
  playTone(580, 0.18, 'sawtooth', 0.11, 0.17);
}

/** Passenger arrival alarm bell in ¿Cuándo Llega? */
export function playArrivalBell(enabled = true) {
  if (!enabled) return;
  playTone(1046, 0.16, 'sine', 0.18, 0);
  playTone(1318, 0.16, 'sine', 0.18, 0.18);
  playTone(1568, 0.28, 'sine', 0.2, 0.36);
}

/** Ticket / MIFARE SUBE card validated sound */
export function playTicketValidBeep(enabled = true) {
  if (!enabled) return;
  playTone(1568, 0.08, 'sine', 0.12, 0);
  playTone(2093, 0.12, 'sine', 0.12, 0.09);
}

/** Efi Audio TTS Announcement (Spanish) */
export function speakEfiAudio(text: string, enabled = true) {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'es-AR';
    utter.rate = 1.03;
    utter.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const esVoice =
      voices.find((v) => v.lang.toLowerCase().includes('es-ar')) ||
      voices.find((v) => v.lang.toLowerCase().includes('es-419')) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('es'));
    if (esVoice) utter.voice = esVoice;

    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore speech synthesis errors on restricted browsers
  }
}
