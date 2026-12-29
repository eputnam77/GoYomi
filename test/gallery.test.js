// The picture guide in Learn: every word has a picture and a meaning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WORDS, MARKS, galleryHtml } from '../src/gallery.js';

test('gallery: every word has a picture and a meaning, drawn with colors the board defines', () => {
  for (const [name, art, about] of [...WORDS, ...MARKS]) { assert.match(art, /^<svg/, name); assert.match(about, /\.$/, name); }
  const view = readFileSync(new URL('../src/view.js', import.meta.url), 'utf8');
  for (const [, id] of galleryHtml().matchAll(/url\(#(\w+)\)/g)) assert.ok(view.includes(`id="${id}"`), id);
});
