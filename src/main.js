import { Chess } from 'chess.js';
import { Engine, LEVELS } from './engine.js';
import { Ears, Mouth } from './voice.js';
import { parseCommand, parseTyped, parseWords, resolveMove, moveToSpeech, specToSpeech, buildTurnGrammar } from './moves.js';
import { interpret } from './interpret.js';
import { isInterruption, withoutEcho } from './echo.js';
import { BrowserEars } from './browser-ears.js';

const $ = (id) => document.getElementById(id);
const STORE = 'blindfold-chess';
const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } })();
const settings = { level: 1, color: 'w', rate: 1, handsfree: true, interrupt: true, engine: 'vosk', device: '', ...saved.settings };

const mouth = new Mouth();
const handlers = { onResult: heard, onPartial: hearing, onLevel: showLevel, onProblem: (e) => micProblem(new Error(e)) };
const engines = { vosk: new Ears(handlers), browser: BrowserEars.available ? new BrowserEars(handlers) : null };
let ears = engines.vosk;
let engine;
let chess = new Chess();
let me = 'w';
let over = null;      // result text once the game has ended
let resigned = false;
let peeks = 0;
let peeking = false;
let shownPly = null;  // position picked from the history while the board is open
let pending = null;   // question waiting for yes or no: { question, yes } or { question, choices }
let refused = [];     // moves answered with "no" this turn
let fragment = null;  // first half of a move, when you pause in the middle
let turnId = 0;       // raised by undo/new game, so late engine replies are ignored
let thinking = false;
let lastSpoken = '';

function save() {
  try { localStorage.setItem(STORE, JSON.stringify({ settings, game: { pgn: chess.pgn(), me, peeks, resigned } })); } catch { /* private mode */ }
}
function saveSettings() {
  try { localStorage.setItem(STORE, JSON.stringify({ ...saved, settings })); } catch { /* private mode */ }
}
function status(text) { $('status').textContent = text; }

// ---------- setup screen ----------
$('level').append(...LEVELS.map((l, i) => new Option(l.name, i)));
$('level').value = settings.level;
$('rate').value = settings.rate;
if (!$('rate').value) $('rate').value = '1'; // older saved speeds
$('handsfree').checked = settings.handsfree;
$('interrupt').checked = settings.interrupt;
if (!BrowserEars.available) { settings.engine = 'vosk'; $('engine-row').hidden = true; }
$('engine').value = settings.engine;
listMics();
document.querySelector(`[name=color][value=${settings.color}]`).checked = true;
$('continue').hidden = !saved.game?.pgn;
function readSetup() {
  settings.level = Number($('level').value);
  settings.rate = Number($('rate').value);
  settings.handsfree = $('handsfree').checked;
  settings.interrupt = $('interrupt').checked;
  settings.engine = $('engine').value;
  $('engine-note').hidden = settings.engine !== 'browser';
  $('device-row').hidden = settings.engine === 'browser';
  $('interrupt').disabled = !settings.handsfree;
  settings.color = document.querySelector('[name=color]:checked').value;
}
readSetup();
$('device').addEventListener('change', () => { settings.device = $('device').value; saveSettings(); });
$('setup-form').addEventListener('input', () => { readSetup(); saveSettings(); });
$('setup-form').addEventListener('submit', (e) => {
  e.preventDefault();
  chess = new Chess();
  me = settings.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : settings.color;
  peeks = 0;
  resigned = false;
  enterGame('New game.');
});
$('continue').addEventListener('click', () => {
  const g = saved.game;
  chess = new Chess();
  try { chess.loadPgn(g.pgn); } catch { chess = new Chess(); }
  ({ me, peeks, resigned } = g);
  enterGame('Welcome back.');
});

// Browsers only reveal microphone names after you allowed the microphone once.
async function listMics() {
  const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
  const mics = all.filter((d) => d.kind === 'audioinput' && d.label && d.deviceId !== 'default');
  $('device').replaceChildren(new Option('Default microphone', ''), ...mics.map((d) => new Option(d.label, d.deviceId)));
  if (mics.some((d) => d.deviceId === settings.device)) $('device').value = settings.device;
}

function enterGame(greeting) {
  readSetup();
  ears = engines[settings.engine];
  engines.vosk.deviceId = settings.device;
  showLevel(0);
  mouth.rate = settings.rate;
  mouth.unlock();
  over = null;
  setPending(null);
  refused = [];
  fragment = null;
  peeking = false;
  shownPly = null;
  turnId++;
  $('setup').hidden = true;
  $('game').hidden = false;
  $('opponent').textContent = LEVELS[settings.level].name;
  engine ??= new Engine('./stockfish/stockfish-19-lite-single.js');
  checkOver();
  render();
  save();
  prepareVoice();
  const last = chess.history({ verbose: true }).at(-1);
  const intro = `${greeting} You play ${me === 'w' ? 'white' : 'black'}.`;
  if (over) say(over);
  else if (chess.turn() !== me) say(intro).then(engineTurn);
  else say(last ? `${intro} I played: ${moveToSpeech(last)}.` : `${intro} Your move.`).then(maybeListen);
}

function prepareVoice() {
  if (ears.ready) return ears.openMic().then(() => { $('mic-name').textContent = ears.micName ? `Microphone: ${ears.micName}` : ''; }).catch(micProblem);
  $('mic-label').textContent = 'Getting voice ready…';
  return Promise.all([ears.openMic(), ears.loadModel()]).then(() => {
    ears.ready = true;
    $('mic-name').textContent = ears.micName ? `Microphone: ${ears.micName}` : '';
    listMics();
    renderMic();
    if (myTurn() && !mouth.finish) maybeListen();
  }).catch(micProblem);
}
function micProblem(e) {
  console.error(e);
  renderMic();
  status(e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it in your browser, or type your moves.'
    : e.name === 'NotFoundError' ? 'No microphone found. You can type your moves.'
      : `Voice input is not available (${e.message}). You can type your moves.`);
}

// ---------- turns ----------
const myTurn = () => !over && !thinking && chess.turn() === me;

async function say(text) {
  lastSpoken = text;
  if (settings.interrupt && canListen()) ears.start(turnPhrases());
  else ears.stop();
  renderMic();
  await mouth.say(text);
}
function listen() {
  if ($('game').hidden) return;
  if (!ears.listening) ears.start(turnPhrases());
  status(pending ? `${pending.question} Say yes or no.` : 'Listening…');
  renderChoices();
  renderMic();
}
const turnPhrases = () => buildTurnGrammar(chess.moves({ verbose: true }));
const canListen = () => settings.handsfree && ears.ready && ears.mic && myTurn() && !document.hidden;
function maybeListen() {
  if (canListen()) listen();
}
async function reply(text, keepChoices = false) {
  const id = turnId;
  status(text);
  const shown = keepChoices ? [...$('choices').children] : null;
  await say(text);
  if (id !== turnId) return;
  maybeListen();
  if (shown && !pending) { $('choices').replaceChildren(...shown); $('choices').hidden = false; }
}

function playMine(move) {
  setPending(null);
  refused = [];
  fragment = null;
  ears.stop();
  mouth.stop();
  chess.move(move.san);
  afterMove();
  if (over) return say(over);
  return engineTurn();
}

async function engineTurn() {
  const id = ++turnId;
  thinking = true;
  renderChoices();
  render();
  status('Thinking…');
  let lan;
  try {
    lan = await engine.bestMove(chess, LEVELS[settings.level]);
  } catch (e) {
    thinking = false;
    render();
    status(e.message);
    return;
  }
  if (id !== turnId) return;
  thinking = false;
  const move = chess.move({ from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] });
  afterMove();
  if (!over) status('Your move.');
  await say(over ? `${moveToSpeech(move).replace(', checkmate', '')}. ${over}` : moveToSpeech(move));
  if (id === turnId) maybeListen();
}

function afterMove() {
  shownPly = null;
  checkOver();
  render();
  save();
}
function checkOver() {
  if (resigned) over = 'You resigned. Stockfish wins.';
  else if (chess.isCheckmate()) over = chess.turn() === me ? 'Checkmate. Stockfish wins.' : 'Checkmate. You win!';
  else if (chess.isStalemate()) over = 'Stalemate. The game is a draw.';
  else if (chess.isThreefoldRepetition()) over = 'Draw by repetition.';
  else if (chess.isInsufficientMaterial()) over = 'Draw. Not enough pieces left to win.';
  else if (chess.isDraw()) over = 'Draw by the fifty move rule.';
  else over = null;
  if (over) { ears.closeMic(); status(over); }
}

// ---------- input ----------
function hearing(text) {
  if (mouth.speaking) {
    if (!isInterruption(text, lastSpoken)) return;
    mouth.stop();
  }
  status(`Hearing: ${text.replace(/\[unk\]/g, '…')}`);
}
function showLevel(rms) {
  // -60 dB (silence) to -15 dB (loud) fills the bar.
  const full = rms ? Math.min(1, Math.max(0, (20 * Math.log10(rms) + 60) / 45)) : 0;
  $('level-bar').style.transform = `scaleX(${full})`;
}

function heard(turn, full, startedAt) {
  // Speech that began while the app was talking may contain the app's own voice.
  const overlapped = mouth.speaking || (startedAt && startedAt < mouth.endedAt + 400);
  if (overlapped) {
    if (!isInterruption(turn.text, lastSpoken) && !isInterruption(full.text, lastSpoken)) return;
    mouth.stop();
    const legal = chess.moves({ verbose: true });
    const spec = parseWords(turn.text);
    if (!parseCommand(turn.text) && (!spec || resolveMove(spec, legal).illegal)) {
      turn = withoutEcho(turn, lastSpoken);
      full = withoutEcho(full, lastSpoken);
    }
  }
  const cmd = parseCommand(turn.text);
  if (cmd && (turn.conf >= 0.7 || parseCommand(full.text) === cmd)) { fragment = null; return command(cmd); }
  const clean = (t) => t.replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim();
  const complete = () => parseWords(turn.text) || parseWords(full.text);
  if (!clean(turn.text) && !clean(full.text)) return status('Didn’t catch that. Listening…');
  if (fragment && Date.now() - fragment.time < 6000) {
    // "Bishop" ... "bravo five": try both halves as one move first.
    const join = (a, b) => ({ text: `${a.text} ${b.text}`, conf: Math.min(a.conf, b.conf) });
    const whole = [join(fragment.turn, turn), join(fragment.full, full)];
    const spec = parseWords(whole[0].text) ?? parseWords(whole[1].text);
    const fits = spec && !resolveMove(spec, chess.moves({ verbose: true })).illegal;
    if (fits || !complete()) [turn, full] = whole;
  }
  fragment = null;
  const words = clean(turn.text) || clean(full.text);
  if (!complete() && words.split(' ').length <= 2) {
    fragment = { turn, full, time: Date.now() };
    return status(`Heard “${words}”… keep going, or say the whole move.`);
  }
  if (!myTurn()) return status(over ?? 'Wait for Stockfish to move.');
  const r = interpret(turn, full, chess.moves({ verbose: true }));
  // A move to the square the app just named could be its own voice: check first.
  const suspicious = r.move && overlapped && lastSpoken.includes(`${r.move.to[0].toUpperCase()} ${r.move.to[1]}`)
    && pending?.choices?.[0].san !== r.move.san;
  if (suspicious) r.choices = [r.move];
  else if (r.move) return playMine(r.move);
  if (r.ambiguous) return askWhich(r.ambiguous, r.spec);
  // Saying the offered move again counts as yes.
  if (pending?.choices && r.choices[0]?.san === pending.choices[0].san) return playMine(r.choices[0]);
  const choices = r.choices.filter((m) => !refused.includes(m.san));
  if (r.illegal) {
    setPending(choices.length ? offer(choices) : null);
    return reply(`${specToSpeech(r.illegal)} is not legal.${pending ? ` ${pending.question}` : ''}`);
  }
  if (!choices.length) { setPending(null); return reply('Say the move again.'); }
  setPending(offer(choices));
  return reply(pending.question);
}

const offer = (choices) => ({ choices, question: `${moveToSpeech(choices[0]).replace(/, check(mate)?$/, '').replace(/^./, (c) => c.toUpperCase())}?` });
function setPending(p) { pending = p; renderChoices(); }
function askWhich(moves, spec) {
  setPending(null);
  $('choices').replaceChildren(...moves.map(choiceButton));
  $('choices').hidden = false;
  if (spec.castle) return reply('Castle short or long?', true);
  const from = moves.map((m) => `${m.from[0].toUpperCase()} ${m.from[1]}`);
  return reply(`More than one piece can do that: from ${from.join(' or ')}. Say it with the starting square.`, true);
}
function choiceButton(m) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = m.san;
  b.addEventListener('click', () => playMine(m));
  return b;
}
function renderChoices() {
  const list = pending?.choices ?? [];
  $('choices').hidden = !list.length;
  $('choices').replaceChildren(...list.map(choiceButton));
}

function tryMove(spec) {
  if (!myTurn()) return status(over ?? 'Wait for Stockfish to move.');
  const r = resolveMove(spec, chess.moves({ verbose: true }));
  if (r.move) return playMine(r.move);
  if (r.ambiguous) return askWhich(r.ambiguous, spec);
  return reply(`${specToSpeech(spec)} is not legal.${chess.isCheck() ? ' You are in check.' : ''}`);
}

function ask(question, yes) {
  setPending({ question, yes });
  return reply(question);
}

function command(cmd) {
  const question = pending;
  if (cmd !== 'repeat') setPending(null);
  switch (cmd) {
    case 'yes': return question ? (question.choices ? playMine(question.choices[0]) : question.yes()) : status('Listening…');
    case 'no': {
      if (!question?.choices) return question ? reply('Okay. Your move.') : status('Listening…');
      refused.push(question.choices[0].san);
      const rest = question.choices.slice(1);
      if (!rest.length) return reply('Say the move again.');
      setPending(offer(rest));
      return reply(pending.question);
    }
    case 'repeat': return repeat();
    case 'undo': return undo();
    case 'peek': togglePeek(true); return maybeListen();
    case 'hide': togglePeek(false); return maybeListen();
    case 'resign': return over ? null : ask('Resign this game?', resign);
    case 'new': return over ? leave() : ask('Leave this game?', leave);
  }
}

function repeat() {
  if (over || pending) return reply(over ?? pending.question);
  const last = chess.history({ verbose: true }).at(-1);
  return reply(last && last.color !== me ? moveToSpeech(last) : lastSpoken || 'Your move.');
}
function undo() {
  const mine = chess.history({ verbose: true }).filter((m) => m.color === me).length;
  if (!mine) return reply('Nothing to undo.');
  turnId++;
  thinking = false;
  resigned = false;
  if (over) prepareVoice();
  do { chess.undo(); } while (chess.turn() !== me);
  afterMove();
  const last = chess.history({ verbose: true }).at(-1);
  return reply(last ? `Move taken back. My last move was ${moveToSpeech(last)}.` : 'Move taken back. Your move.');
}
function resign() {
  turnId++;
  thinking = false;
  resigned = true;
  setPending(null);
  afterMove();
  return say(over);
}
function leave() {
  turnId++;
  thinking = false;
  setPending(null);
  ears.closeMic();
  mouth.stop();
  saved.game = { pgn: chess.pgn(), me, peeks, resigned };
  $('continue').hidden = !chess.history().length || !!over;
  $('game').hidden = true;
  $('setup').hidden = false;
}
function togglePeek(show) {
  if (show && !peeking && !over) { peeks++; }
  peeking = show;
  shownPly = null;
  render();
  save();
}

$('type-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('typed').value;
  if (!text.trim()) return;
  $('typed').value = '';
  mouth.stop();
  const cmd = parseCommand(text);
  if (cmd) { command(cmd); return; }
  const spec = parseTyped(text);
  if (spec) { setPending(null); tryMove(spec); } else status(`“${text}” is not a move I understand. Try Nf3, e4 or O-O.`);
});
$('mic').addEventListener('click', async () => {
  if (mouth.speaking && ears.ready) { mouth.stop(); if (!settings.handsfree) listen(); return; }
  if (ears.listening) { ears.stop(); renderMic(); status('Microphone paused.'); return; }
  mouth.unlock();
  await prepareVoice();
  if (ears.ready && ears.mic) { mouth.stop(); listen(); }
});
$('repeat').addEventListener('click', () => { repeat(); });
$('undo').addEventListener('click', () => { setPending(null); undo(); });
$('peek').addEventListener('click', () => togglePeek(!peeking));
$('resign').addEventListener('click', () => { if (confirm('Resign this game?')) resign(); });
$('new').addEventListener('click', leave);
// Space cuts the app short, unless you are typing or on a button.
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || $('game').hidden || e.target.closest?.('input, button, select') || !mouth.speaking) return;
  e.preventDefault();
  mouth.stop();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && ears.mic) { ears.closeMic(); renderMic(); if (!over) status('Microphone paused.'); }
});

// ---------- drawing ----------
function renderMic() {
  const on = ears.listening;
  $('mic').setAttribute('aria-pressed', on);
  $('mic').disabled = !!over || thinking;
  document.body.classList.toggle('listening', on);
  if (ears.ready || !ears.model) $('mic-label').textContent = on ? 'Listening' : 'Tap to speak';
}
function render() {
  const history = chess.history({ verbose: true });
  const last = history.at(-1);
  $('who').textContent = !last ? (me === 'w' ? 'You start' : 'Stockfish starts') : last.color === me ? 'You played' : 'Stockfish played';
  $('last').textContent = last?.san ?? '–';
  const canPick = peeking || !!over;
  const ply = shownPly ?? history.length;
  $('moves').replaceChildren(...Array.from({ length: Math.ceil(history.length / 2) }, (_, i) => {
    const li = document.createElement('li');
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = `${i + 1}.`;
    li.append(n);
    for (const p of [2 * i, 2 * i + 1]) {
      if (!history[p]) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = history[p].san;
      b.disabled = !canPick;
      b.classList.toggle('shown', canPick && p + 1 === ply);
      b.addEventListener('click', () => { shownPly = p + 1; peeking = true; render(); });
      li.append(b);
    }
    return li;
  }));
  $('peek').textContent = over ? 'Board' : peeking ? 'Hide' : 'Peek';
  $('peek').setAttribute('aria-pressed', peeking);
  $('undo').disabled = !history.some((m) => m.color === me);
  $('resign').disabled = !!over;
  $('typed').disabled = !!over;
  $('board-wrap').hidden = !peeking;
  $('game').classList.toggle('with-board', peeking);
  $('mic').hidden = $('type-form').hidden = !!over;
  if (peeking) renderBoard(history, ply);
  if (shownPly === null) $('sheet').scrollTop = $('sheet').scrollHeight;
  renderMic();
}
// Drawn here so the pieces look the same on every device.
const BASE = 'M9 31h22v5H9z';
const SHAPES = {
  p: `M20 9a5.5 5.5 0 0 1 3.5 9.7L27 30H13l3.5-11.3A5.5 5.5 0 0 1 20 9z${BASE}`,
  r: `M10 6h5v4h2.500V6h5v4H25V6h5v9l-3 2v13H13V17l-3-2z${BASE}`,
  n: `M12 30c0-7 6-9 6-13l-6 4-4-4 7-9 1-4 4 3c8 1 11 8 10 23z${BASE}`,
  b: `M20 3a2.5 2.5 0 0 1 1.8 4.3C26 11 28 15 26 20l-3 3 3 7H14l3-7-3-3c-2-5 0-9 4.200-12.7A2.5 2.5 0 0 1 20 3z${BASE}`,
  q: `M6 9l7 8 1-11 6 10 6-10 1 11 7-8-5 21H11z${BASE}`,
  k: `M18 2h4v3h3v4h-3v4c9-3 14 4 7 12v5H11v-5C4 17 9 10 18 13V9h-3V5h3z${BASE}`,
};
function renderBoard(history, ply) {
  const move = history[ply - 1];
  const rows = new Chess(move?.after).board().map((r, y) => r.map((sq, x) => ({ sq, name: 'abcdefgh'[x] + (8 - y), dark: (x + y) % 2 }))).flat();
  if (me === 'b') rows.reverse();
  $('board').replaceChildren(...rows.map(({ sq, name, dark }) => {
    const s = document.createElement('span');
    s.className = [dark && 'dark', sq?.color, move && (name === move.from || name === move.to) && 'hit'].filter(Boolean).join(' ');
    if (sq) s.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="${SHAPES[sq.type]}"/></svg>`;
    return s;
  }));
  $('board').setAttribute('aria-label', `Board after ${move ? move.san : 'the start'}`);
  $('board-note').textContent = `${over ? 'Tap a move to see that position. ' : ''}Peeks this game: ${peeks}`;
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
