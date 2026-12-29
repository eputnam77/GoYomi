// Reading the saved game back. A save that can't be read is set aside before
// anything new is saved over it, so the player can still get at it. Pure but
// for the store (storage.js safeStorage).
import { BLACK, WHITE } from './board.js';
import { Game } from './game.js';

export const STORE = 'goYomi.v1';
const OLD_STORE = 'goDojo.v1'; // autosaves from before the rename
const UNREADABLE = 'goYomi.v1.unreadable';

const list = v => Array.isArray(v) ? v : [];

// Throws when the record can't be read. scoring: the counted position that was on show, or null.
function restoreGame(d) {
  const game = Game.fromSGF(d.sgf);
  const at = path => { let n = game.root; for (const i of list(path)) { if (!n.children[i]) return null; n = n.children[i]; } return n; };
  let n = game.root;
  for (const i of list(d.path)) { if (!n.children[i]) break; n = n.children[i]; }
  game.goTo(n);
  for (const e of list(d.dead)) {
    const m = e && at(e.path);
    // Only stones actually on that board can be marked dead.
    if (m) m.scoredDead = new Set(list(e.points).filter(p => m.board.color[p] === BLACK || m.board.color[p] === WHITE));
  }
  return {
    game,
    gameId: typeof d.gameId === 'string' && d.gameId ? d.gameId : String(Date.now()),
    resigned: [BLACK, WHITE].includes(d.resigned) ? d.resigned : 0,
    scoring: d.scoring ? at(d.scoring) : null,
  };
}

// Returns { settings, saved, damaged }: the settings as stored (unchecked) or
// null, the game (see restoreGame) or null, and the save's raw text if its game
// couldn't be read. Good settings survive a bad game.
export function readSave(storage) {
  let raw = null, settings = null;
  try {
    raw = storage.getItem(STORE) || storage.getItem(OLD_STORE);
    const d = raw ? JSON.parse(raw) : null;
    if (!d) return { settings, saved: null, damaged: null };
    if (d.settings && typeof d.settings === 'object') settings = d.settings;
    return { settings, saved: restoreGame(d), damaged: null };
  } catch (e) {
    console.warn('Could not restore saved game', e);
    return { settings, saved: null, damaged: raw };
  }
}

// The save set aside. text: its raw text, or null. safe: false when the copy
// couldn't be stored, so the original mustn't be saved over yet.
export function unreadableSave(storage) {
  let text = null, safe = true;
  try { text = storage.getItem(UNREADABLE); } catch { /* none to show */ }
  return {
    get text() { return text; },
    get safe() { return safe; },
    keep(raw) {
      text = raw;
      try { storage.setItem(UNREADABLE, raw); safe = true; } catch { safe = false; }
    },
    remove() {
      text = null; safe = true;
      try { storage.removeItem(UNREADABLE); } catch { /* offered again next time */ }
    },
  };
}
