// Turns spoken or typed words into chess moves, and moves into spoken words.
const PIECES = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', night: 'n', pawn: 'p' };
const NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const NATO = { alpha: 'a', alfa: 'a', bravo: 'b', charlie: 'c', delta: 'd', echo: 'e', foxtrot: 'f', golf: 'g', hotel: 'h' };
const NUMBERS = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8' };
const CAPTURE = new Set(['takes', 'take', 'captures', 'capture', 'x']);
const COMMANDS = {
  repeat: 'repeat', 'say again': 'repeat', undo: 'undo', 'take back': 'undo', resign: 'resign',
  'new game': 'new', peek: 'peek', 'show board': 'peek', 'hide board': 'hide', yes: 'yes', no: 'no',
};

export function parseCommand(text) {
  return COMMANDS[text.toLowerCase().replace(/\[unk\]/g, '').trim().replace(/\s+/g, ' ')] ?? null;
}

// Words -> { castle } or { piece, fromFile, fromRank, to, capture, promotion }. null = not a move.
export function parseWords(text) {
  const words = text.toLowerCase().replace(/\[unk\]/g, ' ').trim().split(/\s+/);
  if (words.some((w) => w.startsWith('castl'))) {
    const long = words.includes('long') || words.includes('queen');
    const short = words.includes('short') || words.includes('king');
    return { castle: long ? 'q' : short ? 'k' : 'any' };
  }
  let piece = null, promotion = null, capture = false, coords = '';
  for (const w of words) {
    if (PIECES[w]) {
      if (/[a-h][18]$/.test(coords)) promotion = PIECES[w];
      else if (!coords && !piece) piece = PIECES[w];
      else return null;
    } else if (CAPTURE.has(w)) capture = true;
    else if (/^[a-h]$/.test(w)) coords += w;
    else if (/^[1-8]$/.test(w)) coords += w;
    else if (NATO[w]) coords += NATO[w];
    else if (NUMBERS[w]) coords += NUMBERS[w];
  }
  const m = coords.match(/^([a-h])?([1-8])?([a-h][1-8])$/);
  if (!m) return null;
  return { piece, fromFile: m[1] ?? null, fromRank: m[2] ?? null, to: m[3], capture, promotion };
}

// Typed text such as "Nf3", "nf3", "e4", "exd5", "e2e4", "O-O", or plain words.
export function parseTyped(text) {
  const t = text.trim();
  if (/^[o0]-?[o0]-?[o0][+#]?$/i.test(t)) return { castle: 'q' };
  if (/^[o0]-?[o0][+#]?$/i.test(t)) return { castle: 'k' };
  const m = t.match(/^([KQRBNkqrn])?([a-h])?([1-8])?(x)?-?([a-h][1-8])=?([QRBNqrbn])?[+#]?$/);
  if (m) {
    return {
      piece: m[1]?.toLowerCase() ?? null, fromFile: m[2] ?? null, fromRank: m[3] ?? null,
      capture: !!m[4], to: m[5], promotion: m[6]?.toLowerCase() ?? null,
    };
  }
  return parseWords(t.replace(/([a-h])([1-8])/gi, ' $1 $2 '));
}

function matches(spec, legal) {
  if (spec.castle) {
    return legal.filter((m) => (m.flags.includes('k') && spec.castle !== 'q') || (m.flags.includes('q') && spec.castle !== 'k'));
  }
  let found = legal.filter((m) => m.to === spec.to
    && (!spec.fromFile || m.from[0] === spec.fromFile)
    && (!spec.fromRank || m.from[1] === spec.fromRank)
    && (!spec.capture || m.captured));
  if (spec.piece) found = found.filter((m) => m.piece === spec.piece);
  else if (!(spec.fromFile && spec.fromRank)) {
    // No piece named: a pawn move. "Takes d5" may also be the only piece that can take there.
    const pawns = found.filter((m) => m.piece === 'p');
    found = pawns.length || !spec.capture || spec.fromFile ? pawns : found;
  }
  if (found.some((m) => m.promotion)) found = found.filter((m) => m.promotion === (spec.promotion ?? 'q'));
  else if (spec.promotion) found = [];
  return found;
}

// -> { move } | { ambiguous: [...] } | { illegal: true }
export function resolveMove(spec, legal) {
  const found = matches(spec, legal);
  if (found.length === 1) return { move: found[0] };
  if (found.length > 1) return { ambiguous: found };
  return { illegal: true };
}

const saySquare = (s) => `${s[0].toUpperCase()} ${s[1]}`;

export function specToSpeech(spec) {
  if (spec.castle) return 'Castling';
  const from = [spec.fromFile?.toUpperCase(), spec.fromRank].filter(Boolean).join(' ');
  const text = [spec.piece && NAMES[spec.piece], from, spec.capture && 'takes', saySquare(spec.to)].filter(Boolean).join(' ');
  return text[0].toUpperCase() + text.slice(1);
}

// chess.js verbose move -> "knight takes E 5, check"
export function moveToSpeech(m) {
  let s;
  if (m.flags.includes('k')) s = 'castles short';
  else if (m.flags.includes('q')) s = 'castles long';
  else {
    const hint = m.san.replace(/[+#]/g, '').replace(/=.$/, '').replace(/^[KQRBN]/, '').replace('x', '').slice(0, -2);
    const parts = [];
    if (m.piece !== 'p') parts.push(NAMES[m.piece]);
    if (hint) parts.push(hint.toUpperCase().split('').join(' '));
    if (m.captured) parts.push('takes');
    parts.push(saySquare(m.to));
    s = parts.join(' ');
    if (m.flags.includes('e')) s += ' en passant';
    if (m.promotion) s += `, promotes to ${NAMES[m.promotion]}`;
  }
  if (m.san.endsWith('#')) s += ', checkmate';
  else if (m.san.endsWith('+')) s += ', check';
  return s;
}

// Phrases the recogniser is allowed to hear.
export function buildGrammar() {
  const files = [...'abcdefgh'];
  const nato = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'];
  const ranks = Object.keys(NUMBERS);
  const pieces = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
  const out = [];
  for (const set of [files, nato]) for (const f of set) {
    for (const r of ranks) {
      out.push(`${f} ${r}`, `takes ${f} ${r}`);
      for (const p of pieces) out.push(`${p} ${f} ${r}`, `${p} takes ${f} ${r}`);
    }
    for (const g of set) out.push(`${f} takes ${g} four`, `knight ${f} ${g} two`, `rook ${f} ${g} one`);
    for (const r of ['one', 'eight']) for (const p of ['queen', 'rook', 'bishop', 'knight']) out.push(`${f} ${r} ${p}`);
    for (const r of ranks) out.push(`${f} two ${f} ${r}`, `rook ${r} ${f} ${r}`);
  }
  out.push('castle', 'castles', 'castle short', 'castle long', 'castle king side', 'castle queen side',
    'castles short', 'castles long', 'castles king side', 'castles queen side');
  out.push(...Object.keys(COMMANDS), '[unk]');
  return [...new Set(out)];
}

const FILE_WORDS = Object.fromEntries(Object.entries(NATO).filter(([w]) => w !== 'alfa').map(([w, f]) => [f, w]));
const RANK_WORDS = Object.fromEntries(Object.entries(NUMBERS).map(([w, d]) => [d, w]));

// Only the ways to say moves that are legal right now. Far fewer look-alikes than buildGrammar().
export function buildTurnGrammar(legal) {
  const out = new Set(['[unk]', ...Object.keys(COMMANDS)]);
  for (const m of legal) {
    if (m.flags.includes('k')) { ['castle', 'castle short', 'castle king side', 'castles short', 'castles king side'].forEach((p) => out.add(p)); }
    if (m.flags.includes('q')) { ['castle', 'castle long', 'castle queen side', 'castles long', 'castles queen side'].forEach((p) => out.add(p)); }
    for (const file of [(f) => f, (f) => FILE_WORDS[f]]) {
      const to = `${file(m.to[0])} ${RANK_WORDS[m.to[1]]}`;
      const from = file(m.from[0]);
      const rank = RANK_WORDS[m.from[1]];
      const end = m.promotion ? ` ${NAMES[m.promotion]}` : '';
      const starts = m.piece === 'p' ? ['', 'pawn '] : [`${NAMES[m.piece]} `];
      const twins = legal.some((o) => o.to === m.to && o.piece === m.piece && o.from !== m.from);
      for (const s of starts) {
        if (m.captured) {
          out.add(`${s}takes ${to}${end}`);
          if (m.piece === 'p') out.add(`${s}${from} takes ${to}${end}`);
        }
        if (!m.captured || m.piece !== 'p') out.add(`${s}${to}${end}`);
        if (m.piece !== 'p' && twins) for (const x of m.captured ? ['', 'takes '] : ['']) {
          out.add(`${s}${from} ${x}${to}`);
          out.add(`${s}${rank} ${x}${to}`);
        }
      }
      out.add(`${from} ${rank} ${to}${end}`);
    }
  }
  return [...out];
}
