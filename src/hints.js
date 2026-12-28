// "Best moves": which moves the board shows, and why each is worth playing.
// A move is judged here exactly as it will be once played (same reads, same
// grading), so the coach never shows a move and then calls it a mistake.
// Pure: no DOM, testable in node.
import { BLACK, PASS, ptName } from './board.js';
import { gradeMove, reviewNeeded, effort } from './coach.js';
import { priceMove } from './challenge.js';
import { whyMove } from './wording.js';

// Few enough to compare at a glance.
const MAX_HINTS = 4;
// Reading (in playouts) before the first choice is worth showing while the read goes on.
const ENOUGH = 12000;

// The grade of `move` from the read before it and read(m), the finished read
// after move m, if any. need: the move to read next when that isn't enough yet.
export function gradeFrom(before, move, read) {
  const after = read(move);
  if (!after) return { grade: null, need: move };
  const grade = gradeMove(before, after, move), other = reviewNeeded(grade, before);
  if (other == null) return { grade, need: null };
  const analysis = read(other);
  return analysis ? { grade: gradeMove(before, after, move, { move: other, analysis }), need: null } : { grade: null, need: other };
}

const behind = (an, m) => ({ pt: (an.moves[0].score - m.score) * (an.toPlay === BLACK ? 1 : -1), wr: an.moves[0].winrate - m.winrate });

// The moves worth checking as hints, best first: what the app reads ahead.
export function hintCandidates(an) {
  const [top, ...rest] = an && an.moves || [];
  if (!top || top.move === PASS) return [];
  const near = m => { const { pt, wr } = behind(an, m); return pt < 4 && wr < 0.12; };
  return [top, ...rest.filter(m => m.move !== PASS && m.visits >= Math.max(8, top.visits * 0.06) && near(m)).slice(0, MAX_HINTS - 1)];
}

// The hints for a position: [{ move, rank, color, label, sub, grade }], mirror images
// included with the same rank. an: its read; done: whether that has finished.
// Until then only the first choice shows. A move whose own read isn't in yet
// shows only when it looks clearly fine; one graded a mistake never does.
export function hintsFor({ an, done, board, read, level }) {
  const list = hintCandidates(an);
  if (!list.length || (!done && effort(an) < ENOUGH)) return [];
  const [top] = list, kept = [];
  for (const m of done ? list : [top]) {
    const { grade } = done ? gradeFrom(an, m.move, read) : { grade: null };
    if (grade) {
      if (priceMove({ board, move: m.move, grade, reads: { before: an, after: read(m.move) }, level }).shown.flagged) continue;
    } else if (m !== top) {
      const { pt, wr } = behind(an, m);
      if (pt >= 1 || wr >= 0.04 || m.visits < top.visits * 0.1) continue;
    }
    kept.push({ m, grade });
  }
  if (!kept.length) kept.push({ m: top, grade: null });
  return kept.flatMap(({ m, grade }, rank) => {
    const loss = grade ? grade.ptLoss : Math.max(0, behind(an, m).pt);
    const label = rank === 0 ? 'Best' : level === 'beginner' ? 'Good' : `−${loss.toFixed(1)}`;
    const sub = !done ? 'so far' : level === 'beginner' ? '' : `${Math.round(m.winrate * 100)}%`;
    const hint = { rank, color: rank === 0 ? '#2f9e61' : '#3b82c4', label, sub, grade };
    return [m.move, ...(m.twins || [])].map(move => ({ ...hint, move }));
  });
}

// One line per hint that has a reason: "E5 (best): ...". baseline: the read of
// this position with the player passing, for what a move gains.
export function hintNotes(hints, { an, board, read, baseline, level, you }) {
  return hints.filter((h, i) => hints.findIndex(x => x.rank === h.rank) === i).map(h => {
    const why = whyMove(board, h.move, { level, you, reads: { before: an, after: read(h.move), baseline } });
    return why && `<b>${ptName(h.move)}</b>${h.rank === 0 ? ' (best)' : ''}: ${why}`;
  }).filter(Boolean);
}
