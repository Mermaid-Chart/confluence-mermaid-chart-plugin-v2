import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeUpdated } from './updatedLabel.js';

const now = Date.UTC(2026, 11, 8, 12, 0, 0);
const ago = (seconds) => String(now - seconds * 1000);
const text = (updatedAt) => describeUpdated(updatedAt, { now, locale: 'en' })?.text;

test('no label without a usable time (macros saved before updatedAt existed)', () => {
  assert.equal(describeUpdated(undefined, { now }), null);
  assert.equal(describeUpdated('', { now }), null);
  assert.equal(describeUpdated('not a time', { now }), null);
  assert.equal(describeUpdated('0', { now }), null);
});

test('recent saves read as relative times', () => {
  assert.equal(text(ago(5)), 'Last updated just now');
  assert.equal(text(ago(-30)), 'Last updated just now');
  assert.equal(text(ago(2 * 60)), 'Last updated 2 min ago');
  assert.equal(text(ago(60 * 60)), 'Last updated 1 hour ago');
  assert.equal(text(ago(26 * 60 * 60)), 'Last updated yesterday');
  assert.equal(text(ago(3 * 24 * 60 * 60)), 'Last updated 3 days ago');
});

test('older saves show the date', () => {
  assert.equal(text(String(Date.UTC(2026, 0, 15, 12))), 'Last updated on Jan 15, 2026');
});

test('the hover text and machine-readable time give the exact moment', () => {
  const label = describeUpdated(ago(120), { now, locale: 'en' });
  assert.match(label.title, /^Diagram last saved to this page: /);
  assert.equal(label.iso, new Date(now - 120 * 1000).toISOString());
});
