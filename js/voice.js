// Sesli yönlendirme (iPhone'un Türkçe sesi). Kask interkomu Bluetooth ile bağlıysa oradan çalar.
import { settings } from './util.js';

const synth = window.speechSynthesis;
let voice = null;

function pickVoice() {
  if (!synth) return;
  const vs = synth.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('tr'));
  voice = vs.find((v) => /premium|enhanced|geliştirilmiş/i.test(v.name)) || vs[0] || null;
}
if (synth) {
  pickVoice();
  synth.addEventListener?.('voiceschanged', pickVoice);
}

/** iOS, ilk konuşmanın bir dokunuşla başlamasını ister: BAŞLA'ya basınca çağır. */
export function prime() {
  if (!synth) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  synth.speak(u);
}

export const enabled = () => settings.get('voice') !== false;

export function say(text, { interrupt = true } = {}) {
  if (!synth || !text || !enabled()) return;
  if (interrupt) synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'tr-TR';
  if (voice) u.voice = voice;
  u.rate = 1.0;
  synth.speak(u);
}

export function stop() { synth?.cancel(); }

/** 437 → "450 metre", 1260 → "1,5 kilometre" */
export function spokenDist(m) {
  if (m < 1000) return `${Math.max(50, Math.round(m / 50) * 50)} metre`;
  const km = Math.round(m / 500) / 2;
  return `${String(km).replace('.', ',')} kilometre`;
}
