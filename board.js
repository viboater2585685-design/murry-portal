// Pure rules for the desktop portal (no page, no network), so they can be tested with node.
export const GROUPS = [['active', 'Active'], ['solid', 'Solid prospects'], ['longer', 'Longer term']];
export const TAGS = [['hot', 'Hot'], ['client', 'Client'], ['lead', 'Lead'], ['prospect', 'Prospect'], ['owner', 'Owner'], ['past_client', 'Past client'], ['past_owner', 'Past owner'],
  ['staff', 'BYS staff'], ['broker', 'Broker'], ['vendor', 'Vendor'], ['surveyor', 'Surveyor'], ['personal', 'Personal']];
export const tagLabel = t => (TAGS.find(([k]) => k === t) || [t, String(t || 'No tag').replace(/_/g, ' ')])[1];
const BOARD = new Set(['hot', 'client', 'lead', 'prospect', 'owner']);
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

/** Rows about someone Jason excluded never show, whatever table they came from. */
export function hiddenNames(contacts) {
  return new Set(['mandy', 'mandy walker', 'mom', 'dad', ...contacts.filter(c => c.review_status === 'excluded').map(c => norm(c.name))].filter(Boolean));
}
export const isHidden = (hidden, who) => { const n = norm(who); return !!n && (hidden.has(n) || n.includes('mandy walker')); };

/** One file per client: contact plus every call, alert, follow-up and task that names them. */
export function buildFiles({ contacts, calls, feed, followUps, tasks }, now = Date.now()) {
  const files = contacts.filter(c => c.review_status === 'approved').map(c => ({ c, key: norm(c.name), tag: c.tags?.[0] || '', log: [], todo: [] }));
  const byName = new Map(files.map(f => [f.key, f]));
  for (const r of calls) byName.get(norm(r.contact_name))?.log.push({ type: 'call', at: r.started_at, r });
  for (const r of feed) {
    if (r.kind === 'call') continue; // the call itself is already in the file
    const own = byName.get(norm(r.title));
    if (own) own.log.push({ type: r.kind, at: r.occurred_at, r });
    for (const f of files) if (f !== own && BOARD.has(f.tag) && mentions(r.body, f.key)) f.log.push({ type: r.kind, at: r.occurred_at, r, mention: true });
  }
  for (const [table, rows] of [['follow_ups', followUps], ['tasks', tasks]])
    for (const r of rows) byName.get(norm(r.contact_name))?.todo.push({ table, r });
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
