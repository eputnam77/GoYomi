import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSave, unreadableSave, STORE } from '../src/save.js';
import { Game } from '../src/game.js';
import { parsePt, BLACK } from '../src/board.js';

const fakeStorage = (init = {}) => {
  const kept = new Map(Object.entries(init));
  return { kept, full: false, getItem: k => kept.get(k) ?? null, setItem(k, v) { if (this.full) throw new Error('full'); kept.set(k, v); }, removeItem: k => { kept.delete(k); } };
};
// Reading a bad save warns in the console; the tests expect it.
const quietly = run => { const warn = console.warn; console.warn = () => {}; try { return run(); } finally { console.warn = warn; } };
const settings = { level: 5 };
const ILLEGAL = JSON.stringify({ settings, sgf: '(;SZ[9];B[ee];W[ee])' }); // a stone on a stone

test('readSave: nothing saved is not a damaged save', () => {
  assert.deepEqual(readSave(fakeStorage()), { settings: null, saved: null, damaged: null });
});

test('readSave: a good save comes back with its position, marks and resignation', () => {
  const g = new Game({ komi: 7, handicap: 0 }), E5 = parsePt('E5');
  g.play(E5); g.play(parsePt('C3'));
  const { saved, damaged, settings: s } = readSave(fakeStorage({ [STORE]: JSON.stringify({
    settings, sgf: g.toSGF({ black: '', white: '' }), path: [0], gameId: 'g1', resigned: BLACK, scoring: [0, 0],
    dead: [null, { path: [0], points: [E5, parsePt('A1')] }, { path: [7], points: [] }] }) }));
  assert.equal(damaged, null);
  assert.deepEqual(s, settings);
  assert.equal(saved.game.current.move, E5);
  assert.deepEqual([...saved.game.current.scoredDead], [E5], 'empty points can\'t be marked dead');
  assert.equal(saved.gameId, 'g1');
  assert.equal(saved.resigned, BLACK);
  assert.equal(saved.scoring, saved.game.current.children[0]);
});

test('readSave: an illegal move loses the game but not the settings', () => {
  const out = quietly(() => readSave(fakeStorage({ [STORE]: ILLEGAL })));
  assert.deepEqual(out, { settings, saved: null, damaged: ILLEGAL });
});

test('readSave: text that isn\'t a save is reported as damaged, never thrown', () => {
  for (const raw of ['{"settings":', '5', '[]', '{}', '{"sgf":7}', '{"settings":3,"sgf":"x"}']) {
    assert.deepEqual(quietly(() => readSave(fakeStorage({ [STORE]: raw }))), { settings: null, saved: null, damaged: raw }, raw);
  }
});

test('unreadableSave: the copy outlives a new save and a reload, until it\'s removed', () => {
  const storage = fakeStorage({ [STORE]: ILLEGAL });
  unreadableSave(storage).keep(ILLEGAL);
  storage.setItem(STORE, 'a new game');
  const later = unreadableSave(storage);
  assert.equal(later.text, ILLEGAL);
  assert.equal(later.safe, true);
  later.remove();
  assert.equal(unreadableSave(storage).text, null);
});

test('unreadableSave: a copy that can\'t be stored says the original isn\'t safe to replace', () => {
  const storage = fakeStorage();
  storage.full = true;
  const aside = unreadableSave(storage);
  aside.keep(ILLEGAL);
  assert.equal(aside.text, ILLEGAL);
  assert.equal(aside.safe, false);
  aside.remove();
  assert.equal(aside.safe, true, 'the player is done with it');
});
