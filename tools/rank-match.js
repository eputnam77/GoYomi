// Estimates each level's rank, by playing it against KataGo's human network,
// which learned from people's games and chooses moves as a given rank would.
//
//   node tools/rank-match.js --kata <KataGo's python folder> --net <b18c384nbt-humanv0.ckpt>
//        --games 40 4:8k 4:5k 5:2k            levels count from 1 (Pebble)
//
// KataGo's source: github.com/lightvector/KataGo (v1.16.4, python/). The network
// is in its v1.15.0 release. Needs Python with PyTorch. The human side samples
// its moves as KataGo's gtp_human5k_example.cfg does. It learned mostly from
// 19×19 games, so a rank found here on 9×9 is an estimate.
import { fork, spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { BLACK, WHITE, PASS, ptName, parsePt } from '../src/board.js';
import { Search, seed, rand } from '../src/mcts.js';
import { Game } from '../src/game.js';
import { LEVELS, estimateDead, shouldPass } from '../src/coach.js';
import { buildPosition } from '../src/recipe.js';
import { Evaluator } from '../src/katago/evaluator.js';
import { KataSearch } from '../src/katago/search.js';
import { loadNet } from './katago-node.js';
import { levelMove } from './play-level.js';

const KOMI = 7, MAX_MOVES = 160;

// One of the moves, by the chances the network gives. From gtp_human5k_example.cfg:
// moves under 1% are damped a little, so rare slips aren't more common than in real games.
function sample(chances, legal, depth) {
  const temp = 0.70 + 0.15 * 0.5 ** (depth / 80 * 19 / 9);
  const moves = Object.entries(chances).filter(([name]) => legal(name));
  const weights = moves.map(([, p]) => p >= 0.01 ? p : 0.01 * (p / 0.01) ** (1 / temp));
  let left = rand() * weights.reduce((a, b) => a + b, 0);
  const i = weights.findIndex(w => (left -= w) < 0);
  return moves[Math.max(i, 0)]?.[0] ?? 'pass';
}

if (process.send) {
  // A worker: plays the games it is sent, asking the main process for human moves.
  const evaluator = new Evaluator((await loadNet()).net, { rand });
  let answer = null;
  const askHuman = (rank, moves) => new Promise(resolve => { answer = resolve; process.send({ rank, moves }); });
  const play = async ({ level, rank, index }) => {
    seed(index * 7919 + level * 104729 + rank.charCodeAt(0) + 1);
    const game = new Game({ komi: KOMI }), names = [], ours = index % 2 ? WHITE : BLACK, lv = LEVELS[level - 1];
    while (!game.isOver() && game.current.depth < MAX_MOVES) {
      let move;
      if (game.toPlay === ours) ({ move } = await levelMove(game, lv, { evaluator, komi: KOMI }));
      else {
        const chances = await askHuman(rank, names);
        const legal = name => name !== 'pass' && game.check(parsePt(name)).ok;
        move = chances.pass > 0.5 ? PASS : parsePt(sample(chances, legal, game.current.depth));
        // After a pass, the human ends the game as the app's own players do.
        if (move !== PASS && game.current.parent && game.board.lastMove === PASS) {
          const s = new KataSearch(buildPosition(game.recipe()), { komi: KOMI, evaluator, batch: 8 });
          await s.run(33);
          if (shouldPass(game, s.results(60), game.toPlay)) move = PASS;
        }
      }
      if (!game.play(move)) throw new Error(`${ptName(move)} isn't legal`);
      names.push(move === PASS ? 'pass' : ptName(move));
    }
    const final = game.board.clone(); final.passes = 0;
    const s = new Search(final, { komi: KOMI }); s.run(4000);
    const { winner } = game.score(estimateDead(game.board, s.results().ownership));
    return { score: winner === ours ? 1 : winner ? 0 : 0.5, moves: game.current.depth };
  };
  process.on('message', message => {
    if (message.chances) answer(message.chances);
    else play(message).then(result => process.send({ result }), error => process.send({ error: error.stack }));
  });
  process.send({ free: true });
} else {
  const args = process.argv.slice(2);
  const take = (name, otherwise) => { const i = args.indexOf(`--${name}`); return i < 0 ? otherwise : args.splice(i, 2)[1]; };
  const kata = take('kata'), net = take('net'), total = +take('games', 40), jobs = +take('jobs', Math.floor(availableParallelism() / 2));
  const human = spawn('python', [fileURLToPath(new URL('human-net.py', import.meta.url)), kata, net], { stdio: ['pipe', 'pipe', 'inherit'] });
  human.on('exit', code => { console.error(`The human network stopped (${code})`); process.exit(1); });
  const asked = new Map();
  let id = 0;
  await new Promise(ready => createInterface({ input: human.stdout }).on('line', line => {
    const message = JSON.parse(line);
    if (message.ready) return ready();
    asked.get(message.id).send({ chances: message.chances });
    asked.delete(message.id);
  }));
  const matches = args.map(text => { const [level, rank] = text.split(':'); return { text, level: +level, rank, scores: [], moves: 0 }; });
  const games = matches.flatMap(match => Array.from({ length: total }, (_, index) => ({ match, index })));
  const report = ({ level, rank, scores, moves }) => {
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length, elo = p => Math.round(-400 * Math.log10(1 / Math.min(0.99, Math.max(0.01, p)) - 1));
    const error = Math.sqrt(Math.max(mean * (1 - mean), 0.02) / scores.length);
    console.log(`${LEVELS[level - 1].name.padEnd(9)} against ${rank.padEnd(3)}  ${Math.round(100 * mean)}% of ${scores.length}  ${elo(mean)} Elo (${elo(mean - 2 * error)} to ${elo(mean + 2 * error)})  ${Math.round(moves / scores.length)} moves`);
  };
  await Promise.all(Array.from({ length: Math.min(jobs, games.length) }, () => new Promise(done => {
    const worker = fork(fileURLToPath(import.meta.url));
    let current = null;
    const next = () => {
      current = games.shift();
      if (!current) { worker.kill(); return done(); }
      worker.send({ level: current.match.level, rank: current.match.rank, index: current.index });
    };
    worker.on('message', message => {
      if (message.moves) { asked.set(++id, worker); return human.stdin.write(JSON.stringify({ id, rank: message.rank, moves: message.moves }) + '\n'); }
      if (message.error) { console.error(message.error); process.exit(1); }
      if (message.result) {
        const { match } = current;
        match.scores.push(message.result.score); match.moves += message.result.moves;
        if (match.scores.length === total) report(match);
      }
      next();
    });
  })));
  process.exit(0);
}
