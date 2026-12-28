// The questions the coach asks before a move (turn.js runs them): what to ask
// in a position, and how to judge the answer. Pure: no DOM, testable in node.
//
// An answer is "wrong" only when the board or a read proves it. Where the
// coach only has an opinion the result is "advice".
//
// A question is plain data and carries what's needed to judge it. Answers:
// { none: true }, { items } (group ids or points) or { value } (a choice).
import { BLACK, EMPTY, PASS, POINTS, ptName } from './board.js';
import { ladderThreat } from './ladder.js';
import { ownOf, dist, regionOf, boardFacts } from './explain.js';
import { topChoices, entryFor } from './coach.js';
import { regionName, describe } from './wording.js';

// The habits the questions teach. habit: words to remember during a game.
export const STEPS = {
  safety: { name: 'Safety', habit: 'Before anything else, ask which of your groups they could capture.' },
  attack: { name: 'Attack', habit: 'Look for their groups you can capture before you choose a move.' },
  liberties: { name: 'Liberties', habit: 'Count the liberties of the groups in a fight, yours and theirs.' },
  plan: { name: 'Their plan', habit: 'Ask where they would play if it were their turn again.' },
  big: { name: 'Biggest area', habit: 'Look at the whole board and ask which area is biggest.' },
  count: { name: 'Who\'s ahead', habit: 'Every few moves, estimate the score: ahead, play safe; behind, take a risk.' },
  verify: { name: 'Their answer', habit: 'Before you play a move, picture where they will answer.' },
  purpose: { name: 'Your reason', habit: 'Give every move a job before you play it.' },
};
// The order questions are asked in, before the move.
const ORDER = ['safety', 'attack', 'liberties', 'plan', 'count', 'big'];

const sign = c => c === BLACK ? 1 : -1;
const mean = xs => xs.reduce((s, v) => s + v, 0) / xs.length;
const cap = s => s[0].toUpperCase() + s.slice(1);
const join = xs => xs.length < 2 ? xs[0] || '' : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
const plural = (n, w) => `${n} ${n === 1 ? w : w === 'liberty' ? 'liberties' : `${w}s`}`;

// ------------------------------------------------------------------ groups

// The group at p. Its id is the same whichever of its stones was asked about.
export function groupAt(board, p) {
  const stones = board.chainStones(p).sort((a, b) => a - b);
  return { id: stones[0], color: board.color[p], stones, libs: board.chainLibs(p) };
}

export function groupsOf(board, color) {
  const seen = new Set(), out = [];
  for (const p of POINTS) {
    if (board.color[p] !== color || seen.has(p)) continue;
    const g = groupAt(board, p);
    for (const s of g.stones) seen.add(s);
    out.push(g);
  }
  return out;
}

const groupName = (g, whose) => `${whose} ${g.stones.length === 1 ? 'stone' : `${g.stones.length} stones`} at ${ptName(g.stones[0])}`;
const ownership = (an, g) => an && an.ownership ? mean(g.stones.map(p => ownOf(an, p, g.color))) : null;

// Groups of `color` the other side, moving next, captures by force: taken at
// once, or chased down by ataris. check: whether a move is allowed (ko), when
// the other side really is to move.
export function capturable(board, color, check = () => ({ ok: true })) {
  return groupsOf(board, color).filter(g => {
    if (g.libs.length === 1) return check(g.libs[0]).ok;
    if (g.libs.length !== 2) return false;
    const line = ladderThreat(board, g.stones[0]);
    return !!line && check(line[0]).ok;
  });
}

// Stones this surely the other side's already are no longer worth asking about.
const LOST = -0.6;

// The player's groups that are lost if they play elsewhere: by capture, or
// because the read with the opponent moving next (ctx.threat) says so.
export function endangered({ board, me, analysis, threat }) {
  const byCapture = new Set(capturable(board, me).map(g => g.id));
  return groupsOf(board, me).filter(g => {
    const now = ownership(analysis, g), then = ownership(threat, g);
    if (now !== null && now < LOST) return false;
    // A chase that works on the board, but that the read expects to come to nothing, isn't proof.
    if (g.libs.length > 1 && then !== null && then > 0) return false;
    return byCapture.has(g.id) || (now !== null && then !== null && now > 0.3 && then < -0.5);
  });
}

// The opponent's living groups the player can capture by force right now.
export function targets({ board, me, analysis, check }) {
  return capturable(board, 3 - me, check).filter(g => {
    const now = ownership(analysis, g);
    // Dead stones can wait: only a group the read doesn't already count as captured,
    // unless it's capturable only because it's the player's turn.
    // Nor a chase the read expects them to survive (it costs too much elsewhere).
    if (g.libs.length > 1 && now !== null && now > 0.3) return false;
    return now === null || now > LOST || g.libs.length === 1 && g.stones.length > 1;
  });
}

// A reminder about the player's groups with 2 liberties, only when they're in
// real danger (endangered): most groups with 2 are fine. In atari, the
// warnings say it (wording.js atariWarnings). '' for none.
export function fewLibertiesNote(ctx) {
  const low = endangered(ctx).filter(g => g.libs.length === 2);
  if (!low.length) return '';
  const g = low.reduce((a, b) => b.stones.length > a.stones.length ? b : a), one = g.stones.length === 1;
  return `Watch ${groupName(g, 'your')}: ${one ? 'it has' : 'they have'} only 2 liberties left. One more AI move there puts ${one ? 'it' : 'them'} in atari.`;
}

// ------------------------------------------------------------------ building

const groupData = (ctx, color, whose) => groupsOf(ctx.board, color).map(g => ({
  id: g.id, name: groupName(g, whose), libs: g.libs.length,
  // Still alive after a free move by the other side: proof that it's safe.
  safe: (ownership(ctx.threat, g) ?? 0) > 0.6,
}));

const best = an => an && an.moves && an.moves[0] || null;

const builders = {
  safety: ctx => groupsOf(ctx.board, ctx.me).length ? {
    kind: 'groups', input: 'groups', color: ctx.me, none: 'None, they\'re safe',
    text: 'Are any of your stones in danger?',
    help: 'If you played somewhere else now, could the AI capture them? Tap the ones it could. Stones joined along the lines count as one group.',
    groups: groupData(ctx, ctx.me, 'your'), targets: endangered(ctx).map(g => g.id),
  } : null,

  attack: ctx => groupsOf(ctx.board, 3 - ctx.me).length ? {
    kind: 'groups', input: 'groups', color: 3 - ctx.me, none: 'None right now',
    text: 'Can you capture any of the AI\'s stones?',
    help: 'Tap stones with only 1 liberty left, or stones that can\'t get away if you chase them. A liberty is an empty point right beside them.',
    groups: groupData(ctx, 3 - ctx.me, 'the AI\'s'), targets: targets(ctx).map(g => g.id),
  } : null,

  // A group in the thick of it: near the last move, few enough liberties to matter.
  liberties: ctx => {
    if (ctx.lastMove == null || ctx.lastMove === PASS) return null;
    const near = [...groupsOf(ctx.board, BLACK), ...groupsOf(ctx.board, 3 - BLACK)]
      .filter(g => g.libs.length >= 2 && g.libs.length <= 5 && g.stones.length >= 2)
      .map(g => ({ g, d: Math.min(...g.stones.map(p => dist(p, ctx.lastMove))) }))
      .sort((a, b) => a.d - b.d || b.g.stones.length - a.g.stones.length)[0];
    if (!near || near.d > 2) return null;
    const { g } = near, name = groupName(g, g.color === ctx.me ? 'your' : 'the AI\'s');
    return {
      kind: 'liberties', input: 'choice', show: g.stones, libs: g.libs, name, answer: g.libs.length,
      text: `How many liberties do ${name} have?`,
      help: 'They\'re circled on the board. Count the empty points right beside them, along the lines. Diagonals don\'t count.',
      choices: [1, 2, 3, 4, 5, 6].map(n => ({ value: n, label: String(n) })),
    };
  },

  plan: ctx => {
    const top = best(ctx.threat);
    if (!top || top.move === PASS) return null;
    const passed = ctx.board.clone();
    passed.play(PASS);
    if (!passed.isLegal(top.move)) return null;
    const after = passed.clone();
    after.play(top.move);
    const why = describe(boardFacts(passed, after, top.move), { level: ctx.level, mover: 3 - ctx.me, you: ctx.me, intent: true })[0] || '';
    return {
      kind: 'plan', input: 'point', none: 'Nothing worrying',
      text: 'If you skipped this turn, where would the AI play?',
      help: 'Look for your weakest stones, or a big empty area. Tap one point. This is only a guess: nothing is played.',
      points: [...new Set([top.move, ...topChoices(ctx.threat)])], why, urgent: endangered(ctx).length > 0,
    };
  },

  big: ctx => {
    const top = best(ctx.analysis);
    if (!top) return null;
    const points = topChoices(ctx.analysis, { within: 1.5 }), s = sign(ctx.me);
    // For each area, the least a move there was found to lose; areas not read have none.
    const loss = {};
    for (const m of ctx.analysis.moves) {
      if (m.move === PASS || m.visits < Math.max(4, top.visits * 0.02)) continue;
      for (const p of [m.move, ...(m.twins || [])]) loss[regionOf(p)] = Math.min(loss[regionOf(p)] ?? Infinity, (top.score - m.score) * s);
    }
    return {
      kind: 'big', input: 'point', none: 'Nothing: I would pass',
      text: 'Which area matters most right now?',
      help: ctx.depth < 8 ? 'Look for the widest empty space. Tap anywhere in it. Nothing is played.'
        : 'Look for stones that could be captured, or a border that is still open. Tap anywhere near it. Nothing is played.',
      points, loss, pass: top.move === PASS, area: top.move === PASS ? '' : regionName(top.move, ctx.level),
      open: POINTS.filter((p, i) => ctx.board.color[p] === EMPTY && Math.abs(ctx.analysis.ownership[i]) < 0.5).length,
    };
  },

  count: ctx => ctx.analysis && ctx.depth >= 10 ? {
    kind: 'count', input: 'choice', lead: ctx.analysis.score * sign(ctx.me), hidesScore: true,
    text: 'Who do you think is ahead?',
    help: 'A rough guess is fine. Count each side\'s stones and the empty points they surround. White also gets a few extra points (komi) for going second.',
    choices: [{ value: 'me', label: 'I am' }, { value: 'even', label: 'It\'s close' }, { value: 'ai', label: 'The AI is' }],
  } : null,
};

// ctx: { board, me, analysis, threat, check, depth, level, lastMove }.
// threat: the read of this position with the opponent to move.
export function buildQuestion(step, ctx) {
  const q = builders[step](ctx);
  return q && { step, ...q };
}

// Asked once a move is on the table, and answered for only after it's played:
// saying more before that would say how good the move is.
export function afterQuestion(step, move) {
  if (step === 'verify') {
    return { step, kind: 'verify', input: 'point', none: 'Somewhere else', move,
      text: `If you play ${ptName(move)}, where will the AI play next?`, help: 'Tap the point you expect. I\'ll tell you if you were right after your move.' };
  }
  return { step: 'purpose', kind: 'purpose', input: 'choice', move, text: `What do you want ${ptName(move)} to do?`,
    help: 'Pick the main reason. "Not sure" is fine.',
    choices: [{ value: 'territory', label: 'Take area' }, { value: 'protect', label: 'Protect my stones' }, { value: 'attack', label: 'Attack' },
      { value: 'link', label: 'Connect or cut' }, { value: 'unsure', label: 'Not sure' }] };
}

// ------------------------------------------------------------------ judging

const right = text => ({ result: 'right', text });
const partial = text => ({ result: 'partial', text });
const wrong = text => ({ result: 'wrong', text });
const advice = text => ({ result: 'advice', text });

function gradeGroups(q, { items = [] }) {
  const mine = q.step === 'safety', of = id => q.groups.find(g => g.id === id);
  const names = ids => join(ids.map(id => of(id).name)), be = ids => ids.length === 1 && / stone at /.test(of(ids[0]).name) ? 'is' : 'are';
  const missed = q.targets.filter(id => !items.includes(id)), extra = items.filter(id => !q.targets.includes(id));
  const hits = items.length - extra.length;
  if (missed.length) {
    const text = mine ? `${hits ? 'Also look' : 'Look'} at ${names(missed)}.` : `You could also capture ${names(missed)}.`.replace(hits ? '' : 'also ', '');
    return hits ? partial(`Yes, and there's more. ${text}`) : wrong(text);
  }
  if (!extra.length) return right(q.targets.length ? 'Right.' : mine ? 'Right, nothing is in danger.' : 'Right, nothing to capture yet.');
  const list = extra.map(of), libs = list.length === 1 ? ` with ${plural(list[0].libs, 'liberty')}` : '';
  if (hits) return right(`Right. ${cap(names(extra))} ${be(extra)} ${mine ? 'all right for now' : 'harder to catch'}.`);
  if (!mine) return advice(`I don't see a sure way to capture ${names(extra)}${libs}.`);
  return list.every(g => g.safe) ? wrong(`${cap(names(extra))}${libs} ${be(extra)} safe, even if the AI moves next.`)
    : advice(`Worth watching, but ${names(extra)} ${be(extra)} not in danger yet.`);
}

function gradeLiberties(q, { value }) {
  const at = `The liberties are ${join(q.libs.map(ptName))}.`;
  return value === q.answer ? right(`Right, ${value}.`) : wrong(`There ${q.answer === 1 ? 'is' : 'are'} ${q.answer}. ${at}`);
}

function gradePlan(q, { none, items = [] }) {
  const p = ptName(q.points[0]), why = q.why ? ` ${q.why}` : '';
  if (none) return advice(q.urgent ? `I'd watch ${p}.${why}` : `Nothing urgent, I agree. ${p} is where I'd expect it.${why}`);
  if (items.some(x => q.points.includes(x))) return advice(`Yes, ${ptName(items[0])} is what I'd expect.${items[0] === q.points[0] ? why : ''}`);
  return advice(items.some(x => q.points.some(y => dist(x, y) <= 2)) ? `Close: I'd expect ${p}.${why}` : `I'd expect ${p}.${why}`);
}

// Areas this many points worse than the best are provably smaller.
const SMALLER = 4;
function gradeBig(q, { none, items = [] }) {
  if (q.pass) return none ? right('Right, nothing is left to gain.') : advice('I think the board is settled. Passing is fine.');
  if (none) return q.open >= 4 ? wrong(`Not yet: about ${q.open} points are still undecided. Look at the ${q.area}.`) : advice(`There may be a point or two left in the ${q.area}.`);
  const [p] = items, r = regionOf(p);
  if (q.points.some(x => regionOf(x) === r || dist(x, p) <= 1)) return right('Right, that\'s where I\'d look.');
  const text = `I'd look at the ${q.area} first.`;
  return q.loss[r] >= SMALLER ? wrong(`Smaller than it looks. ${text}`) : advice(text);
}

const ADVICE_BY_SCORE = {
  me: 'Keep it simple and protect what you have.',
  even: 'Every point counts, so look for the biggest move.',
  ai: 'You need to gain somewhere: look for a weak group to attack or an area to reduce.',
};
function gradeCount(q, { value }) {
  const n = Math.round(Math.abs(q.lead)), truth = q.lead > 3 ? 'me' : q.lead < -3 ? 'ai' : 'even';
  const is = truth === 'even' ? 'It\'s close.' : `${truth === 'me' ? 'You\'re' : 'The AI is'} about ${plural(n, 'point')} ahead, komi included.`;
  const text = `${is} ${ADVICE_BY_SCORE[truth]}`;
  if (value === truth) return right(`Right. ${text}`);
  return Math.abs(q.lead) >= 6 || (truth === 'even' && Math.abs(q.lead) < 1.5) ? wrong(text) : partial(`Nearly. ${text}`);
}

const graders = { groups: gradeGroups, liberties: gradeLiberties, plan: gradePlan, big: gradeBig, count: gradeCount };
export const gradeAnswer = (q, answer) => graders[q.kind](q, answer);

// Whether the reply they pictured is the one the read after the move expects.
export function gradeVerify({ move }, { none, items = [] }, after) {
  const top = best(after);
  if (!top) return advice('');
  const at = ptName(top.move), sure = top.visits >= Math.max(1, after.playouts) * 0.4;
  const local = top.move !== PASS && dist(top.move, move) <= 3;
  if (none) return !local ? right('You were right: it needn\'t be answered nearby.') : sure ? wrong(`The AI should answer nearby, at ${at}.`) : advice('');
  const [p] = items;
  if (p === top.move || topChoices(after).includes(p)) return right(`You saw ${ptName(p)} coming.`);
  const text = `You expected ${ptName(p)}; ${top.move === PASS ? 'passing' : at} is the best answer.`;
  const e = entryFor(after, p), behind = e && e.visits >= 8 ? (top.score - e.score) * sign(after.toPlay) : null;
  return (sure && !e) || behind >= 3 ? wrong(text) : advice(text);
}

const DOES = {
  territory: f => f.type === 'purpose' && f.regions.some(r => r.kind === 'claims' || r.kind === 'builds'),
  protect: f => f.type === 'rescue' || (f.type === 'purpose' && f.regions.some(r => r.kind === 'protects')),
  attack: f => ['capture', 'atari', 'threat'].includes(f.type) || (f.type === 'purpose' && f.regions.some(r => r.kind === 'reduces')),
  link: f => ['connect', 'cut', 'separates'].includes(f.type),
};
// A word on their reason, only when the facts bear it out.
export const gradePurpose = (value, facts) => DOES[value] && facts.some(DOES[value]) ? advice('It does what you wanted it to.') : advice('');

// ------------------------------------------------------------------ choosing

// Whether this is a moment that deserves extra thought.
export function isCritical(ctx) {
  if (endangered(ctx).length || targets(ctx).length) return true;
  const top = best(ctx.analysis);
  if (!top || top.move === PASS) return false;
  const next = ctx.analysis.moves.find(m => m !== top && m.visits >= top.visits * 0.03);
  return !!next && (top.score - next.score) * sign(ctx.me) >= 4;
}

// How likely one, two or three questions are. Quiet turns sometimes get more
// too, so the number of questions never says "there is something here".
const ODDS = { quiet: [0.7, 0.25, 0.05], critical: [0.3, 0.5, 0.2] };
const REPEATED = 0.15; // for a step asked in the last two turns

function weigh(ctx, critical) {
  const fight = groupsOf(ctx.board, ctx.me).some(g => g.libs.length <= 2);
  const opening = ctx.depth < 6;
  return {
    safety: endangered(ctx).length ? 4 : opening ? 0.2 : 1,
    attack: targets(ctx).length ? 3 : opening ? 0.1 : 0.7,
    liberties: ctx.level === 'beginner' ? fight ? 2 : 0.7 : ctx.level === 'improving' && fight ? 0.4 : 0,
    plan: critical ? 2 : 1,
    big: opening ? 3 : critical ? 0.7 : 2,
    count: ctx.depth >= 14 && !critical ? 0.8 : 0,
    verify: critical ? 2.5 : 1.5,
    purpose: critical ? 0.3 : 0.8,
  };
}

function draw(weights, random) {
  const list = Object.entries(weights).filter(([, w]) => w > 0);
  let left = random() * list.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of list) if ((left -= w) < 0) return k;
  return list.length ? list.at(-1)[0] : null;
}

// This turn's questions: { questions, after }, after being the step to ask
// about once a move is on the table, or null. often: 'every' turn, or only at
// 'key' moments. recent: steps asked in the last two turns; misses: a weight
// per step, 1 is normal (training.js).
export function pickQuestions(ctx, { often = 'every', recent = [], misses = {}, random = Math.random } = {}) {
  const nothing = { questions: [], after: null };
  // The first move of each side: the coach talks about openings instead.
  if (ctx.depth < 2 || !['every', 'key'].includes(often)) return nothing;
  const top = best(ctx.analysis);
  // Nothing left to play: the only thing to ask is whether they see it.
  if (top && top.move === PASS) return recent.includes('big') ? nothing : { questions: [buildQuestion('big', ctx)], after: null };
  const critical = isCritical(ctx);
  // One quiet turn in five is asked about too: silence mustn't mean "nothing here".
  if (often === 'key' && !critical && random() >= 0.2) return nothing;

  const weights = weigh(ctx, critical);
  for (const k of Object.keys(weights)) weights[k] *= (misses[k] ?? 1) * (recent.includes(k) ? REPEATED : 1);
  const odds = critical ? ODDS.critical : ODDS.quiet;
  const count = +draw({ 1: odds[0], 2: odds[1], 3: odds[2] }, random);
  const chosen = new Map();
  let after = null, asked = 0;
  while (asked < count) {
    const step = draw(weights, random);
    if (!step) break;
    weights[step] = 0;
    if (step === 'verify' || step === 'purpose') { after = step; weights.verify = weights.purpose = 0; asked++; continue; }
    const q = buildQuestion(step, ctx);
    if (q) { chosen.set(step, q); asked++; }
  }
  return { questions: ORDER.filter(k => chosen.has(k)).map(k => chosen.get(k)), after };
}
