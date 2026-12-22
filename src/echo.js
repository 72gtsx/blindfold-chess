// Tells your voice apart from the app's own voice coming back through the speakers.
import { swap, tokens } from './interpret.js';

const STRONG = /^(king|queen|rook|bishop|knight|pawn|castles?|takes|alpha|alfa|bravo|charlie|delta|echo|foxtrot|golf|hotel|repeat|undo|resign|peek|yes|no|new|show|hide)$/;
const DIGITS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const spokenWords = (said) => tokens(said.toLowerCase().replace(/[1-8]/g, (d) => DIGITS[d - 1]).replace(/[^a-z ]/g, ' '));
const words = (text) => text.replace(/\[unk\]/g, ' ').trim().split(/\s+/).filter(Boolean);
const NATO = /^(bravo|charlie|delta|echo|foxtrot|golf|hotel)$/;

// The app never says "bravo" or "echo", so those are always you. (Its "A" can sound like "alpha".)
const isEcho = (word, said) => !NATO.test(word) && said.some((s) => swap(tokens(word)[0], s) <= 0.5);

export function isInterruption(heard, saidText) {
  const said = spokenWords(saidText);
  const mine = words(heard).filter((w) => !isEcho(w, said));
  return mine.some((w) => STRONG.test(w)) || mine.length >= 2;
}

// "knight c six echo four" while the app said "knight C 6" -> "echo four"
export function withoutEcho(result, saidText) {
  const said = spokenWords(saidText);
  let i = 0;
  while (i < result.words.length && (result.words[i].word === '[unk]' || isEcho(result.words[i].word, said))) i++;
  const rest = result.words.slice(i);
  return { words: rest, text: rest.map((w) => w.word).join(' '), conf: Math.min(1, ...rest.map((w) => w.conf)) };
}
