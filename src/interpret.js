// Decides what a spoken move meant: play it, offer the closest legal moves, or ask again.
import { parseWords, resolveMove, buildTurnGrammar } from './moves.js';

const SURE = 0.8;       // recogniser confidence needed to play without asking
const NEAR = 0.45;      // a move this close, with nothing else within GAP, is played without asking
const GAP = 0.4;
const MAX_COST = 1.25;  // further away than this is not worth offering
const NATO = { alpha: 'a', alfa: 'a', bravo: 'b', charlie: 'c', delta: 'd', echo: 'e', foxtrot: 'f', golf: 'g', hotel: 'h' };
const PIECES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
const RANKS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const CLOSE = {};
for (const [cost, ...pairs] of [
  [0.3, 'b d', 'b e', 'd e', 'c d', 'c e', 'b c', 'd g', 'b g', 'c g', 'e g', 'a h'],
  [0.4, 'two three', 'a eight', 'h eight', 'e three', 'c three'],
  [0.5, 'four five', 'one four', 'six eight', 'six seven', 'king queen', 'five one'],
]) for (const p of pairs) { const [x, y] = p.split(' '); CLOSE[`${x} ${y}`] = CLOSE[`${y} ${x}`] = cost; }

const kind = (w) => (PIECES.includes(w) ? 'piece' : RANKS.includes(w) ? 'rank' : /^[a-h]$/.test(w) ? 'file' : 'other');
export const swap = (x, y) => (x === y ? 0 : CLOSE[`${x} ${y}`] ?? (kind(x) === kind(y) ? 0.8 : 1.2));
const drop = (w) => (w === 'takes' ? 0.35 : w === 'pawn' ? 0.3 : 0.7);
export const tokens = (text) => text.replace(/\[unk\]/g, ' ').trim().split(/\s+/).filter(Boolean).map((w) => NATO[w] ?? (w === 'castles' ? 'castle' : w));

// Edit distance where mixing up similar sounds is cheap.
function distance(a, b) {
  let row = [0];
  for (const w of b) row.push(row.at(-1) + drop(w));
  for (const x of a) {
    const next = [row[0] + drop(x)];
    b.forEach((y, j) => next.push(Math.min(row[j] + swap(x, y), row[j + 1] + drop(x), next[j] + drop(y))));
    row = next;
  }
  return row.at(-1);
}

export function closestMoves(texts, legal) {
  const heard = texts.map(tokens).filter((t) => t.length);
  const best = new Map();
  for (const phrase of buildTurnGrammar(legal)) {
    const spec = parseWords(phrase);
    const move = spec && resolveMove(spec, legal).move;
    if (!move) continue;
    const said = tokens(phrase);
    let cost = 0;
    for (const h of heard) cost += distance(h, said) / heard.length;
    if (cost < (best.get(move.san)?.cost ?? Infinity)) best.set(move.san, { move, cost });
  }
  return [...best.values()].filter((c) => c.cost <= MAX_COST).sort((a, b) => a.cost - b.cost);
}

// turn: heard with only legal moves allowed. full: heard with every chess move allowed.
// -> { move } | { ambiguous, spec } | { illegal: spec, choices } | { choices } (may be empty)
export function interpret(turn, full, legal) {
  const spec = parseWords(turn.text);
  const result = spec ? resolveMove(spec, legal) : {};
  const fullSpec = parseWords(full.text);
  const other = fullSpec ? resolveMove(fullSpec, legal) : {};
  const disagree = other.move && other.move.san !== result.move?.san;
  if (result.move && turn.conf >= SURE && !disagree) return { move: result.move };
  if (result.ambiguous && turn.conf >= SURE) return { ambiguous: result.ambiguous, spec };
  const close = closestMoves([turn.text, full.text], legal);
  const choices = close.slice(0, 3).map((c) => c.move);
  if (fullSpec && other.illegal && full.conf >= SURE) return { illegal: fullSpec, choices };
  if (!result.ambiguous && close[0]?.cost <= NEAR && (close[1]?.cost ?? 9) - close[0].cost >= GAP) return { move: choices[0] };
  return { choices };
}
