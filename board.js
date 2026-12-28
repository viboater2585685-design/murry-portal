// Pure rules for the desktop portal (no page, no network), so they can be tested with node.
export const GROUPS = [['active', 'Active'], ['solid', 'Solid prospects'], ['longer', 'Longer term']];
export const TAGS = [['hot', 'Hot'], ['client', 'Client'], ['lead', 'Lead'], ['prospect', 'Prospect'], ['owner', 'Owner'], ['past_client', 'Past client'], ['past_owner', 'Past owner'],
  ['staff', 'BYS staff'], ['broker', 'Broker'], ['vendor', 'Vendor'], ['surveyor', 'Surveyor'], ['personal', 'Personal']];
export const tagLabel = t => (TAGS.find(([k]) => k === t) || [t, String(t || 'No tag').replace(/_/g, ' ')])[1];
const BOARD = new Set(['hot', 'client', 'lead', 'prospect', 'owner']);
/** The deal is done: off the board and never going quiet, but still in Murry with all their history. */
export const isPast = f => f.tag === 'past_client' || f.tag === 'past_owner';
const DAY = 864e5;

export const norm = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
export const daysSince = (t, now) => t ? Math.floor((now - new Date(t)) / DAY) : null;

/** Whole-word check, so "Ann Lee" isn't found inside "Joann Leeds". */
export function mentions(text, name) {
  const t = norm(text), n = norm(name);
  if (!n.includes(' ')) return false; // one-word names match too many people
  for (let i = t.indexOf(n); i >= 0; i = t.indexOf(n, i + 1)) {
    if (!/[\p{L}\p{N}]/u.test(t[i - 1] || ' ') && !/[\p{L}\p{N}]/u.test(t[i + n.length] || ' ')) return true;
  }
  return false;
}

/** A sender as a phone number (last 10 digits) or email address, or '' for a plain name. Same rules as the phone's People.kt. */
export function handle(who) {
  const s = String(who ?? ''), mail = s.match(/[\w.+'-]+@[\w-]+(\.[\w-]+)+/);
  if (mail) return mail[0].toLowerCase();
  const d = s.replace(/\D/g, '');
  return d.length < 7 || d.length > 15 || (s.match(/\p{L}/gu) || []).length > 2 ? '' : d.slice(-10);
}
const handles = c => [...(c.phones || []), c.phone, ...(c.emails || []), c.email].map(handle).filter(Boolean);

/** Rows about someone Jason excluded never show, whatever table they came from. */
export function hiddenNames(contacts) {
  return new Set(['mandy', 'mandy walker', 'mom', 'dad', ...contacts.filter(c => c.review_status === 'excluded').flatMap(c => [norm(c.name), ...handles(c)])].filter(Boolean));
}
export const isHidden = (hidden, who) => { const n = norm(who); return !!n && (hidden.has(n) || hidden.has(handle(who)) || n.includes('mandy walker')); };

/** Finds whose a sender is: by linked number or email first, then by exact name. */
export function finder(list, contact = x => x) {
  const by = new Map();
  for (const x of list) by.set(norm(contact(x).name), x);
  for (const x of list) for (const h of handles(contact(x))) by.set(h, x);
  return who => by.get(handle(who)) || by.get(norm(who)) || null;
}

/** One file per client: contact plus every call, alert, follow-up and task that names them. */
export function buildFiles({ contacts, calls, feed, followUps, tasks }, now = Date.now()) {
  const files = contacts.filter(c => c.review_status === 'approved').map(c => ({ c, key: norm(c.name), tag: c.tags?.[0] || '', log: [], todo: [] }));
  const find = finder(files, f => f.c);
  for (const r of calls) find(r.contact_name)?.log.push({ type: 'call', at: r.started_at, r });
  for (const r of feed) {
    if (r.kind === 'call') continue; // the call itself is already in the file
    const own = find(r.title);
    if (own) own.log.push({ type: r.kind, at: r.occurred_at, r });
    for (const f of files) if (f !== own && BOARD.has(f.tag) && mentions(r.body, f.key)) f.log.push({ type: r.kind, at: r.occurred_at, r, mention: true });
  }
  for (const [table, rows] of [['follow_ups', followUps], ['tasks', tasks]])
    for (const r of rows) find(r.contact_name)?.todo.push({ table, r });
  for (const f of files) {
    f.log.sort((a, b) => new Date(b.at) - new Date(a.at));
    f.todo.sort(byDue);
    f.last = f.log.find(x => !x.mention) || null; // someone else naming them isn't contact with them
    f.quiet = daysSince(f.last?.at, now);
    f.group = groupOf(f);
  }
  return files;
}

/** Hot and Client are active. Lead, Prospect and Owner are solid with contact in 90 days or something to do, otherwise longer term. */
export function groupOf(f) {
  if (!BOARD.has(f.tag)) return null;
  if (f.tag === 'hot' || f.tag === 'client') return 'active';
  return f.todo.length || (f.quiet !== null && f.quiet <= 90) ? 'solid' : 'longer';
}

/** To-dos first (soonest due), then most recent contact, then name. */
export function boardOrder(a, b) {
  if (!!b.todo.length !== !!a.todo.length) return b.todo.length ? 1 : -1;
  if (a.todo.length) { const d = byDue(a.todo[0], b.todo[0]); if (d) return d; }
  return new Date(b.last?.at || 0) - new Date(a.last?.at || 0) || a.key.localeCompare(b.key);
}
export function byDue(a, b) { return (a.r.due_at ? +new Date(a.r.due_at) : Infinity) - (b.r.due_at ? +new Date(b.r.due_at) : Infinity) || 0; }

export function dueBucket(due, now = new Date()) {
  if (!due) return 'none';
  const d = new Date(due), start = new Date(now.getFullYear(), now.getMonth(), now.getDate()), next = new Date(start); next.setDate(next.getDate() + 1);
  return d < start ? 'over' : d < next ? 'today' : 'later';
}

// ---------- pipeline: the phone's full-screen Pipeline (LeadTier.kt, MurryWidget.kt) ----------
export const TIERS = [['hot', 'Hot', 'Hot'], ['lead', 'New lead', 'Leads'], ['client', 'Client', 'Clients'], ['other', 'Alert', 'Other']];
const HOT = /\b(offers?|sea ?trial|survey|deposit|ready to (buy|move|sign)|purchase|financ\w*|trade[- ]?in|LOI|cash buyer|closing|wire|under contract|best price|counter)\b/i;
const TIER_OF_TAG = { hot: 'hot', lead: 'lead', prospect: 'lead', client: 'client', owner: 'client', past_client: 'client', past_owner: 'client',
  vendor: 'other', broker: 'other', surveyor: 'other', sabre_staff: 'other', cutwater_staff: 'other', marex_staff: 'other', backcove_staff: 'other', personal: 'other' };

/** The alert without its "Text: Name" or "Email from Name:" opening, which the row already shows. */
export function alertText(r) {
  const t = String(r.body ?? '').trim(), nl = t.indexOf('\n');
  if (/^(Text|Email): /.test(t)) return nl < 0 ? '' : t.slice(nl + 1).trim();
  const m = t.match(/^(Voicemail from |Website inquiry from |BYS: |Contract: |Call with |Email from )/);
  if (!m) return nl < 0 ? t : t.slice(nl + 1).trim() || t;
  const rest = t.slice(m[0].length), i = rest.indexOf(':');
  return (i < 0 ? rest : rest.slice(i + 1)).trim();
}

/** Jason's tag decides; without one, buying words, then whether he already knows them. The phone also checks its own address book, which isn't here. */
export function tierOf(r, contact, callers) {
  if (r.kind === 'other') return 'other';
  const t = TIER_OF_TAG[contact?.tags?.[0]];
  if (t) return t;
  if (HOT.test(alertText(r))) return 'hot';
  const n = norm(r.title);
  return callers.has(n) || (r.kind === 'text' && /\p{L}/u.test(n)) ? 'client' : 'lead';
}

/** Every alert, newest first, with its group, plus the counts for today and the last 7 days. */
export function pipeline({ contacts, calls, feed }, now = Date.now()) {
  const find = finder(contacts), callers = new Set(calls.map(c => norm(c.contact_name)).filter(n => /\p{L}/u.test(n)));
  const all = feed.map(r => ({ r, c: find(r.title) })).filter(({ c }) => c?.review_status !== 'excluded').map(({ r, c }) => ({ r, c, tier: tierOf(r, c, callers) }))
    .sort((a, b) => new Date(b.r.occurred_at) - new Date(a.r.occurred_at));
  const rows = all.filter(({ c }) => c?.tags?.[0] !== 'personal'); // the phone keeps personal contacts out of the Pipeline
  const week = rows.filter(x => now - new Date(x.r.occurred_at) <= 7 * DAY), day = new Date(now).toDateString();
  return { all, rows, week, today: rows.filter(x => new Date(x.r.occurred_at).toDateString() === day).length, count: Object.fromEntries(TIERS.map(([k]) => [k, week.filter(x => x.tier === k).length])) };
}
/** An alert still needs Jason while it is open, or once its snooze has run out. */
export const waiting = (r, now = Date.now()) => r.status === 'open' || (r.status === 'snoozed' && new Date(r.snoozed_until || 0) <= now);
export function initials(who) {
  const w = String(who ?? '').split(/[ ._@]+/).filter(x => /^\p{L}/u.test(x));
  return !w.length ? '#' : (w.length === 1 ? w[0].slice(0, 2).replace(/^./, c => c.toUpperCase()) : w[0][0].toUpperCase() + w[1][0].toUpperCase());
}
export function ago(t, now = Date.now()) {
  const m = Math.floor((now - new Date(t)) / 6e4);
  return m < 1 ? 'now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
}

/** Phone status shown in the menu on every page, from public.device_health. */
export function healthState(d, now = Date.now()) {
  if (!d) return ['warn', 'No phone check-in yet'];
  const h = (now - new Date(d.updated_at)) / 36e5, n = d.problems?.length || 0;
  return h > 3 ? ['warn', `Phone quiet ${Math.floor(h)} h`] : d.ok ? ['ok', 'Phone OK'] : ['bad', `Phone: ${n} problem${n === 1 ? '' : 's'}`];
}

/** Every word typed has to appear somewhere; phone numbers match on digits. */
export function matches(q, ...fields) {
  const hay = norm(fields.flat().filter(Boolean).join(' ')), d = String(q).replace(/\D/g, '');
  if (d.length >= 4 && /^[\d\s()+.-]+$/.test(q.trim())) return hay.replace(/[\s()+.-]/g, '').includes(d);
  return norm(q).split(' ').every(w => hay.includes(w));
}
