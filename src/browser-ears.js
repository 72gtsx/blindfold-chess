// Optional voice input: the browser's own recogniser. It sends audio to Google (Chrome) or Apple (Safari).
import { parseCommand, parseWords } from './moves.js';

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const SOUNDS = {
  night: 'knight', nights: 'knight', knights: 'knight', nite: 'knight', rock: 'rook', brook: 'rook', rooks: 'rook', look: 'rook', bishops: 'bishop', queens: 'queen', kings: 'king', pond: 'pawn',
  hey: 'a', be: 'b', bee: 'b', see: 'c', sea: 'c', dee: 'd', he: 'e', eff: 'f', gee: 'g', age: 'h', alfa: 'alpha', fox: 'foxtrot', trot: '',
  won: 'one', too: 'two', to: 'two', tree: 'three', free: 'three', for: 'four', fore: 'four', ate: 'eight', sex: 'six', sicks: 'six', castling: 'castle', kingside: 'king side', queenside: 'queen side',
  take: 'takes', captures: 'takes', capture: 'takes', x: 'takes', undue: 'undo', yeah: 'yes', yep: 'yes', nope: 'no',
};
const DIGITS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

// "Knight F3" / "night of three" -> words the move parser knows.
export function normalise(text) {
  return text.toLowerCase().replace(/fox ?trot/g, 'foxtrot').replace(/([a-h])x([a-h])/g, '$1 takes $2').replace(/[^a-z0-9 ]/g, ' ')
    .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').replace(/[1-8]/g, (d) => ` ${DIGITS[d - 1]} `)
    .split(/\s+/).map((w) => SOUNDS[w] ?? w).join(' ').replace(/\s+/g, ' ').trim();
}

const result = (text, conf) => ({ text, conf, words: text.split(' ').filter(Boolean).map((word) => ({ word, conf })) });

// Picks the best of the recogniser's guesses, preferring one that is a legal phrase.
export function pickAlternative(alternatives, phrases) {
  const guesses = alternatives.map(normalise);
  const legal = guesses.findIndex((g) => parseCommand(g) || phrases.has(g));
  const first = result(guesses[0], parseWords(guesses[0]) ? 0.9 : 0.5);
  return legal < 0 ? [first, first] : [result(guesses[legal], legal ? 0.7 : 1), legal ? result(guesses[0], 0.5) : first];
}

export class BrowserEars {
  static available = !!Recognition;

  constructor({ onResult, onPartial, onProblem }) {
    Object.assign(this, { onResult, onPartial, onProblem, listening: false, ready: false });
  }

  openMic() { return (this.mic ??= Promise.resolve()); }
  loadModel() { return Promise.resolve(); }
  closeMic() { this.stop(); this.mic = null; }

  start(phrases) {
    this.phrases = new Set(phrases);
    this.startedAt = 0;
    this.listening = true;
    if (!this.rec) this.#run();
  }

  #run() {
    const rec = new Recognition();
    this.rec = rec;
    Object.assign(rec, { lang: 'en-US', continuous: true, interimResults: true, maxAlternatives: 5 });
    rec.onresult = (e) => {
      if (rec !== this.rec || !this.listening) return;
      this.startedAt ||= performance.now();
      const last = e.results[e.results.length - 1];
      if (!last.isFinal) return this.onPartial(normalise(last[0].transcript));
      const { startedAt } = this;
      this.startedAt = 0;
      this.onResult(...pickAlternative(Array.from(last, (a) => a.transcript), this.phrases), startedAt);
    };
    rec.onerror = (e) => {
      if (rec !== this.rec || e.error === 'no-speech' || e.error === 'aborted') return;
      this.failed = true;
      this.onProblem(e.error);
    };
    // Browsers end the session on their own after a while.
    rec.onend = () => {
      if (rec !== this.rec) return;
      this.rec = null;
      if (this.listening && !this.failed) this.#run();
      this.failed = false;
    };
    rec.start();
  }

  stop() {
    this.listening = false;
    const { rec } = this;
    this.rec = null;
    rec?.abort();
  }
}
