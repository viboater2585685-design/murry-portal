// node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFiles, boardOrder, mentions, hiddenNames, isHidden, dueBucket, matches, healthState } from '../board.js';
const now = Date.parse('2027-01-05T18:00:00Z'), ago = d => new Date(now - d * 864e5).toISOString();
const con = (name, tag, x = {}) => ({ name, tags: tag ? [tag] : [], review_status: 'approved', ...x });
const data = x => ({ contacts: [], calls: [], feed: [], followUps: [], tasks: [], ...x });
const one = x => buildFiles(data(x), now)[0];

test('groups follow tag, recent contact and open work', () => {
  assert.equal(one({ contacts: [con('Pat Doe', 'client')] }).group, 'active');
  assert.equal(one({ contacts: [con('Pat Doe', 'hot')] }).group, 'active');
  assert.equal(one({ contacts: [con('Pat Doe', 'lead')] }).group, 'longer');
  assert.equal(one({ contacts: [con('Pat Doe', 'lead')], calls: [{ contact_name: 'pat doe', started_at: ago(90) }] }).group, 'solid');
  assert.equal(one({ contacts: [con('Pat Doe', 'owner')], calls: [{ contact_name: 'Pat Doe', started_at: ago(92) }] }).group, 'longer');
  assert.equal(one({ contacts: [con('Pat Doe', 'owner')], tasks: [{ contact_name: 'Pat Doe' }] }).group, 'solid');
  assert.equal(one({ contacts: [con('Pat Doe', 'vendor')] }).group, null);
  assert.equal(one({ contacts: [con('Pat Doe', '')] }).group, null);
});
test('pending and excluded contacts get no file', () => {
  assert.equal(buildFiles(data({ contacts: [con('A B', 'lead', { review_status: 'pending' }), con('C D', '', { review_status: 'excluded' })] }), now).length, 0);
});
test("a lender's note joins the file but doesn't count as contact", () => {
  const f = one({ contacts: [con('Pat Doe', 'client')], feed: [{ kind: 'email', title: 'Lender', body: 'About the Pat Doe deal', occurred_at: ago(1) }, { kind: 'text', title: 'Pat Doe', body: 'hi', occurred_at: ago(12) }] });
  assert.equal(f.log.length, 2); assert.equal(f.quiet, 12); assert.equal(f.log[0].mention, true);
});
test('call alerts are not listed twice', () => {
  const f = one({ contacts: [con('Pat Doe', 'client')], calls: [{ contact_name: 'Pat Doe', started_at: ago(1) }], feed: [{ kind: 'call', title: 'Pat Doe', occurred_at: ago(1) }] });
  assert.equal(f.log.length, 1);
});
test('name matching is whole words and never one word', () => {
  assert.ok(mentions('Email from Ann Lee, buyer', 'Ann Lee')); assert.ok(!mentions('Joann Leeds', 'Ann Lee')); assert.ok(!mentions('Rick called', 'Rick'));
});
test('excluded people stay hidden', () => {
  const h = hiddenNames([con('No Show', '', { review_status: 'excluded' }), con('', '', { review_status: 'excluded' })]);
  assert.ok(isHidden(h, 'no  show')); assert.ok(isHidden(h, 'Mandy')); assert.ok(isHidden(h, 'Mom')); assert.ok(isHidden(h, 'Mandy Walker cell')); assert.ok(!isHidden(h, 'Pat Doe')); assert.ok(!isHidden(h, ''));
});
test('order: due soonest, then undated work, then latest contact', () => {
  const fs = buildFiles(data({ contacts: ['A A', 'B B', 'C C', 'D D'].map(n => con(n, 'client')), calls: [{ contact_name: 'A A', started_at: ago(1) }],
    tasks: [{ contact_name: 'C C' }, { contact_name: 'D D', due_at: ago(2) }] }), now).sort(boardOrder);
  assert.deepEqual(fs.map(f => f.key), ['d d', 'c c', 'a a', 'b b']);
});
test('due buckets and search', () => {
  const n = new Date(2027, 0, 5, 15);
  assert.equal(dueBucket(new Date(2027, 0, 5, 8), n), 'today'); assert.equal(dueBucket(new Date(2027, 0, 4, 23), n), 'over'); assert.equal(dueBucket(new Date(2027, 0, 6), n), 'later'); assert.equal(dueBucket(null, n), 'none');
  assert.ok(matches('360-555', '3605550101')); assert.ok(matches('sabre pat', 'Pat Doe', ['Sabre 48'])); assert.ok(!matches('sabre pat', 'Pat Doe'));
});
test('phone status goes amber when quiet and red on problems', () => {
  assert.deepEqual(healthState(null, now), ['warn', 'No phone check-in yet']);
  assert.deepEqual(healthState({ updated_at: ago(0), ok: true, problems: [] }, now), ['ok', 'Phone OK']);
  assert.deepEqual(healthState({ updated_at: ago(0), ok: false, problems: ['x'] }, now), ['bad', 'Phone: 1 problem']);
  assert.deepEqual(healthState({ updated_at: ago(1), ok: true, problems: [] }, now), ['warn', 'Phone quiet 24 h']);
});
