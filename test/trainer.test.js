// The coached turn: questions, challenges, the turn's stages, the controller
// that runs them on a game, and what's remembered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board, BLACK, WHITE, PASS, POINTS, parsePt, ptName } from '../src/board.js';
import { Game } from '../src/game.js';
import { gradeMove } from '../src/coach.js';
import { buildQuestion, gradeAnswer, gradeVerify, pickQuestions, endangered, targets, STEPS, fewLibertiesNote } from '../src/questions.js';
import { priceMove, shouldChallenge, buildChallenge, startingAreas, mayPass, openingAdvice, recoveredNote } from '../src/challenge.js';
import { initialTurn, turnReducer } from '../src/turn.js';
import { createTrainer } from '../src/trainer.js';
import { trainingStore, missWeights, focusAfter, focusFor, reviewOf } from '../src/training.js';
import { trainerHtml, reviewHtml, boardNoteHtml } from '../src/panel.js';

const P = parsePt;
const even = POINTS.map(() => 0);
const read = (toPlay, moves, { score = moves[0] ? moves[0].score : 0, ownership = even, playouts = 1000 } = {}) => ({
  toPlay, score, ownership, playouts, winrate: moves[0] ? moves[0].winrate : 0.5,
  moves: moves.map(m => ({ visits: 400, winrate: 0.5, score: 0, pv: [], ...m, move: typeof m.move === 'string' ? P(m.move) : m.move })),
});

// Black's stone at C7 is in atari (B7, C8, D7 are White's); White's F3 is in atari at F2.
const rows = [
  '.........', '..O......', '.OXO.....', '.........', '.........', '.....X...', '....XOX..', '.........', '.........',
];
const board = () => { const b = Board.fromRows(rows, BLACK); b.moveCount = 12; return b; };
const ctx = (over = {}) => ({ board: board(), me: BLACK, analysis: read(BLACK, [{ move: 'C6', score: 5 }]), threat: read(WHITE, [{ move: 'C6', score: -5 }]),
  check: () => ({ ok: true }), depth: 12, level: 'beginner', lastMove: P('D7'), ...over });

test('safety and attack: groups in atari are found, and answers judged against them', () => {
  assert.deepEqual(endangered(ctx()).map(g => g.id), [P('C7')]);
  assert.deepEqual(targets(ctx()).map(g => g.id), [P('F3')]);
  const q = buildQuestion('safety', ctx());
  assert.equal(gradeAnswer(q, { items: [P('C7')] }).result, 'right');
  const none = gradeAnswer(q, { none: true });
  assert.equal(none.result, 'wrong');
  assert.match(none.text, /C7/);
  // A worry the coach can't disprove is advice, never "wrong".
  const quiet = buildQuestion('safety', ctx({ board: Board.fromRows([...rows.slice(0, 2), '..X......', ...rows.slice(3)], BLACK), threat: null }));
  assert.equal(gradeAnswer(quiet, { items: [quiet.groups[0].id] }).result, 'advice');
  assert.equal(gradeAnswer(quiet, { none: true }).result, 'right');
});

test('a capture that ko forbids is no target, and stones already lost are not asked about', () => {
  assert.equal(targets(ctx({ check: () => ({ ok: false, reason: 'ko' }) })).length, 0);
  const own = POINTS.map(() => -0.9);
  assert.equal(endangered(ctx({ analysis: read(BLACK, [{ move: 'E5' }], { ownership: own }) })).length, 0);
});

test('a two-liberty chase that the read says fails is not claimed', () => {
  // White's stone at C1 can be laddered along the edge on the board alone.
  const b = Board.fromRows(['.........', '.........', '.........', '.........', '.........', '.........', '.........', '..XX.....', '.X.O.....'], BLACK);
  const id = P('D1'), says = v => read(BLACK, [{ move: 'E5' }], { ownership: POINTS.map(() => v) });
  assert.deepEqual(targets(ctx({ board: b, analysis: says(0) })).map(g => g.id), [id]);
  assert.deepEqual(targets(ctx({ board: b, analysis: says(-0.5) })), []); // White expected to live
});

test('biggest area: another area is wrong only when a read shows it is much smaller', () => {
  const c = ctx({ analysis: read(BLACK, [{ move: 'G7', score: 8 }, { move: 'B2', score: 1, visits: 40 }]) });
  const q = buildQuestion('big', c);
  assert.equal(gradeAnswer(q, { items: [P('H8')] }).result, 'right');
  assert.equal(gradeAnswer(q, { items: [P('A1')] }).result, 'wrong');
  assert.equal(gradeAnswer(q, { items: [P('A9')] }).result, 'advice'); // not read
});

test('who is ahead: judged from the player\'s side', () => {
  const q = buildQuestion('count', ctx({ me: WHITE, analysis: read(WHITE, [{ move: 'E5' }], { score: 10 }) }));
  assert.equal(gradeAnswer(q, { value: 'ai' }).result, 'right');
  assert.equal(gradeAnswer(q, { value: 'me' }).result, 'wrong');
});

test('verify: the expected reply is judged by the read after the move', () => {
  const after = read(WHITE, [{ move: 'E4', score: -3, visits: 900 }]);
  const q = { move: P('E5') };
  assert.equal(gradeVerify(q, { items: [P('E4')] }, after).result, 'right');
  assert.equal(gradeVerify(q, { items: [P('A1')] }, after).result, 'wrong');
  assert.equal(gradeVerify(q, { none: true }, after).result, 'wrong');
  assert.equal(gradeVerify(q, { items: [P('A1')] }, undefined).text, '');
});

test('picking questions: every turn has one to three, in order, and none at the start', () => {
  for (let i = 0; i < 200; i++) {
    const { questions, after } = pickQuestions(ctx());
    const n = questions.length + (after ? 1 : 0);
    assert.ok(n >= 1 && n <= 3);
    assert.equal(new Set(questions.map(q => q.step)).size, questions.length);
  }
  assert.deepEqual(pickQuestions(ctx({ depth: 0 })), { questions: [], after: null });
  assert.deepEqual(pickQuestions(ctx(), { often: 'stop' }), { questions: [], after: null });
  // Before any read is in, it still works.
  pickQuestions(ctx({ analysis: null, threat: null }));
});

test('picking questions: a step often missed is asked more, one just asked less', () => {
  const share = options => { let n = 0; for (let i = 0; i < 1500; i++) if (pickQuestions(ctx(), options).questions.some(q => q.step === 'plan')) n++; return n / 1500; };
  const normal = share({});
  assert.ok(share({ misses: { plan: 4 } }) > normal + 0.1);
  assert.ok(share({ recent: ['plan'] }) < normal - 0.1);
});

// Black plays elsewhere (H8) while C7 can be captured.
function blunder(level = 'beginner') {
  const b = board(), move = P('H8');
  const before = read(BLACK, [{ move: 'C6', score: 8, winrate: 0.8 }], { ownership: POINTS.map(p => p === P('C7') ? 0.8 : 0) });
  const after = read(WHITE, [{ move: 'C6', score: -6, winrate: 0.9, visits: 900 }], { ownership: POINTS.map(p => p === P('C7') ? -0.9 : 0) });
  return { b, before, after, check: priceMove({ board: b, move, grade: gradeMove(before, after, move), reads: { before, after }, level }) };
}

test('a challenge asks first, then points, and never names the better move', () => {
  const { b, check } = blunder();
  assert.ok(shouldChallenge(check));
  const one = buildChallenge({ check, board: b, level: 'beginner', attempt: 1 }), two = buildChallenge({ check, board: b, level: 'beginner', attempt: 2 });
  assert.equal(one.step, 'safety');
  assert.deepEqual(two.show, [P('C7')]);
  for (const c of [one, two]) assert.doesNotMatch(c.text, /\bC6\b/);
});

test('no challenge in a game that is won either way', () => {
  const { check } = blunder();
  assert.ok(!shouldChallenge({ ...check, grade: { ...check.grade, bestWinrate: 0.99, winrate: 0.98 } }));
  assert.ok(shouldChallenge({ ...check, grade: { ...check.grade, bestWinrate: 0.02, winrate: 0.01 } }), 'a lost game is still worth learning from');
  assert.ok(!shouldChallenge(null));
});

test('where do I start: three areas, one with the best move, without its name', () => {
  const c = ctx({ analysis: read(BLACK, [{ move: 'H2' }]) }), areas = startingAreas(c);
  assert.equal(areas.length, 3);
  assert.ok(areas.some(a => a.region === 8));
  assert.deepEqual(areas.map(a => a.region), areas.map(a => a.region).sort((x, y) => x - y));
  assert.ok(areas.every(a => a.fact && !/H2/.test(a.fact)));
  assert.equal(startingAreas(ctx({ analysis: null, threat: null })).length, 3);
});

test('a clue covers the other good moves before what stands out, and mirror images last', () => {
  const c = ctx({ analysis: read(BLACK, [{ move: 'H2' }]) }), regions = hints => startingAreas(c, hints).map(a => a.region);
  const hint = (move, rank) => ({ move: P(move), rank });
  assert.deepEqual(regions([hint('H2', 0), hint('A1', 1), hint('J9', 2)]), [2, 6, 8]);
  assert.deepEqual(regions([hint('H2', 0), hint('H8', 0), hint('A1', 1), hint('A5', 2)]), [3, 6, 8]);
  // Good moves in one area leave room for what stands out.
  const near = regions([hint('H2', 0), hint('J3', 1)]);
  assert.equal(near.length, 3);
  assert.deepEqual(near, regions([]));
});

test('a clue doesn\'t promise a best move when passing may be best', () => {
  const moves = (...list) => list.map(([move, score]) => ({ move, score }));
  assert.equal(mayPass(read(BLACK, moves([PASS, 5], ['E5', 5]))), true);
  assert.equal(mayPass(read(BLACK, moves(['E5', 5], [PASS, 4.5]))), true);
  assert.equal(mayPass(read(BLACK, moves(['E5', 5], [PASS, 2]))), false);
  assert.equal(mayPass(read(WHITE, moves(['E5', -5], [PASS, -2]))), false);
  assert.equal(mayPass(read(BLACK, moves(['E5', 5]))), false);
  assert.equal(mayPass(null), false);
  for (const pass of [true, false]) {
    const h = harness(), an = read(BLACK, moves(...(pass ? [[PASS, 0], ['E7', 0]] : [['E7', 0]])));
    h.game.current.analysis = an; h.game.current.analysisDone = true;
    h.trainer.sync();
    h.trainer.askWhere();
    assert.equal(h.trainer.turn.areas.length, 3);
    const html = trainerHtml(h.trainer, { board: h.game.current.board, depth: 12, me: BLACK });
    for (const text of [html, h.log.said.at(-1)]) {
      assert.equal(/The best move is in one/.test(text), !pass);
      assert.equal(/nothing is left to gain, pass/.test(text), pass);
    }
  }
});

test('opening advice: for each side\'s first move only', () => {
  assert.match(openingAdvice({ board: new Board(), depth: 0, me: BLACK }), /E5/);
  const g = new Game(); g.play(P('E5'));
  assert.match(openingAdvice({ board: g.board, depth: 1, me: WHITE }), /open area/);
  assert.match(openingAdvice({ board: new Game({ handicap: 3 }).board, depth: 1, me: BLACK }), /handicap/);
  assert.equal(openingAdvice({ board: g.board, depth: 2, me: BLACK }), '');
});

const run = (events, from = initialTurn) => events.reduce(turnReducer, from);
const libs = { step: 'liberties', kind: 'liberties', input: 'choice', answer: 2, libs: [P('A1'), P('A2')], choices: [1, 2, 3].map(value => ({ value, label: String(value) })) };

test('turn: asked, answered, proposed, challenged, played', () => {
  let t = run([{ type: 'STARTED', node: 7 }, { type: 'READ', node: 7, questions: [libs], after: null }]);
  assert.equal(t.stage, 'asking');
  t = run([{ type: 'CHOSE', value: 2 }], t);
  assert.equal(t.stage, 'choosing');
  assert.deepEqual(t.answers, [{ step: 'liberties', result: 'right' }]);
  const check = { move: P('H8') }, challenge = { text: 'Sure?', show: [], region: null };
  t = run([{ type: 'PROPOSED', move: P('H8') }, { type: 'CHECKED', node: 7, check, challenge }], t);
  assert.equal(t.stage, 'challenged');
  t = run([{ type: 'INSISTED' }], t);
  assert.equal(t.stage, 'playing');
  t = run([{ type: 'PLAYED' }], t);
  assert.deepEqual([t.stage, t.recent], ['waiting', [['liberties']]]);
});

test('turn: late and misplaced events change nothing', () => {
  const t = run([{ type: 'STARTED', node: 7 }]);
  for (const e of [{ type: 'READ', node: 6, questions: [libs], after: null }, { type: 'CHOSE', value: 1 }, { type: 'INSISTED' }, { type: 'PLAYED' }, { type: 'NONE' }, { type: 'nonsense' }]) assert.equal(turnReducer(t, e), t);
  const c = run([{ type: 'PROPOSED', move: P('H8') }], t);
  assert.equal(c.stage, 'checking');
  assert.equal(turnReducer(c, { type: 'CHECKED', node: 6, check: null }), c);
  assert.equal(turnReducer(c, { type: 'CHECKED', node: 7, check: { move: P('A1') } }), c, 'a check of another move');
});

test('turn: challenged twice at most', () => {
  let t = run([{ type: 'STARTED', node: 7, quiet: true }]);
  for (const [i, m] of ['A1', 'B1', 'C1'].entries()) {
    t = run([{ type: 'PROPOSED', move: P(m) }, { type: 'CHECKED', node: 7, check: { move: P(m) }, challenge: { text: '', show: [], region: null } }], t);
    assert.equal(t.stage, i < 2 ? 'challenged' : 'playing');
  }
});

// A controller on a real game, with reads and timers run by hand.
function harness({ guide = 'stop' } = {}) {
  const game = new Game();
  for (const m of ['E5', 'C5', 'E3']) game.play(P(m));
  game.play(P('G5'));
  const log = { said: [], played: [], timers: [] }, store = trainingStore({ getItem: () => null, setItem() {} });
  const app = { node: () => game.current, human: () => BLACK, guide: () => guide, level: () => 'beginner', gameId: () => 'g1', active: () => game.toPlay === BLACK,
    legal: p => game.check(p), read: (n, m) => n.after && n.after.get(m), store, play: m => { log.played.push(m); game.play(m); }, illegal: r => log.said.push(r),
    announce: t => log.said.push(t), hush() {}, flash() {}, schedule() {}, render() {} };
  const trainer = createTrainer(app, { now: () => 1, later: (f, ms) => { const t = { f, ms }; log.timers.push(t); return t; }, cancel: t => { if (t) t.f = null; } });
  const fire = ms => { for (const t of log.timers.splice(0)) if (t.f && t.ms === ms) t.f(); else if (t.f) log.timers.push(t); };
  const node = game.current;
  const setReads = (move, loss) => {
    node.analysis = read(BLACK, [{ move: 'E7', score: 5, winrate: 0.6 }]); node.analysisDone = true;
    node.after = node.after || new Map();
    node.after.set(P(move), read(WHITE, [{ move: 'A1', score: 5 - loss, winrate: 0.4 + loss / 30 }]));
    node.after.set(P('E7'), read(WHITE, [{ move: 'A1', score: 5, winrate: 0.4 }]));
  };
  return { game, node, trainer, log, fire, setReads, store };
}

test('trainer: a good move is played as soon as it is checked', () => {
  const h = harness();
  h.setReads('E7', 0);
  h.trainer.sync();
  assert.equal(h.trainer.turn.stage, 'choosing');
  h.trainer.click(P('E7'));
  assert.equal(h.trainer.turn.stage, 'playing');
  h.fire(0);
  assert.deepEqual(h.log.played, [P('E7')]);
  assert.equal(h.store.rows.length, 1);
  assert.equal(h.store.rows[0].missed, null);
});

test('trainer: a serious mistake is stopped, and playing on anyway is allowed', () => {
  const h = harness();
  h.setReads('A9', 12);
  h.trainer.sync();
  h.trainer.click(P('A9'));
  assert.equal(h.trainer.turn.stage, 'challenged');
  assert.deepEqual(h.log.played, []);
  assert.doesNotMatch(h.trainer.prompt, /E7/);
  h.trainer.act({ type: 'INSISTED' });
  h.fire(0);
  assert.deepEqual(h.log.played, [P('A9')]);
  assert.ok(STEPS[h.store.rows[0].missed]);
});

test('trainer: a better second choice earns a note, and the first choice is what counts', () => {
  const h = harness();
  h.setReads('A9', 12);
  h.trainer.sync();
  h.trainer.click(P('A9'));
  h.trainer.click(P('E7'));
  h.fire(0);
  const [row] = h.store.rows;
  assert.deepEqual([row.first.move, row.played.move, row.tries], [P('A9'), P('E7'), 2]);
  assert.match(h.trainer.notesFor(h.game.current)[0], /^Good second look\. A9/);
});

test('trainer: asks for the reads it lacks, and plays unchecked when they never come', () => {
  const h = harness();
  h.trainer.sync();
  h.trainer.click(P('E7'));
  assert.equal(h.trainer.turn.stage, 'checking');
  assert.ok(h.trainer.work().some(w => w.kind === 'after' && w.move === P('E7')));
  h.fire(15000);
  h.fire(0);
  assert.deepEqual(h.log.played, [P('E7')]);
  assert.equal(h.store.rows[0].first, null);
});

test('trainer: a checked move can be put back, and an illegal one is refused', () => {
  const h = harness();
  h.trainer.sync();
  h.trainer.click(P('E5'));
  assert.deepEqual(h.log.said.slice(-1), ['occupied']);
  h.trainer.click(P('E7'));
  assert.equal(h.trainer.withdraw(), true);
  assert.equal(h.trainer.turn.stage, 'choosing');
  assert.equal(h.trainer.withdraw(), false);
});

test('trainer: with questions on, it asks once the wait is over, and help skips them', () => {
  const h = harness({ guide: 'every' });
  h.trainer.sync();
  assert.equal(h.trainer.turn.stage, 'reading');
  h.fire(4000);
  const stage = h.trainer.turn.stage;
  assert.ok(stage === 'asking' || h.trainer.turn.after);
  h.trainer.askWhere();
  assert.equal(h.trainer.turn.stage, 'choosing');
  assert.equal(h.trainer.turn.areas.length, 3);
  assert.equal(h.trainer.overlay().areas.length, 3);
});

test('trainer: at a position gone back to, moves are checked but nothing is asked or recorded', () => {
  const h = harness({ guide: 'every' });
  h.game.play(P('A9')); h.game.undo();
  h.setReads('E7', 0);
  h.trainer.sync();
  assert.equal(h.trainer.turn.stage, 'choosing');
  h.trainer.click(P('E7'));
  h.fire(0);
  assert.equal(h.log.played.length, 1);
  assert.equal(h.store.rows.length, 0);
});

const row = (game, depth, over = {}) => ({ id: `${game}|${depth}`, game, depth, at: depth, first: { move: 1, grade: 'good', loss: 0 }, played: null, tries: 1, missed: null, helped: false, answers: [], ...over });
const bad = { first: { move: 1, grade: 'blunder', loss: 12 }, missed: 'safety' };

test('memory: what is missed is asked more, and becomes the focus', () => {
  const rows = [row('a', 2, bad), row('a', 4, { answers: [{ step: 'big', result: 'right' }, { step: 'plan', result: 'advice' }] })];
  const w = missWeights(rows);
  assert.ok(w.safety > 1.5);
  assert.equal(w.plan, 1, 'advice says nothing about the player');
  assert.equal(focusAfter(rows, 'a').step, 'safety');
  assert.equal(focusFor(rows, 'a'), null);
  assert.equal(focusFor(rows, 'b').step, 'safety');
  assert.equal(focusAfter([row('a', 2)], 'a'), null);
});

test('memory: the store keeps the first try at a turn, survives junk and a full storage', () => {
  let kept = JSON.stringify([row('a', 2), { junk: true }, null]);
  const s = trainingStore({ getItem: () => kept, setItem: (k, v) => { kept = v; } });
  assert.equal(s.rows.length, 1);
  s.add(row('a', 2, bad)); s.add(row('a', 4));
  assert.deepEqual([s.rows.length, s.rows[0].missed], [2, null]);
  assert.equal(JSON.parse(kept).length, 2);
  const full = trainingStore({ getItem: () => 'not json', setItem() { throw new Error('full'); } });
  full.add(row('a', 2));
  assert.equal(full.rows.length, 1);
});

test('review: counts first choices, what was caught, and one thing to work on', () => {
  const rows = [row('a', 2, { ...bad, played: { move: 2, grade: 'good', loss: 0 } }), row('a', 4)];
  const r = reviewOf(rows, 'a');
  assert.deepEqual([r.turns, r.mistakes, r.caught, r.before], [2, 1, 1, null]);
  assert.match(reviewHtml(r), /1 first choice of 2 was a mistake\. You fixed it/);
  assert.match(reviewHtml(r), /Safety/);
  assert.equal(reviewHtml(reviewOf(rows, 'z')), '');
});

test('panel: every stage has text, and "Play it anyway" is there after a challenge', () => {
  const h = harness();
  const html = () => trainerHtml(h.trainer, { board: h.node.board, depth: h.node.depth, me: BLACK });
  assert.match(html(), /The AI is playing/);
  h.setReads('A9', 12);
  h.trainer.sync();
  assert.match(html(), /Your move/);
  assert.match(html(), /Give me a clue/);
  assert.match(html(), /A clue shows where to look/, 'the two kinds of help are told apart');
  h.trainer.click(P('A9'));
  assert.match(html(), /Play A9 anyway/);
  assert.doesNotMatch(html(), /\bE7\b/);
});

test('recovered note: nothing to say when the second choice was as bad', () => {
  const { check } = blunder();
  assert.equal(recoveredNote(check, check, 'beginner', BLACK), '');
  assert.equal(ptName(check.move), 'H8');
  assert.equal(PASS, -1);
});

test('training memory: damaged rows are dropped, and the good ones still count', () => {
  const good = { id: 'g|2', game: 'g', depth: 2, at: 5, first: { move: 40, grade: 'mistake', loss: 4 }, played: null, tries: 1, missed: 'safety', helped: false, answers: [{ step: 'safety', result: 'wrong' }] };
  const bad = [null, 7, 'x', [], {}, { ...good, answers: [null] }, { ...good, answers: [{}] }, { ...good, answers: null }, { ...good, first: 'x' },
    { ...good, first: {} }, { ...good, played: 3 }, { ...good, missed: {} }, { ...good, at: null }, { ...good, game: 1 }];
  const s = trainingStore({ getItem: () => JSON.stringify([...bad, good]), setItem() {} });
  assert.deepEqual(s.rows, [good]);
  assert.ok(missWeights(s.rows).safety > 1);
  assert.equal(focusFor(s.rows, 'next').step, 'safety');
  assert.equal(reviewOf(s.rows, 'g').mistakes, 1);
});

test('few liberties: a reminder only for a group in real danger, and not for one already in atari', () => {
  // Black E5-E4 has two liberties (D4, E3) and White can chase it down.
  const g = new Game();
  for (const m of 'E5 D5 E4 E6 C7 F5 G7 F4'.split(' ')) g.play(P(m));
  const note = (over = {}) => fewLibertiesNote(ctx({ board: g.board, analysis: null, threat: null, ...over }));
  assert.match(note(), /^Watch your 2 stones at E5: they have only 2 liberties left\./);
  assert.equal(note({ threat: read(WHITE, [{ move: 'E3' }], { ownership: POINTS.map(() => 0.5) }) }), '', 'the read says they live');
  assert.equal(fewLibertiesNote(ctx()), '', 'C7 is in atari: the atari warning says it');
});

test('board note: the explanation of the numbers comes before any reminder', () => {
  assert.match(boardNoteHtml(true, 'Watch your stone.'), /liberties.*Got it/);
  assert.equal(boardNoteHtml(false, 'Watch your stone.'), '<p>Watch your stone.</p>');
  assert.equal(boardNoteHtml(false, ''), '');
});
