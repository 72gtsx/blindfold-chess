// Voice in: Vosk running inside the page. Audio never leaves the device.
import { buildGrammar } from './moves.js';

const base = new URL('./', document.baseURI).href;

// One recogniser. Vosk answers every message in order, so a queue tells us which answer belongs to what.
class Listener {
  constructor(model, rate, grammar, onSpeechEnd, onPartial) {
    this.queue = [];
    this.heard = [];
    this.rec = new model.KaldiRecognizer(rate, JSON.stringify(grammar));
    this.rec.setWords(true);
    this.rec.on('partialresult', ({ result }) => {
      const job = this.queue.shift();
      if (job?.round === this.round && result.partial) onPartial?.(result.partial);
    });
    this.rec.on('result', ({ result }) => {
      const job = this.queue.shift();
      if (!job) return;
      if (job.round === this.round && result.text) {
        this.heard.push(...(result.result ?? result.text.split(' ').map((word) => ({ word, conf: 1 }))));
      }
      if (job.done) job.done({ words: this.heard, text: this.heard.map((w) => w.word).join(' '), conf: Math.min(1, ...this.heard.map((w) => w.conf)) });
      else if (job.round === this.round && result.text) onSpeechEnd();
    });
  }

  begin(round) { this.round = round; this.heard = []; }

  feed(samples, rate) {
    this.queue.push({ round: this.round });
    this.rec.acceptWaveformFloat(samples, rate);
  }

  finish() {
    return new Promise((done) => {
      this.queue.push({ round: this.round, done });
      this.rec.retrieveFinalResult();
    });
  }

  remove() { this.round = -1; this.rec.remove(); }
}

// Makes a quiet voice louder. Never touches a voice that is loud enough.
export function makeLift() {
  let loud = 0.02;
  return (samples) => {
    let sum = 0;
    for (const x of samples) sum += x * x;
    const rms = Math.sqrt(sum / samples.length);
    loud = Math.max(rms, loud * 0.985);
    const gain = Math.min(20, Math.max(1, 0.08 / loud));
    return { rms, samples: gain === 1 ? samples : samples.map((x) => Math.max(-1, Math.min(1, x * gain))) };
  };
}

export class Ears {
  constructor({ onResult, onPartial, onLevel }) {
    this.onResult = onResult;
    this.onPartial = (text) => { this.startedAt ||= performance.now(); onPartial(text); };
    this.onLevel = onLevel;
    this.lift = makeLift();
    this.deviceId = '';
    this.ready = false;
    this.listening = false;
    this.round = 0;
  }

  // Must run from a tap, or phones refuse the microphone.
  openMic() {
    this.ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    this.ctx.resume();
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
    if (!navigator.mediaDevices?.getUserMedia) return Promise.reject(new Error('The microphone needs an https:// address.'));
    this.mic ??= this.#connect().catch((e) => { this.mic = null; throw e; });
    return this.mic;
  }

  async #connect() {
    // The browser noise filter and auto volume made quiet voices harder to recognise; makeLift() does better.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(this.deviceId && { deviceId: this.deviceId }), channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: false },
    });
    try {
      this.worklet ??= this.ctx.audioWorklet.addModule(`${base}capture-worklet.js`);
      await this.worklet;
    } catch (e) {
      this.worklet = null;
      stream.getTracks().forEach((t) => t.stop());
      throw e;
    }
    const source = this.ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(this.ctx, 'capture');
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    source.connect(node).connect(mute).connect(this.ctx.destination);
    node.port.onmessage = ({ data }) => {
      this.hear(data);
    };
    stream.getTracks()[0].onended = () => this.closeMic();
    this.parts = { stream, source, node, mute };
    this.micName = stream.getAudioTracks()[0].label;
  }

  closeMic() {
    this.stop();
    const p = this.parts;
    this.parts = null;
    this.mic = null;
    if (!p) return;
    p.stream.getTracks().forEach((t) => t.stop());
    [p.source, p.node, p.mute].forEach((n) => n.disconnect());
  }

  // Downloads the model once; the browser then keeps it.
  loadModel() {
    this.model ??= this.#load().catch((e) => { this.model = null; throw e; });
    return this.model;
  }

  async #load() {
    const vosk = await import('vosk-browser');
    const createModel = vosk.createModel ?? vosk.default.createModel;
    const model = await createModel(`${base}model/vosk-en-small-0.15.tar.gz`);
    this.vosk = model;
    this.full = new Listener(model, this.ctx.sampleRate, buildGrammar(), () => this.#speechEnded());
  }

  // Two recognisers hear the same sound: one knows only the phrases for this turn, one knows all of chess.
  start(phrases) {
    if (!this.vosk) return;
    const key = phrases.join();
    if (key !== this.phrases) {
      this.phrases = key;
      this.turn?.remove();
      this.turn = new Listener(this.vosk, this.ctx.sampleRate, phrases, () => this.#speechEnded(), this.onPartial);
    }
    this.#newRound();
    this.listening = true;
  }

  #newRound() {
    this.round++;
    this.startedAt = 0;
    this.closing = false;
    this.turn.begin(this.round);
    this.full.begin(this.round);
  }

  hear(raw) {
    const { rms, samples } = this.lift(raw);
    this.onLevel?.(rms);
    if (!this.listening || this.closing) return;
    this.turn.feed(samples, this.ctx.sampleRate);
    this.full.feed(samples, this.ctx.sampleRate);
  }

  async #speechEnded() {
    if (!this.listening || this.closing) return;
    this.closing = true;
    const { round, startedAt } = this;
    const [turn, full] = await Promise.all([this.turn.finish(), this.full.finish()]);
    if (!this.listening || round !== this.round) return;
    this.#newRound();
    this.onResult(turn, full, startedAt);
  }

  stop() {
    if (!this.listening) return;
    this.listening = false;
    // Throw away half-heard sound so it can't leak into the next turn.
    if (!this.closing) { this.turn.finish(); this.full.finish(); }
    this.round++;
  }
}

// Voice out: the device's own voices.
export class Mouth {
  constructor() {
    this.synth = window.speechSynthesis;
    this.rate = 1;
    this.endedAt = 0;
  }

  // iPhone only allows speech after a tap has spoken once.
  unlock() {
    if (this.unlocked || !this.synth) return;
    this.unlocked = true;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    this.synth.speak(u);
  }

  #voice() {
    const en = this.synth.getVoices().filter((v) => /^en/i.test(v.lang));
    return en.find((v) => v.default) ?? en.find((v) => v.localService && /en.US/i.test(v.lang)) ?? en[0] ?? null;
  }

  get speaking() { return !!this.finish; }

  stop() { this.synth?.cancel(); this.finish?.(); }

  say(text) {
    if (!this.synth) return Promise.resolve();
    this.stop();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      this.current = u; // some browsers drop the end event if this is garbage collected
      u.lang = 'en-US';
      const v = this.#voice();
      if (v) u.voice = v;
      u.rate = this.rate;
      // Safety net: some browsers never report the end.
      const timer = setTimeout(() => this.finish?.(), 2500 + (text.length * 130) / this.rate);
      const done = () => { clearTimeout(timer); if (this.finish === done) this.finish = null; this.endedAt = performance.now(); resolve(); };
      this.finish = done;
      u.onend = done;
      u.onerror = done;
      this.synth.speak(u);
    });
  }
}
