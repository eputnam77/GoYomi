// The coaching panel beside the board, and the coaching part of the end-of-game
// review, as HTML. Pure functions of the trainer's state: no DOM, testable in node.
import { ptName } from './board.js';
import { canAskWhere } from './turn.js';
import { openingAdvice, clueIntro } from './challenge.js';

const button = (act, label, { id = '', primary = false } = {}) =>
  `<button data-act="${act}"${id === '' ? '' : ` data-id="${id}"`}${primary ? ' class="primary"' : ''}>${label}</button>`;
const actions = list => { const shown = list.filter(Boolean); return shown.length ? `<div class="tr-actions">${shown.join('')}</div>` : ''; };
const ask = text => `<p class="tr-ask">${text}</p>`;
const help = text => text ? `<p class="muted small">${text}</p>` : '';

function question(q, turn) {
  const names = q.groups && turn.draft.map(id => q.groups.find(g => g.id === id).name);
  return ask(q.text) + help(q.help) + (names && names.length ? `<p class="tr-picked">Picked: ${names.join(', ')}</p>` : '') + actions([
    ...(q.choices || []).map((c, i) => button('choose', c.label, { id: i })),
    turn.draft.length ? button('submit', 'That\'s all', { primary: true }) : q.none && button('none', q.none),
    button('skip', 'Skip'),
    turn.stage === 'asking' && button('where', 'Give me a clue'),
  ]);
}

function areaList({ areas, mayPass }) {
  return areas ? `<div class="tr-areas"><p>${clueIntro(mayPass)}${mayPass ? '' : ' Look there first, then choose a point.'}</p><ul class="explain">${areas.map(a => `<li><b>${a.name[0].toUpperCase()}${a.name.slice(1)}</b>: ${a.fact}.</li>`).join('')}</ul></div>` : '';
}

// What the numbers on the stones mean: shown until the player has read it.
export const NUMBERS_NOTE = 'The number on a stone is its liberties: the empty points right beside it, not diagonally. Joined stones share one number. At 1, they can be captured next move.';
// Under the board: that note, else a reminder (questions.js fewLibertiesNote).
export const boardNoteHtml = (explain, reminder) => explain ? `<p>${NUMBERS_NOTE}</p><button data-act="numbers-seen">Got it</button>` : reminder ? `<p>${reminder}</p>` : '';

// The kinds of help, smaller ones first.
const HELP = 'A clue shows where to look. What do they want shows their plan. Best moves shows the answer.';
const want = ctx => button('want', ctx.wantOn ? 'Hide what they want' : 'What do they want?');
const best = ctx => !ctx.hintsAlways && button('hint', ctx.hintsOn ? 'Hide best moves' : 'Show best moves');
// ctx.hints: { text, notes } while the best moves are on the board.
export const hintHtml = h => `<div class="tr-hints"><p class="small">${h.text}</p>${h.notes.length ? `<ul class="explain">${h.notes.map(n => `<li>${n}</li>`).join('')}</ul>` : ''}</div>`;
const hints = ctx => ctx.hints ? hintHtml(ctx.hints) : '';

// trainer: trainer.js. ctx: { board, depth, me, hints, hintsOn, hintsAlways, wantOn } of the position on show.
export function trainerHtml(trainer, ctx) {
  const { turn, question: q } = trainer, at = turn.proposal == null ? '' : ptName(turn.proposal);
  const response = turn.response ? `<p class="tr-response ${turn.response.result}">${turn.response.text}</p>` : '';
  const where = canAskWhere(turn) && !turn.areas && button('where', 'Give me a clue', { primary: trainer.nudge });
  switch (turn.stage) {
    case 'waiting': return ask('The AI is playing.') + help('Watch where it goes, and ask yourself what it wants there.');
    case 'reading': return ask('Look over the whole board.') + help('I\'m reading the position. You can also just play.');
    case 'asking': return response + question(q, turn);
    case 'after': return question(q, turn);
    case 'choosing': {
      const opening = trainer.quiet ? '' : openingAdvice(ctx), focus = opening && trainer.focus;
      const text = trainer.quiet ? 'Trying a different move? I\'ll check it before it\'s played.' : opening || 'Your move.';
      return response + ask(text) + (focus ? `<p class="tr-focus"><b>This game, work on: ${focus.name}.</b> ${focus.habit}</p>` : '') + areaList(turn)
        + (trainer.nudge && !turn.areas ? help('Take your time. If you\'re not sure, ask for a clue.') : '')
        + hints(ctx) + actions([where, want(ctx), best(ctx)]) + (where && !ctx.hints ? help(HELP) : '');
    }
    case 'checking': return ask(`Checking ${at}…`) + actions([button('insist', 'Play it now'), button('withdraw', 'Take it back')]);
    case 'challenged': return `<div class="tr-challenge">${ask(turn.challenge.text)}</div>` + help('Choose another point, or play it anyway.') + areaList(turn)
      + hints(ctx) + actions([button('insist', `Play ${at} anyway`), where, want(ctx), best(ctx)]);
    default: return ask(`Playing ${at}.`);
  }
}

const plural = (n, w) => `${n} ${n === 1 ? w : `${w}s`}`;

// The coaching summary of a finished game (training.js reviewOf). '' for none.
export function reviewHtml(review) {
  if (!review) return '';
  const { turns, mistakes, caught, rate, before, steps, focus } = review;
  const first = !mistakes ? `None of your first choices in ${plural(turns, 'move')} was a mistake.`
    : `${plural(mistakes, 'first choice')} of ${turns} ${mistakes === 1 ? 'was a mistake' : 'were mistakes'}. ${caught ? `You fixed ${caught === mistakes ? (caught === 1 ? 'it' : 'all of them') : caught} before playing.` : ''}`;
  const trend = before === null || Math.abs(rate - before) < 0.5 ? ''
    : `<p>That's ${rate < before ? 'fewer' : 'more'} than in your recent games: ${rate.toFixed(1)} for every 10 moves, against ${before.toFixed(1)}.</p>`;
  const answered = steps.length ? `<p class="muted">Questions you got right: ${steps.map(s => `${s.name} ${s.right}/${s.answered}`).join(' · ')}</p>` : '';
  return `<div class="tr-review"><h3>Your thinking this game</h3><p>${first.trim()}</p>${trend}${answered}`
    + `${focus ? `<p class="tr-focus"><b>Next game, work on: ${focus.name}.</b> ${focus.habit}</p>` : ''}</div>`;
}
