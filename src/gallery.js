// The picture guide in Learn: the stones, the words the coach uses, and its marks
// on the board. Plain HTML from pure functions. The stones' and the board's colors
// (gB, gW, gWood) are defined in view.js.

// Part of a board, `size` points each way. Places are [column, row] from the top left.
const at = ([c, r]) => [c * 100 + 50, r * 100 + 50];
const stone = (place, dark, opacity = 1) => { const [x, y] = at(place); return `<circle cx="${x}" cy="${y}" r="47" fill="url(#${dark ? 'gB' : 'gW'})" opacity="${opacity}"/>`; };
const dot = (place, color) => { const [x, y] = at(place); return `<circle cx="${x}" cy="${y}" r="17" fill="${color}"/>`; };
const ring = (place, color, extra = '') => { const [x, y] = at(place); return `<circle cx="${x}" cy="${y}" r="48" fill="none" stroke="${color}" stroke-width="10"${extra}/>`; };
const text = (place, words, color) => { const [x, y] = at(place); return `<text x="${x}" y="${y + 2}" class="stone-num" fill="${color}" font-size="46">${words}</text>`; };
const square = (place, dark) => { const [x, y] = at(place); return `<rect x="${x - 19}" y="${y - 19}" width="38" height="38" fill="${dark ? '#111' : '#fafafa'}" stroke="${dark ? '#fafafa' : '#111'}" stroke-width="3"/>`; };
function scene({ size = 3, black = [], white = [], over = '', edge = false }) {
  const side = size * 100, start = edge ? 50 : 0;
  let out = `<rect width="${side}" height="${side}" fill="url(#gWood)"/>`;
  // With an edge, the lines stop at the top left corner of the board.
  for (let i = 0; i < size; i++) out += `<path d="M${start} ${i * 100 + 50}H${side}M${i * 100 + 50} ${start}V${side}" stroke="#2b1a05" stroke-width="5"/>`;
  out += black.map(p => stone(p, true)).join('') + white.map(p => stone(p, false)).join('');
  return `<svg viewBox="0 0 ${side} ${side}" aria-hidden="true">${out}${over}</svg>`;
}
const RED = '#e03131', ORANGE = '#f08c00', GREEN = '#2f9e61', BLUE = '#1c7ed6';
const beside = [[1, 0], [0, 1], [2, 1], [1, 2]];

export const WORDS = [
  ['Stones', scene({ black: [[0, 1]], white: [[2, 1]] }), 'You and the AI take turns placing these on the crossing points. They never move.'],
  ['Liberties', scene({ black: [[1, 1]], over: beside.map(p => dot(p, GREEN)).join('') }), 'The empty points right beside a stone. This one has four.'],
  ['Group', scene({ black: [[0, 1], [1, 1], [1, 2]] }), 'Stones joined along the lines. They live or die together.'],
  ['Atari', scene({ black: [[1, 1]], white: [[1, 0], [0, 1], [2, 1]], over: dot([1, 2], RED) }), 'One liberty left. White can capture on the red point.'],
  ['Capture', scene({ white: [[1, 0], [0, 1], [2, 1], [1, 2]], over: stone([1, 1], true, 0.35) }), 'The last liberty is filled, so the stone comes off the board.'],
  ['Eyes', scene({ size: 5, edge: true, black: [[0, 1], [1, 1], [2, 1], [3, 1], [1, 0], [3, 0]], over: dot([0, 0], GREEN) + dot([2, 0], GREEN) }), 'Empty points a group surrounds. With two separate eyes it can never be captured.'],
  ['Territory', scene({ size: 4, edge: true, black: [[2, 0], [2, 1], [2, 2], [1, 2], [0, 2]], over: [[0, 0], [1, 0], [0, 1], [1, 1]].map(p => square(p, true)).join('') }), 'Empty points only you surround. Each is worth a point at the end.'],
  ['Pass', '<svg viewBox="0 0 100 100" aria-hidden="true"><rect x="4" y="28" width="92" height="44" rx="12" fill="#f6f1e6" stroke="#a8946e" stroke-width="3"/><text x="50" y="51" class="stone-num" fill="#27231d" font-size="26">Pass</text></svg>', 'Skip your turn when no move gains anything. Two passes in a row end the game.'],
];
export const MARKS = [
  ['Number', scene({ size: 1, black: [[0, 0]], over: text([0, 0], '3', '#f5f3ee') }), 'How many liberties the group has. Red means one is left.'],
  ['Red dashes', scene({ size: 1, white: [[0, 0]], over: ring([0, 0], RED, ' stroke-dasharray="18 10"') }), 'This group is in atari.'],
  ['Small square', scene({ size: 1, black: [[0, 0]], over: square([0, 0], false) }), 'The coach thinks this stone is dead.'],
  ['Orange ring', scene({ size: 1, black: [[0, 0]], over: ring([0, 0], ORANGE) }), 'Look here before you move.'],
  ['Blue box', scene({ size: 3, over: `<rect x="14" y="14" width="272" height="272" rx="22" fill="${BLUE}" fill-opacity=".12" stroke="${BLUE}" stroke-width="9" stroke-dasharray="26 16"/>` }), 'A clue: an area worth a look.'],
  ['Green and blue discs', scene({ size: 2, over: dot([0, 0], GREEN).replace('r="17"', 'r="42"') + dot([1, 1], BLUE).replace('r="17"', 'r="42"') }), 'Green is the coach\'s best move. Blue ones are good too.'],
];
const list = items => `<dl class="gallery">${items.map(([name, art, about]) => `<div>${art}<dt>${name}</dt><dd>${about}</dd></div>`).join('')}</dl>`;
export const galleryHtml = () => `${list(WORDS)}<h3>Marks on the board</h3>${list(MARKS)}`;
