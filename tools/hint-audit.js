// Plays games as a beginner who follows "Best moves", and compares what the
// board showed with how the coach then grades it. Also prints the questions,
// answers and explanations the coach gave, to read through.
//   node tools/hint-audit.js --gen [--games 24] [--visits 400] [--every 4]   play the games (cached in local/)
//   node tools/hint-audit.js                    how often a shown move is graded a mistake
//   node tools/hint-audit.js --text             every coach question and explanation, counted
//   node tools/hint-audit.js --game 0           one game, turn by turn
// --file name picks another cache; --seed n plays different games. Reports use the current code on the
// cached reads (one player turn in --every, so the sample is many games at little cost), so a change to hints, grades or wording can be measured
// on the same games without playing them again.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { BLACK, WHITE, PASS, ptName } from '../src/board.js';
import { Game } from '../src/game.js';
import { LEVELS, LEVEL_BATCH, chooseKataMove, shouldPass, gradeMove, reviewNeeded, preferUsefulMove, readRecipe } from '../src/coach.js';
import { buildPosition } from '../src/recipe.js';
import { moveFacts } from '../src/explain.js';
import { hintsFor, hintNotes, gradeFrom } from '../src/hints.js';
import { levelGrade, verdict, describe, betterLine } from '../src/wording.js';
import { pickQuestions, gradeAnswer, fewLibertiesNote } from '../src/questions.js';
import { priceMove, shouldChallenge, buildChallenge, startingAreas } from '../src/challenge.js';
import { KataSearch } from '../src/katago/search.js';
import { Evaluator } from '../src/katago/evaluator.js';
import { loadNet } from './katago-node.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const flag = k => process.argv.includes('--' + k);
const PARTIAL = [48, 120]; // visits at which a player who doesn't wait sees the hints
const rng = seed => { let r = (seed * 2654435761) >>> 0 || 1; return () => { r ^= r << 13; r ^= r >>> 17; r ^= r << 5; return (r >>> 0) / 4294967296; }; };

// ------------------------------------------------------------------ playing

// The hints the app shows once `reads` (Map-like: move -> read after it) are in.
const hintList = (an, board, reads = {}, { done = true, level = 'beginner' } = {}) => hintsFor({ an: { ...an, engine: 'katago' }, done, board, read: m => reads[m], level });

const slim = r => ({ ...r, policy: undefined, moves: r.moves.map(m => ({ ...m })), allMoves: undefined });

async function playGame({ id, seed, visits, level, human, every }) {
  const { net } = await loadNet(), rand = rng(seed), evaluator = new Evaluator(net, { rand });
  const game = new Game({ komi: 7 }), turns = [];
  const search = recipe => new KataSearch(buildPosition(recipe), { komi: 7, evaluator, batch: 4 });
  const read = async (w, n = visits) => { const s = search(readRecipe(game, w)); await s.run(n); return slim(preferUsefulMove(s.results(40))); };
  let turn = id; // games start sampling at different turns
  while (!game.isOver() && game.current.depth < 70) {
    const node = game.current;
    if (game.toPlay !== human) {
      const s = new KataSearch(buildPosition(game.recipe(node)), { komi: 7, evaluator, batch: LEVEL_BATCH });
      await s.run(LEVELS[level].kata.visits);
      const r = s.results(60);
      const move = shouldPass(game, r, game.toPlay) ? PASS : chooseKataMove(r, LEVELS[level].kata, rand);
      game.play(move !== PASS && !game.check(move).ok ? PASS : move);
      continue;
    }
    const s = search(game.recipe(node)), partial = [];
    if (turn++ % every) { // not sampled: a quick read is enough to choose from the hints
      await s.run(PARTIAL[0]);
      const list = hintList(s.results(40), node.board).map(h => h.move);
      if (!list.length) break;
      game.play(list[(rand() * list.length) | 0]);
      continue;
    }
    for (const n of PARTIAL) { await s.run(n - s.playouts); partial.push(slim(s.results(40))); }
    await s.run(visits - s.playouts);
    const root = slim(preferUsefulMove(s.results(40)));
    if (root.moves[0].move === PASS) break;
    // Everything a hint could show, read as the coach reads it once played.
    const wanted = new Set([root, ...partial].flatMap(an => an.moves.filter(m => m.move !== PASS && m.visits >= Math.max(3, an.moves[0].visits * 0.03)).slice(0, 7).map(m => m.move)));
    const after = {};
    const readAfter = async m => { if (!after[m]) after[m] = await read({ kind: 'after', base: node, move: m }); };
    for (const m of wanted) await readAfter(m);
    // The learner: mostly a move the hints show, sometimes their own idea.
    const shown = hintList(root, node.board, after).map(h => h.move);
    const own = chooseKataMove({ policy: s.results().policy }, LEVELS[1].kata, rand);
    const move = rand() < 0.65 || own === PASS || !game.check(own).ok ? shown[(rand() * shown.length) | 0] : own;
    await readAfter(move);
    wanted.add(move);
    for (const m of wanted) {
      const other = reviewNeeded(gradeMove(root, after[m], m), root);
      if (other != null) await readAfter(other);
    }
    const third = Math.round(visits / 3);
    const threat = node.parent ? await read({ kind: 'threat', node }, third) : null; // the opponent moving next
    const next = game.play(move);
    turns.push({ depth: node.depth, partial, root, after, threat, move, own: move === own,
      reads: { threat: await read({ kind: 'threat', node: next }, third), baseline: await read({ kind: 'baseline', node: next }, third) } });
  }
  const moves = [];
  for (let n = game.current; n.parent; n = n.parent) moves.unshift(n.move);
  return { id, level, human, moves, turns };
}

if (!isMainThread) parentPort.on('message', async job => parentPort.postMessage(await playGame(job)));

async function gen(path) {
  const n = +arg('games', 24), visits = +arg('visits', 400), base = +arg('seed', 1);
  // Mostly the default level (Sprout), with its neighbors; mostly Black.
  const jobs = Array.from({ length: n }, (_, i) => ({ id: i, seed: base * 1000 + i, visits, every: +arg('every', 4), level: [2, 1, 2, 3][i % 4], human: i % 3 === 2 ? WHITE : BLACK }));
  const out = [], workers = Math.min(n, +arg('workers', Math.max(1, Math.floor(cpus().length * 0.75))));
  await Promise.all(Array.from({ length: workers }, () => new Promise((done, fail) => {
    const w = new Worker(new URL(import.meta.url));
    const next = () => { const job = jobs.shift(); if (job) w.postMessage(job); else { w.terminate(); done(); } };
    w.on('message', g => { out.push(g); console.log(`game ${g.id}: ${g.turns.length} turns`); next(); });
    w.on('error', fail);
    next();
  })));
  mkdirSync(new URL('../local/', import.meta.url), { recursive: true });
  writeFileSync(path, JSON.stringify(out.sort((a, b) => a.id - b.id)));
}

// ------------------------------------------------------------------ reporting

const plain = html => html.replace(/<[^>]+>/g, '');
const pct = (a, b) => `${a}/${b} (${(100 * a / Math.max(1, b)).toFixed(1)}%)`;

// The grade the app gives `move` in this turn, or null when it wasn't read.
const gradeIn = (t, move) => gradeFrom(t.root, move, m => t.after[m]).grade;

// Every player turn: { g, t, node, next, board }.
function* turnsOf(games) {
  for (const g of games) {
    const game = new Game({ komi: 7 }), nodes = [game.root];
    for (const m of g.moves) nodes.push(game.play(m));
    for (const t of g.turns) yield { g, t, game, node: nodes[t.depth], next: nodes[t.depth + 1], board: nodes[t.depth].board };
  }
}

const t90 = r => r.raw >= 0.895; // shown as 90% or more before the labels changed

function hintReport(games, level) {
  const sets = {
    'finished reads': (t, b) => hintList(t.root, b, t.after, { level }),
    'read of the position alone': (t, b) => hintList(t.root, b, {}, { level }),
    ...Object.fromEntries(PARTIAL.map((n, i) => [`first ${n} visits`, (t, b) => hintList(t.partial[i], b, {}, { done: false, level })])),
  };
  for (const [name, pick] of Object.entries(sets)) {
    const rows = [];
    let turns = 0;
    for (const { t, board, node, g } of turnsOf(games)) {
      turns++;
      const seen = new Set();
      for (const h of pick(t, board)) {
        if (seen.has(h.rank)) continue; // mirror images
        seen.add(h.rank);
        const grade = gradeIn(t, h.move);
        if (!grade) { rows.push({ h, unread: true }); continue; }
        const { shown } = priceMove({ board, move: h.move, grade, reads: { before: t.root, after: t.after[h.move] }, level });
        const top = t.root.moves[0];
        rows.push({ h, raw: (t.root.moves.find(m => m.move === h.move) || {}).winrate, grade, shown, game: g.id, depth: node.depth, win: grade.winrate, before: top.winrate });
      }
    }
    const read = rows.filter(r => !r.unread), bad = read.filter(r => r.shown.flagged);
    const high = read.filter(r => t90(r));
    console.log(`\n== ${level}, hints from the ${name}: ${turns} turns, ${(rows.length / turns).toFixed(1)} moves shown each, ${rows.length - read.length} unread`);
    console.log(`  shown, then graded a mistake:        ${pct(bad.length, read.length)}`);
    console.log(`  the same, the first (green) move:    ${pct(bad.filter(r => r.h.rank === 0).length, read.filter(r => r.h.rank === 0).length)}`);
    if (high.length) console.log(`  the same, moves that win 90% or more: ${pct(high.filter(r => r.shown.flagged).length, high.length)}`);
    console.log(`  turns with a shown "mistake":        ${pct(new Set(bad.map(r => `${r.game}:${r.depth}`)).size, turns)}`);
    if (flag('verbose')) for (const r of bad) console.log(`    game ${r.game} move ${r.depth + 1} ${ptName(r.h.move)} (${r.h.label} ${r.h.sub}, rank ${r.h.rank + 1}): ${r.shown.label}, loses ${r.grade.ptLoss.toFixed(1)} pts and ${(r.grade.wrLoss * 100).toFixed(0)}% against ${ptName(r.grade.bestMove)}`);
  }
}

// What the coach says and asks on every turn, for reading through.
function textReport(games, level, only) {
  const rand = rng(7), counts = new Map();
  const say = (kind, text) => { const k = `${kind}: ${text.replace(/\b[A-HJ][1-9]\b/g, '@').replace(/\b\d+\b/g, '#')}`; counts.set(k, (counts.get(k) || 0) + 1); };
  let silent = 0, graded = 0, turns = 0, reasoned = 0, reminded = 0;
  for (const { g, t, node, next, board } of turnsOf(games)) {
    if (only != null && g.id !== only) continue;
    const log = (kind, text) => { say(kind, text); if (only != null) console.log(`   ${kind}: ${text}`); };
    if (only != null) console.log(`\n${board}\nmove ${node.depth + 1}, ${g.human === BLACK ? 'Black' : 'White'} (you) plays ${ptName(t.move)}${t.own ? ' (own idea)' : ' (from the hints)'}`);
    const game = { check: p => ({ ok: board.isLegal(p) }) };
    const ctx = { board, me: g.human, analysis: t.root, threat: t.threat, check: game.check, depth: node.depth, level, lastMove: node.parent ? node.move : null };
    const { questions } = pickQuestions(ctx, { random: rand });
    for (const q of questions) {
      log('ask', `${q.text} | ${q.help || ''}`);
      const answer = q.input === 'groups' ? (q.targets.length ? { items: q.targets } : { none: true }) : q.input === 'choice' ? { value: q.choices[0].value } : { items: [t.move] };
      log('  answered', gradeAnswer(q, answer).text);
    }
    const low = fewLibertiesNote(ctx);
    if (low) { reminded++; log('reminder', low); }
    for (const a of startingAreas(ctx, hintList(t.root, board, t.after, { level }))) log('area', `${a.name}: ${a.fact}`);
    if (only != null) console.log(`   hints: ${hintList(t.root, board, t.after, { level }).map(h => `${ptName(h.move)} ${h.label} ${h.sub}`).join(', ')}`);
    const hints = hintList(t.root, board, t.after, { level });
    const notes = hintNotes(hints, { an: t.root, board, read: m => t.after[m], baseline: t.threat, level, you: g.human }).map(plain);
    turns++;
    if (notes.some(n => n.includes('(best)'))) reasoned++;
    for (const n of notes) log('hint why', n);
    for (let i = notes.length; i < new Set(hints.map(h => h.rank)).size; i++) log('hint why', '(nothing)');
    const grade = gradeIn(t, t.move);
    if (!grade) continue;
    const priced = priceMove({ board, move: t.move, grade, reads: { before: t.root, after: t.after[t.move] }, level });
    if (shouldChallenge(priced)) for (const attempt of [1, 2]) log(`challenge ${attempt}`, buildChallenge({ check: priced, board, level, attempt }).text);
    const facts = moveFacts({ before: board, after: next.board, move: t.move, reads: { before: t.root, after: t.after[t.move], ...t.reads } });
    const shown = levelGrade(grade, level, facts);
    log('grade', `${shown.label}. ${plain(verdict(grade, level, shown))}`);
    const lines = describe(facts, { level, mover: g.human, you: g.human, shown });
    if (shown.flagged) {
      const line = betterLine(board, grade.bestMove, { level, you: g.human, reads: { before: t.root, after: t.after[grade.bestMove], baseline: t.reads.baseline, played: t.after[t.move] } });
      if (line) lines.push(line);
    }
    graded++;
    if (!lines.length) { silent++; log('  why', `(nothing) [${shown.label}]`); }
    for (const l of lines) log('  why', plain(l));
  }
  if (only == null) for (const [k, n] of [...counts].sort((a, b) => a[0].split(':')[0].localeCompare(b[0].split(':')[0]) || b[1] - a[1])) console.log(`${String(n).padStart(4)}  ${k}`);
  console.log(`\nbest moves shown with a reason: ${pct(reasoned, turns)}`);
  console.log(`turns with a reminder about 2 liberties: ${pct(reminded, turns)}`);
  console.log(`graded moves with no reason given: ${pct(silent, graded)}`);
}

if (isMainThread) {
  const path = new URL(`../local/${arg('file', 'hint-audit')}.json`, import.meta.url);
  if (flag('gen')) await gen(path);
  const games = JSON.parse(readFileSync(path, 'utf8')), level = arg('level', 'beginner');
  if (arg('game') != null) textReport(games, level, +arg('game'));
  else if (flag('text')) textReport(games, level);
  else hintReport(games, level);
}
