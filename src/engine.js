// Stockfish in a Web Worker, plus easier levels that sometimes play a random move.
export const LEVELS = [
  { name: 'Easy 1', skill: 0, random: 0.6 },
  { name: 'Easy 2', skill: 0, random: 0.35 },
  { name: 'Easy 3', skill: 0, random: 0.15 },
  ...Array.from({ length: 21 }, (_, i) => ({ name: `Stockfish ${i}`, skill: i, random: 0 })),
];

export class Engine {
  constructor(url) {
    this.waiters = [];
    this.worker = new Worker(url);
    this.worker.onmessage = (e) => {
      const line = String(e.data);
      const i = this.waiters.findIndex((w) => line.startsWith(w.prefix));
      if (i >= 0) this.waiters.splice(i, 1)[0].resolve(line);
    };
    this.failed = new Promise((_, reject) => {
      this.worker.onerror = (e) => reject(new Error(`Stockfish could not start: ${e.message ?? ''}`));
    });
    this.failed.catch(() => {});
    this.queue = this.command('uci', 'uciok');
  }

  command(text, prefix) {
    const answer = new Promise((resolve) => this.waiters.push({ prefix, resolve }));
    this.worker.postMessage(text);
    return Promise.race([answer, this.failed]);
  }

  // One search at a time. Returns a move like "e7e5" or "e7e8q".
  bestMove(chess, level) {
    if (Math.random() < level.random) {
      const all = chess.moves({ verbose: true });
      return Promise.resolve(all[Math.floor(Math.random() * all.length)].lan);
    }
    const fen = chess.fen();
    const run = async () => {
      this.worker.postMessage(`setoption name Skill Level value ${level.skill}`);
      await this.command('isready', 'readyok');
      this.worker.postMessage(`position fen ${fen}`);
      const line = await this.command(`go movetime ${200 + level.skill * 60}`, 'bestmove');
      return line.split(' ')[1];
    };
    const result = this.queue.then(run);
    this.queue = result.catch(() => {});
    return result;
  }
}
