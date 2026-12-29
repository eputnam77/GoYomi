// What the coach says about a move before it's played, for a player who hasn't
// seen the answer: whether to stop them, what to ask, and where to start
// looking. It never names the best move. Pure: no DOM, testable in node.
import { BLACK, PASS, POINTS, EMPTY, ptName } from './board.js';
import { moveFacts, boardFacts, regionOf } from './explain.js';
import { levelGrade, whereBetter, regionName, mistakeLines, hideAnswer } from './wording.js';
import { endangered, targets, groupsOf } from './questions.js';

// After this many challenges in one turn the player's move stands.
export const MAX_CHALLENGES = 2;

// A move that hasn't been played, with what the reads so far say about it.
// grade: from coach.js gradeMove. reads: { before, after }.
export function priceMove({ board, move, grade, reads, level }) {
  const next = board.clone();
  next.play(move);
  const facts = moveFacts({ before: board, after: next, move, reads });
  return { move, grade, facts, shown: levelGrade(grade, level, facts) };
}

const isError = ({ shown }) => shown.key === 'mistake' || shown.key === 'blunder';
// Still winning easily either way: not worth stopping the game for. Losing
// badly is no such reason: beginners do come back, and the habit matters.
const changesNothing = ({ grade }) => grade.bestWinrate > 0.97 && grade.winrate > 0.97;
export const shouldChallenge = check => !!check && !!check.grade && isError(check) && !changesNothing(check);

const stonesAt = list => `${list.length === 1 ? 'stone' : `${list.length} stones`} at ${ptName(list[0])}`;

// The habit (questions.js STEPS) that would have caught the mistake, a
// guiding question, and then a pointer to what matters.
function diagnose(check, board, level) {
  const { move, grade, facts } = check, at = ptName(move), find = t => facts.find(f => f.type === t);
  const lost = find('losesStones'), self = find('selfAtari'), gone = find('stoneLost'), answer = find('answer');
  if (lost) {
    return { step: 'safety', ask: `Before you play ${at}: are all your groups safe right now?`,
      point: `Look again at your ${stonesAt(lost.stones)}. What can the AI do there?`, show: lost.stones };
  }
  if (find('ownEye')) {
    return { step: 'safety', ask: `Before you play ${at}: how many eyes will your group have after it?`, point: `${at} fills your own eye. A group needs two to live.`, show: [move] };
  }
  if (self || gone) {
    return { step: 'verify', ask: `If you play ${at}, how many liberties will that ${(self || gone).stones > 1 ? 'group' : 'stone'} have, and what can the AI do about it?`,
      point: `At ${at} it can be captured. Is it worth giving up?`, show: [move] };
  }
  const what = answer && answer.what;
  if (what) {
    const does = { capture: 'capture something', atari: what.double ? 'threaten two of your groups at once' : 'put your stones in atari', cut: 'cut your stones apart', rescue: 'simply save its stones' }[what.type];
    return { step: 'verify', ask: `If you play ${at}, where will the AI answer?`, point: `After ${at}, the AI can answer nearby and ${does}. Can you see where?`,
      show: what.stones && what.type !== 'rescue' ? what.stones : [move] };
  }
  if (grade.bestMove === PASS) {
    return { step: 'big', ask: `What does ${at} gain? Is anything left to play for?`, point: `${at} costs you something. The board may be finished: passing is a move too.`, show: [move] };
  }
  // What the better move does on the board, without naming it.
  const next = board.clone();
  next.play(grade.bestMove);
  const better = boardFacts(board, next, grade.bestMove), hit = better.find(f => f.type === 'capture' || f.type === 'atari'), save = better.find(f => f.type === 'rescue');
  if (save) return { step: 'safety', ask: `Before you play ${at}: are all your groups safe right now?`, point: `Look again at your ${stonesAt(save.stones)}.`, show: save.stones };
  if (hit) return { step: 'attack', ask: `Before you play ${at}: do any of the AI's stones have only 1 or 2 liberties left?`, point: `Look at the AI's ${stonesAt(hit.stones)}. What can you do there?`, show: hit.stones };
  if (whereBetter(move, grade.bestMove) === 'here') {
    return { step: 'verify', ask: `${at} is in a good area. If you play there, how will the AI answer?`, point: 'Right area, but a point close by works better. Look one or two steps away.', show: [move] };
  }
  return { step: 'big', ask: `Before you play ${at}: could you gain more in another part of the board?`, point: `There is more to gain around the ${regionName(grade.bestMove, level)}.`, show: [], region: regionOf(grade.bestMove) };
}

// attempt: 1 asks a question, 2 points at the problem.
export function buildChallenge({ check, board, level, attempt }) {
  const d = diagnose(check, board, level);
  return attempt === 1 ? { step: d.step, text: d.ask, show: [], region: null } : { step: d.step, text: d.point, show: d.show, region: d.region ?? null };
}

// After a second look that helped: what the first choice would have run into.
export function recoveredNote(first, played, level, you) {
  if (!shouldChallenge(first) || shouldChallenge(played) || first.move === played.move) return '';
  const lines = mistakeLines(first.facts, { level, mover: you, you, shown: first.shown });
  const why = hideAnswer(lines, first.grade.bestMove === PASS ? [] : [first.grade.bestMove])[0];
  return `Good second look. ${ptName(first.move)} was a mistake${why ? `: ${why[0].toLowerCase()}${why.slice(1)}` : '.'}`;
}

// The first move of each side: nothing to ask about yet, so the coach says
// where to begin. '' later on.
export function openingAdvice({ board, depth, me }) {
  if (depth > 1) return '';
  const stones = groupsOf(board, me).length, theirs = groupsOf(board, 3 - me).length;
  if (!stones && !theirs) return 'Your first move. On a small board the center, E5, is the simplest strong start: it reaches every corner. The points right beside it, like E4 or D5, are just as good. Stay off the outer two lines for now.';
  if (stones) return 'Your first move. Your handicap stones already hold the key points, so play between them: stay connected and claim the open area.';
  return 'Your first move. Take a big open area: leave a little space from their stones, and stay off the outer two lines for now.';
}

// ------------------------------------------------------------------ a clue: where to look

// Always this many areas when possible, so the number says nothing either.
const AREAS = 3;

// Whether passing is the best move, or within a point of it.
export function mayPass(an) {
  const top = an && an.moves[0], pass = top && an.moves.find(m => m.move === PASS);
  return !!pass && (pass === top || (top.score - pass.score) * (an.toPlay === BLACK ? 1 : -1) < 1);
}

// What a clue says about its areas. The wording for a board that may be finished
// holds whether or not it is, so it doesn't give away that passing is best.
export const clueIntro = pass => pass ? 'If a move is still worth playing, it\'s in one of these areas. If nothing is left to gain, pass.'
  : 'The best move is in one of these areas.';

// Areas worth a look, in board order, each with a fact. One has the coach's
// best move; nothing says which. The rest hold its other good moves, then what
// stands out on the board. hints: the best moves as they'd be shown (hints.js),
// so the clue and the answer agree. [{ region, name, fact }]
export function startingAreas(ctx, hints = []) {
  const { board, me, analysis, level } = ctx;
  const facts = new Map(); // region -> { weight, text }
  const add = (region, weight, text) => { if (!facts.has(region) || facts.get(region).weight < weight) facts.set(region, { weight, text }); };
  const mark = (groups, weight, text) => { for (const g of groups) for (const r of new Set(g.stones.map(regionOf))) add(r, weight, text(g)); };
  mark(endangered(ctx), 6, g => `your ${stonesAt(g.stones)} could be lost`);
  mark(targets(ctx), 5, g => `the AI's ${stonesAt(g.stones)} can be captured`);
  mark(groupsOf(board, me).filter(g => g.libs.length === 2), 3, g => `your ${stonesAt(g.stones)} ${g.stones.length === 1 ? 'has' : 'have'} only 2 liberties`);
  mark(groupsOf(board, 3 - me).filter(g => g.libs.length === 2), 3, g => `the AI's ${stonesAt(g.stones)} ${g.stones.length === 1 ? 'has' : 'have'} only 2 liberties`);
  if (ctx.lastMove != null && ctx.lastMove !== PASS) add(regionOf(ctx.lastMove), 2, 'the AI just played here');
  const open = new Array(9).fill(0), empty = new Array(9).fill(0);
  POINTS.forEach((p, i) => {
    if (board.color[p] !== EMPTY) return;
    empty[regionOf(p)]++;
    if (!analysis || Math.abs(analysis.ownership[i]) < 0.5) open[regionOf(p)]++;
  });
  for (let r = 0; r < 9; r++) if (empty[r]) add(r, open[r] / 9, open[r] >= 3 ? 'nobody owns this area yet' : open[r] ? 'the border here isn\'t settled' : 'this area looks settled');

  const moves = analysis ? analysis.moves.filter(m => m.move !== PASS) : [];
  const first = moves.length ? [regionOf(moves[0].move)] : [];
  // Different moves before mirror images of the same one.
  const distinct = hints.filter((h, i) => hints.findIndex(x => x.rank === h.rank) === i);
  const good = [...distinct, ...hints].map(h => regionOf(h.move));
  const rest = [...facts].sort((a, b) => b[1].weight - a[1].weight || a[0] - b[0]).map(([r]) => r);
  const at = r => POINTS.find(p => regionOf(p) === r);
  return [...new Set([...first, ...good, ...rest])].slice(0, AREAS).sort((a, b) => a - b)
    .map(region => ({ region, name: regionName(at(region), level), fact: facts.get(region)?.text || 'there is still room here' }));
}
