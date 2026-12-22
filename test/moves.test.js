import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { parseWords, parseTyped, parseCommand, resolveMove, moveToSpeech, buildGrammar } from '../src/moves.js';

const play = (text, fen, typed = false) => {
  const c = new Chess(fen);
  const spec = (typed ? parseTyped : parseWords)(text);
  if (!spec) return null;
  const r = resolveMove(spec, c.moves({ verbose: true }));
  return r.move?.san ?? (r.ambiguous ? 'ambiguous' : 'illegal');
};
const CASTLE = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
const PROMO = '3r3k/2P5/8/8/8/8/8/K7 w - - 0 1';
const KNIGHTS = '4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1';
const TAKE = 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

test('spoken moves', () => {
  assert.equal(play('e four'), 'e4');
  assert.equal(play('echo four'), 'e4');
  assert.equal(play('knight f three'), 'Nf3');
  assert.equal(play('e two e four'), 'e4');
  assert.equal(play('knight g one f three'), 'Nf3');
  assert.equal(play('e takes d five', TAKE), 'exd5');
  assert.equal(play('takes d five', TAKE), 'exd5');
  assert.equal(play('castle', CASTLE), 'ambiguous');
  assert.equal(play('castle king side', CASTLE), 'O-O');
  assert.equal(play('castles long', CASTLE), 'O-O-O');
  assert.equal(play('c eight', PROMO), 'c8=Q');
  assert.equal(play('c eight knight', PROMO), 'c8=N');
  assert.equal(play('c takes d eight rook', PROMO), 'cxd8=R+');
  assert.equal(play('knight d two', KNIGHTS), 'ambiguous');
  assert.equal(play('knight b d two', KNIGHTS), 'Nbd2');
});

test('wrong or unclear speech is never played', () => {
  assert.equal(play('knight d four'), 'illegal');
  assert.equal(play('knight g three'), 'illegal');
  assert.equal(play('queen f six'), 'illegal');
  assert.equal(play('knight'), null);
  assert.equal(play('[unk]'), null);
  assert.equal(play('e four e'), null);
});

test('typed moves', () => {
  assert.equal(play('nf3', undefined, true), 'Nf3');
  assert.equal(play('e2e4', undefined, true), 'e4');
  assert.equal(play('knight f3', undefined, true), 'Nf3');
  assert.equal(play('exd5', TAKE, true), 'exd5');
  assert.equal(play('0-0', CASTLE, true), 'O-O');
  assert.equal(play('O-O-O', CASTLE, true), 'O-O-O');
  assert.equal(play('cxd8=N', PROMO, true), 'cxd8=N');
  assert.equal(play('knight g3', undefined, true), 'illegal');
});

test('every legal move in random games is understood when typed as SAN', () => {
  for (let g = 0; g < 15; g++) {
    const c = new Chess();
    for (let i = 0; i < 80 && !c.isGameOver(); i++) {
      const legal = c.moves({ verbose: true });
      for (const m of legal) assert.equal(resolveMove(parseTyped(m.san), legal).move?.san, m.san, `${m.san} in ${c.fen()}`);
      c.move(legal[Math.floor(Math.random() * legal.length)]);
    }
  }
});

test('speech output', () => {
  const c = new Chess(TAKE);
  assert.equal(moveToSpeech(c.move('exd5')), 'E takes D 5');
  assert.equal(moveToSpeech(new Chess(PROMO).move('cxd8=Q+')), 'C takes D 8, promotes to queen, check');
  assert.equal(moveToSpeech(new Chess(KNIGHTS).move('Nbd2')), 'knight B D 2');
});

test('commands and grammar', () => {
  assert.equal(parseCommand('new game'), 'new');
  assert.equal(parseCommand('e four'), null);
  assert.ok(buildGrammar().length > 500);
});
