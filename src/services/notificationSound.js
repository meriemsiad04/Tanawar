/**
 * The admin bell's chime, generated with Web Audio (no audio file).
 * Browsers only allow sound after the person has interacted with the page: a chime requested before that is
 * held back and played on the first click or key press.
 */
let context = null;
let waiting = false;

const NOTES = [
  { frequency: 880, delay: 0 }, // A5
  { frequency: 1318.5, delay: 0.16 }, // E6
];

function chime() {
  const start = context.currentTime;
  for (const { frequency, delay } of NOTES) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start + delay);
    gain.gain.exponentialRampToValueAtTime(0.25, start + delay + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + delay + 0.6);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start + delay);
    oscillator.stop(start + delay + 0.65);
  }
}

function unlock() {
  window.removeEventListener("pointerdown", unlock);
  window.removeEventListener("keydown", unlock);
  context.resume().then(() => {
    if (waiting) chime();
    waiting = false;
  });
}

export function playNotificationSound() {
  const AudioContext = window.AudioContext ?? window.webkitAudioContext;
  if (!AudioContext) return;
  context ??= new AudioContext();
  if (context.state === "running") return chime();
  waiting = true;
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
}
