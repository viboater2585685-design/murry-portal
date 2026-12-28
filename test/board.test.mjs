// node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFiles, boardOrder, mentions, hiddenNames, isHidden, dueBucket, matches, healthState, finder, pipeline, isPast, alertText, initials, waiting } from '../board.js';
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
test('a past client leaves the board but keeps the file and history', () => {
  const f = one({ contacts: [con('Pat Doe', 'past_client')], calls: [{ contact_name: 'Pat Doe', started_at: ago(109) }] });
  assert.equal(f.group, null); assert.ok(isPast(f)); assert.equal(f.log.length, 1); assert.ok(!isPast(one({ contacts: [con('Pat Doe', 'client')] })));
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
test('a sender is found by linked number or email, then by name', () => {
  const pat = con('Pat Doe', 'lead', { phones: ['3605550101'], emails: ['pat@example.com'] }), find = finder([pat, con('Lee Roe', 'client')]);
  assert.equal(find('(360) 555-0101'), pat); assert.equal(find('+13605550101'), pat); assert.equal(find('Pat D <PAT@example.com>'), pat); assert.equal(find('lee  roe').name, 'Lee Roe');
  assert.equal(find('Sample Marine 12 Dock 34'), null); assert.equal(find(''), null);
  assert.equal(one({ contacts: [pat], feed: [{ kind: 'email', title: 'pat@example.com', body: 'hi', occurred_at: ago(1) }] }).log.length, 1);
  assert.ok(isHidden(hiddenNames([{ ...pat, review_status: 'excluded' }]), '360-555-0101'));
});
test('pipeline groups follow the phone: tag, buying words, known people, then new leads', () => {
  const contacts = [con('Pat Doe', 'owner'), con('Vic Vendor', 'vendor'), con('Home Friend', 'personal'), con('No Show', '', { review_status: 'excluded' }), con('Untagged Al', '')];
  const f = (title, kind, body, d = 1) => ({ title, kind, body, occurred_at: ago(d) });
  const p = pipeline(data({ contacts, calls: [{ contact_name: 'Known Caller' }], feed: [f('Pat Doe', 'text', 'Text: Pat Doe\nready to buy'), f('Vic Vendor', 'email', 'Email from Vic Vendor: survey done'), f('Home Friend', 'text', 'x'), f('No Show', 'text', 'x'),
    f('Untagged Al', 'email', 'Email from Untagged Al: wants a sea trial'), f('Known Caller', 'email', 'Email from Known Caller: hello'), f('360-555-0199', 'text', 'Text: 360-555-0199\nhello'), f('SignNow', 'other', 'SignNow\nsurvey', 0), f('New Person', 'web', 'Website inquiry from New Person: hi', 9)] }), now);
  assert.deepEqual(Object.fromEntries(p.rows.map(x => [x.r.title, x.tier])), { SignNow: 'other', 'Pat Doe': 'client', 'Vic Vendor': 'other', 'Untagged Al': 'hot', 'Known Caller': 'client', '360-555-0199': 'lead', 'New Person': 'lead' });
  assert.equal(p.today, 1); assert.deepEqual(p.count, { hot: 1, lead: 1, client: 2, other: 2 }); assert.equal(p.rows[0].r.title, 'SignNow');
});
test('alert text drops the opening the row already shows', () => {
  assert.equal(alertText({ body: 'Text: Pat Doe\nSee you: 9am' }), 'See you: 9am'); assert.equal(alertText({ body: 'Email from Pat Doe: about the offer\nTo do: reply' }), 'about the offer\nTo do: reply');
  assert.equal(alertText({ body: 'SignNow\nSigned' }), 'Signed'); assert.equal(alertText({ body: 'Just a line' }), 'Just a line'); assert.equal(initials('pat doe'), 'PD'); assert.equal(initials('360-555'), '#');
});
test('an alert waits while open or once its snooze ends; personal contacts stay in Alerts only', () => {
  assert.ok(waiting({ status: 'open' }, now)); assert.ok(waiting({ status: 'snoozed', snoozed_until: ago(1) }, now)); assert.ok(!waiting({ status: 'snoozed', snoozed_until: ago(-1) }, now)); assert.ok(!waiting({ status: 'done' }, now));
  const p = pipeline(data({ contacts: [con('Home Friend', 'personal')], feed: [{ title: 'Home Friend', kind: 'text', body: 'x', occurred_at: ago(1) }] }), now); assert.equal(p.rows.length, 0); assert.equal(p.all.length, 1);
});
