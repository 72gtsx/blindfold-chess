import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { interpret } from '../src/interpret.js';

const start = new Chess().moves({ verbose: true });
const hear = (turn, conf = 1, full = turn, fullConf = conf) => interpret({ text: turn, conf }, { text: full, conf: fullConf }, start);

test('plays only when sure', () => {
  assert.equal(hear('knight foxtrot three').move.san, 'Nf3');
  assert.equal(hear('knight f three', 0.5).move.san, 'Nf3'); // nothing else sounds like it
  assert.equal(hear('d four', 0.5).move, undefined); // e4, c4 and b4 do
  assert.equal(hear('e four', 1, 'd four', 1).move, undefined);
});
test('offers close legal moves instead of playing them', () => {
  const r = hear('d four', 0.6);
  assert.equal(r.move, undefined);
  assert.equal(r.choices[0].san, 'd4');
  assert.ok(r.choices.length <= 3);
});
test('says when a clearly heard move is illegal', () => {
  assert.equal(hear('queen h five').illegal.to, 'h5');
});
