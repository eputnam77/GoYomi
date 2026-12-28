// Best moves: never one the coach would then call a mistake, and a reason for each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLACK, WHITE, PASS, POINTS, parsePt as P } from '../src/board.js';
import { Game } from '../src/game.js';
import { gradeFrom, hintsFor, hintCandidates, hintNotes } from '../src/hints.js';

const flat = POINTS.map(() => 0);
const read = (toPlay, moves, over = {}) => ({ toPlay, engine: 'katago', playouts: 400, ownership: flat, score: moves[0].score, winrate: moves[0].winrate, moves, ...over });
const m = (move, score, winrate, visits = 100) => ({ move: move === PASS ? PASS : P(move), score, winrate, visits, pv: [] });
// The read after a move by Black: White to play, `score` for Black, `win` Black's chance.
const after = (score, win) => read(WHITE, [m('A9', score, 1 - win)]);
const board = new Game().board;
// Black is far ahead: every move wins 95% or more.
const won = read(BLACK, [m('E5', 20, 0.98, 200), m('C3', 19.8, 0.98), m('G7', 19, 0.97), m('J1', 17, 0.96)]);
const show = (over = {}) => hintsFor({ an: won, done: true, board, read: () => null, level: 'beginner', ...over });
const names = hints => hints.map(h => h.move);

test('a move that wins 97% but gives points away is not shown as a good one', () => {
  const reads = new Map([[P('E5'), after(20, 0.98)], [P('C3'), after(19.5, 0.98)], [P('G7'), after(8, 0.97)], [P('J1'), after(17, 0.96)]]);
  const hints = show({ read: p => reads.get(p) });
  assert.deepEqual(names(hints), [P('E5'), P('C3'), P('J1')]);
  assert.deepEqual(hints.map(h => h.label), ['Best', 'Good', 'Good']);
  // The grade it gets once played, from the same reads, agrees.
  assert.equal(gradeFrom(won, P('G7'), p => reads.get(p)).grade.grade, 'blunder');
});

test('before a move has its own read, only one that is clearly fine shows', () => {
  assert.deepEqual(names(show()), [P('E5'), P('C3')]);
});

test('while the position is being read: nothing at first, then only the first choice, marked as such', () => {
  assert.deepEqual(show({ done: false, an: { ...won, playouts: 40 } }), []);
  const hints = show({ done: false, an: { ...won, playouts: 150 } });
  assert.deepEqual(names(hints), [P('E5')]);
  assert.equal(hints[0].sub, 'so far');
});

test('no stone is called best when passing is', () => {
  assert.deepEqual(hintCandidates(read(BLACK, [m(PASS, 5, 0.9), m('E5', 4, 0.9)])), []);
});

test('gradeFrom says which read is missing', () => {
  assert.equal(gradeFrom(won, P('G7'), () => null).need, P('G7'));
  assert.equal(gradeFrom(won, P('G7'), p => p === P('G7') ? after(8, 0.97) : null).need, P('E5'));
});

test('above beginner level the labels say how many points a move gives up', () => {
  const hints = show({ level: 'improving' });
  assert.equal(hints[1].label, '−0.2');
  assert.equal(hints[1].sub, '98%');
});

test('notes: one reason per move, none twice for mirror images', () => {
  const g = new Game();
  for (const p of ['A2', 'A1', 'B2', 'J9']) g.play(P(p));
  const an = read(BLACK, [{ ...m('B1', 5, 0.7), twins: [P('H1')] }]);
  const hints = hintsFor({ an, done: true, board: g.board, read: () => null, level: 'beginner' });
  assert.equal(hints.length, 2);
  const notes = hintNotes(hints, { an, board: g.board, read: () => null, level: 'beginner', you: BLACK });
  assert.equal(notes.length, 1);
  assert.match(notes[0], /B1.*\(best\): Captures 1 stone/);
});
