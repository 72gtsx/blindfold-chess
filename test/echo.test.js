import test from 'node:test';
import assert from 'node:assert/strict';
import { isInterruption, withoutEcho } from '../src/echo.js';
import { normalise, pickAlternative } from '../src/browser-ears.js';

const r = (text) => ({ text, conf: 1, words: text.split(' ').map((word) => ({ word, conf: 1 })) });

test('the app does not interrupt itself', () => {
  assert.equal(isInterruption('knight c six', 'knight C 6'), false);
  assert.equal(isInterruption('knight d six', 'knight C 6'), false);
  assert.equal(isInterruption('[unk]', 'knight C 6'), false);
});
test('you can interrupt it', () => {
  assert.ok(isInterruption('echo', 'E 5'));
  assert.ok(isInterruption('knight c six bishop', 'knight C 6'));
  assert.ok(isInterruption('undo', 'queen takes D 5, check'));
  assert.equal(withoutEcho(r('knight c six echo four'), 'knight C 6').text, 'echo four');
});
test('browser engine text is cleaned up', () => {
  assert.equal(normalise('Knight F3'), 'knight f three');
  assert.equal(normalise('exd5'), 'e takes d five');
  assert.equal(normalise('Night foxtrot 3.'), 'knight foxtrot three');
  assert.equal(normalise('Echo for'), 'echo four');
  const [turn] = pickAlternative(['knife three', 'Knight F3'], new Set(['knight f three']));
  assert.equal(turn.text, 'knight f three');
  assert.ok(turn.conf < 0.8);
});
