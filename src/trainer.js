// Runs the coached turn (turn.js) on the live game: reads the position, picks
// the questions, checks a proposed move before it's played, plays it, and
// remembers how it went. The app passes in what it needs, so this has no DOM
// and can be tested in node.
import { PASS, ptName } from './board.js';
import { effort } from './coach.js';
import { gradeFrom, hintsFor } from './hints.js';
import { pickQuestions, groupAt, gradeVerify, gradePurpose } from './questions.js';
import { priceMove, shouldChallenge, buildChallenge, recoveredNote, startingAreas, mayPass, clueIntro, openingAdvice, MAX_CHALLENGES } from './challenge.js';
import { initialTurn, turnReducer, currentQuestion, canPropose, isAsking } from './turn.js';
import { recordTurn, missWeights, focusFor } from './training.js';

export const GUIDES = [
  { key: 'every', label: 'Ask before every move' },
  { key: 'key', label: 'Ask at key moments' },
  { key: 'stop', label: 'Only stop my mistakes' },
  { key: 'off', label: 'Comment after moves' },
];

const READ_MS = 4000;      // the longest a question waits for the reads
const ENOUGH = 12000;      // reading (in playouts) that's enough to ask from
const CHECK_MS = 15000;    // the longest a move waits to be checked: then it's played unchecked
const NUDGE_MS = 45000;    // thinking this long, the player is offered help

// app: { node(), human(), guide(), level(), gameId(), active(), legal(p), read(node, move), store,
//   play(move), illegal(reason), announce(text), hush(), flash(text), schedule(), render() }
// active(): it's the player's turn in a coached game. read: the finished read after a move, if any.
export function createTrainer(app, { random = Math.random, now = () => Date.now(), later = (f, ms) => setTimeout(f, ms), cancel = id => clearTimeout(id) } = {}) {
  let turn = initialTurn, quiet = false, need = null, nudge = false, nudged = null;
  let timer = 0, nudgeTimer = 0, said = { response: null, prompt: null };
  const notes = new Map(); // `${node id}:${move}` -> what to add to the comment on that move

  const context = () => {
    const node = app.node();
    return { board: node.board, me: app.human(), analysis: node.analysis, threat: node.reads && node.reads.threat, check: app.legal, depth: node.depth, level: app.level(), lastMove: node.parent ? node.move : null };
  };

  // Three areas to look at, from the same moves "Show best moves" would show.
  const clue = () => {
    const node = app.node(), ctx = context();
    return startingAreas(ctx, hintsFor({ an: node.analysis, done: node.analysisDone, board: node.board, read: m => app.read(node, m), level: ctx.level }));
  };

  const promptText = () => {
    const q = currentQuestion(turn);
    if (q) return q.text;
    if (turn.stage === 'challenged') return turn.challenge.text;
    if (turn.stage !== 'choosing' || quiet) return '';
    return openingAdvice(context()) || 'Your move.';
  };

  // Says what's new on the panel, once.
  function speak() {
    const response = turn.response, prompt = promptText(), key = prompt && `${turn.node}|${turn.attempts.length}|${prompt}`;
    if (response && response !== said.response) app.announce(response.text);
    if (key && key !== said.prompt) app.announce(prompt);
    said = { response, prompt: key || said.prompt };
  }

  function dispatch(event) {
    const before = turn;
    turn = turnReducer(turn, event);
    if (turn === before) return false;
    if (turn.stage !== before.stage) stageChanged();
    speak();
    return true;
  }

  function stageChanged() {
    cancel(timer);
    cancel(nudgeTimer);
    nudge = false;
    const { stage, node } = turn;
    if (stage === 'reading') timer = later(() => { ask(true); app.render(); }, READ_MS);
    if (stage === 'checking') timer = later(() => { if (dispatch({ type: 'CHECKED', node, check: null })) app.render(); }, CHECK_MS);
    if (stage === 'choosing' && !quiet) nudgeTimer = later(() => {
      if (turn.areas) return;
      nudge = true;
      if (nudged !== app.gameId()) app.announce('Take your time. If you\'re not sure, ask me for a clue.');
      nudged = app.gameId(); // said once a game, shown every time
      app.render();
    }, NUDGE_MS);
    // Not at once: this can run inside an engine's callback.
    if (stage === 'playing') later(() => finish(node), 0);
  }

  // Picks the questions once the position has been read enough, or time is up.
  function ask(late = false) {
    if (turn.stage !== 'reading') return;
    const node = app.node(), an = node.analysis;
    if (node.id !== turn.node) return;
    const ready = an && (node.analysisDone || effort(an) >= ENOUGH) && (!node.parent || (node.reads && node.reads.threat));
    if (!ready && !late) return;
    const rows = app.store.rows;
    dispatch({ type: 'READ', node: node.id, ...pickQuestions(context(), { often: app.guide(), recent: turn.recent.flat(), misses: missWeights(rows), random }) });
  }

  // Prices the proposed move once the reads it takes are in.
  function check() {
    need = null;
    const node = app.node(), move = turn.proposal;
    if (turn.stage !== 'checking' || node.id !== turn.node || !node.analysisDone) return;
    const { grade, need: other } = gradeFrom(node.analysis, move, m => app.read(node, m));
    if (other != null) { if (other !== move) need = other; return; } // read next: whoever called schedules it
    const after = app.read(node, move);
    const level = app.level(), priced = grade && priceMove({ board: node.board, move, grade, reads: { before: node.analysis, after }, level });
    const attempt = turn.attempts.length + 1;
    const challenge = attempt <= MAX_CHALLENGES && shouldChallenge(priced) ? buildChallenge({ check: priced, board: node.board, level, attempt }) : null;
    dispatch({ type: 'CHECKED', node: node.id, check: priced, challenge });
  }

  // Plays the move, with a note on how the turn went.
  function finish(id) {
    const node = app.node();
    if (turn.stage !== 'playing' || node.id !== id) return;
    const move = turn.proposal, [first] = turn.attempts, last = turn.attempts.at(-1), level = app.level();
    const played = last && last.move === move ? last : null;
    let verdict = null;
    if (turn.expected) {
      const { question, answer } = turn.expected, after = app.read(node, move);
      if (question.move === move && question.kind === 'verify') verdict = gradeVerify(question, answer, after);
      if (question.move === move && question.kind === 'purpose' && played) verdict = gradePurpose(answer.value, played.facts);
    }
    // No answer needed is no credit to a move that was a mistake.
    if (verdict && verdict.result === 'right' && turn.expected.answer.none && played && played.shown.flagged) {
      verdict = { result: 'right', text: 'You were right that the AI needn\'t answer nearby. That\'s often a sign that a move is too small.' };
    }
    const lines = [played && first ? recoveredNote(first, played, level, app.human()) : '', verdict ? verdict.text : ''].filter(Boolean);
    if (lines.length) notes.set(`${node.id}:${move}`, lines);
    if (!quiet) {
      const missed = shouldChallenge(first) ? buildChallenge({ check: first, board: node.board, level, attempt: 1 }).step : null;
      app.store.add(recordTurn(turn, { game: app.gameId(), depth: node.depth, at: now(), missed, prediction: verdict && verdict.result }));
    }
    dispatch({ type: 'PLAYED' });
    app.play(move);
  }

  // The player did something: they're done listening.
  function act(event) {
    app.hush();
    const changed = dispatch(event);
    if (turn.stage === 'checking') check();
    app.schedule();
    app.render();
    return changed;
  }

  return {
    get turn() { return turn; },
    get question() { return currentQuestion(turn); },
    get quiet() { return quiet; },
    get nudge() { return nudge; },
    get focus() { return app.guide() === 'off' ? null : focusFor(app.store.rows, app.gameId()); },
    get asking() { return isAsking(turn); },
    get prompt() { return promptText(); },
    // While "who's ahead?" is asked, the score mustn't be on screen.
    get hidesScore() { const q = currentQuestion(turn); return !!(q && q.hidesScore); },
    act,

    // Follows the game: called before every redraw.
    sync() {
      const node = app.node();
      if (!app.active()) { if (turn.stage !== 'waiting') dispatch({ type: 'WAIT' }); return; }
      if (turn.node === node.id) return;
      quiet = node.children.length > 0;
      // Nothing to ask on the first moves, or with questions off: no wait for the reads.
      dispatch({ type: 'STARTED', node: node.id, quiet: quiet || node.depth < 2 || app.guide() === 'stop' });
      ask();
    },
    reset() { turn = initialTurn; notes.clear(); said = { response: null, prompt: null }; cancel(timer); cancel(nudgeTimer); nudge = false; },
    // A read of the current position, or of one after it, has come in.
    onRead() { ask(); check(); },

    // Reads this turn needs, most urgent first (coach.js work items).
    work() {
      const node = app.node(), out = [];
      if (turn.stage === 'waiting' || node.id !== turn.node) return out;
      if (turn.proposal != null && !app.read(node, turn.proposal)) out.push({ kind: 'after', base: node, move: turn.proposal });
      if (need != null && !app.read(node, need)) out.push({ kind: 'after', base: node, move: need });
      if (node.parent && !quiet && !(node.reads && node.reads.threat)) out.push({ kind: 'threat', node });
      return out;
    },

    // A click on the board: an answer, or a move to propose.
    click(p) {
      const q = currentQuestion(turn), board = app.node().board;
      if (q && q.input === 'point') { act({ type: 'PICKED', item: p }); return; }
      if (q && q.input === 'groups') {
        if (board.color[p] === q.color) act({ type: 'PICKED', item: groupAt(board, p).id });
        else app.flash(`Tap one of ${q.step === 'safety' ? 'your' : 'the AI\'s'} groups, or press Skip to move on.`);
        return;
      }
      if (q && turn.stage === 'after') { app.flash('Pick a reason, or press Skip to play your move.'); return; }
      if (!canPropose(turn)) return;
      const r = app.legal(p);
      if (!r.ok) { app.illegal(r.reason); return; }
      act({ type: 'PROPOSED', move: p });
    },
    askWhere() { act({ type: 'HELPED', ...(turn.areas ? {} : { areas: clue(), mayPass: mayPass(app.node().analysis) }) }); if (turn.areas) app.announce(`${clueIntro(turn.mayPass)} ${turn.areas.map(a => `The ${a.name}: ${a.fact}.`).join(' ')}`); },
    // The move on the table, put back. False when there is none.
    withdraw() {
      if (turn.stage !== 'after' && turn.stage !== 'checking') return false;
      act({ type: 'WITHDRAWN' });
      return true;
    },
    notesFor: node => node.parent && notes.get(`${node.parent.id}:${node.move}`) || [],

    // What to show on the board for this stage.
    overlay() {
      const q = currentQuestion(turn), board = app.node().board, out = {};
      if (turn.stage === 'waiting' || app.node().id !== turn.node) return out;
      const picked = q && q.input === 'groups' ? turn.draft : [];
      if (picked.length) out.picked = picked.flatMap(id => board.chainStones(id));
      if (q && q.show) out.picked = q.show;
      if (turn.areas && (turn.stage === 'choosing' || turn.stage === 'challenged')) out.areas = turn.areas.map(a => a.region);
      if (turn.stage === 'challenged') {
        if (turn.challenge.show.length) out.look = turn.challenge.show.filter(p => p !== turn.proposal);
        if (turn.challenge.region != null && !turn.areas) out.areas = [turn.challenge.region];
      }
      if (turn.proposal != null && turn.proposal !== PASS) out.proposal = turn.proposal;
      return out;
    },
    proposalName: () => turn.proposal == null ? '' : ptName(turn.proposal),
  };
}
