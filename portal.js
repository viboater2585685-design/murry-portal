import { createClient } from '/vendor/supabase-2.105.0.js';
import { GROUPS, TAGS, tagLabel, buildFiles, boardOrder, byDue, hiddenNames, isHidden, dueBucket, matches, norm, healthState, finder, pipeline, isPast, TIERS, alertText, initials, ago, waiting } from '/board.js';
const sb = createClient('https://uaqkbkzxefmiqxolkhwn.supabase.co', 'sb_publishable_aXUUSwUk429T6_Vok2aIiQ_yRU64Q_U',
  { auth: { experimental: { passkey: true }, detectSessionInUrl: true, persistSession: true } });
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const when = t => t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const day = t => { const d = new Date(t); return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }); };

// ---------- sign-in ----------
const msg = t => $('msg').textContent = t || '';
const show = v => { $('gate').hidden = false; $('app').hidden = true; ['v-login','v-setup','v-register','v-phone'].forEach(x => $(x).hidden = x !== v); };
const store = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch (e) {} } };
if (new URLSearchParams(location.search).has('phone')) store.set('murry_connect_phone', String(Date.now()));
if (location.hash === '#connect-phone') { store.set('murry_connect_phone', String(Date.now())); history.replaceState(null, '', location.pathname); }
const wantsPhone = () => { const t = Number(store.get('murry_connect_phone') || 0); return t && Date.now() - t < 30 * 60 * 1000; };
// Always 'local': the default signs out every device, which would cut the phone off from Murry cloud.
const signOutHere = () => sb.auth.signOut({ scope: 'local' });

$('toPhone').onclick = async () => { msg();
  // Fresh session for the phone, then forget it here so the two never share a refresh token.
  const { data, error } = await sb.auth.refreshSession();
  if (error || !data.session) { msg('Could not get a session. Sign in again.'); return; }
  const rt = data.session.refresh_token;
  store.set('murry_connect_phone', null);
  sb.auth.stopAutoRefresh(); localStorage.removeItem('sb-uaqkbkzxefmiqxolkhwn-auth-token'); // forget it here WITHOUT revoking it: signOut revokes the token the phone needs
  location.href = 'murry://auth?rt=' + encodeURIComponent(rt);
  setTimeout(() => { show('v-login'); msg('If Murry did not open, make sure the latest Murry is installed, then try Connect again.'); }, 2500);
};
$('toSetup').onclick = () => { msg(); show('v-setup'); };
$('skipReg').onclick = () => { history.replaceState(null, '', location.pathname); wantsPhone() ? show('v-phone') : open(); };
$('go').onclick = async () => { msg(); let error;
  try { ({ error } = await sb.auth.signInWithPasskey()); } catch (e) { error = e; }
  if (!error) return boot();
  show('v-setup');
  msg('The passkey sign-in did not finish. Get a link by email instead, or reload to try the passkey again. If it offered an old Murry passkey, that one no longer works.'); };
$('sendLink').onclick = async () => { msg();
  const { error } = await sb.auth.signInWithOtp({ email: $('email').value.trim(),
    options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname + '?setup=1' + (wantsPhone() ? '&phone=1' : '') } });
  msg(error ? ('Could not send the link: ' + (error.message || 'not allowed')) : 'Check your email on this device and open the link in this browser.'); };
$('reg').onclick = async () => { msg(); let error;
  try { ({ error } = await sb.auth.registerPasskey()); } catch (e) { error = e; }
  if (error) msg((error.message || 'Could not create the passkey.') + ' You can choose Not now and carry on.');
  else { history.replaceState(null, '', location.pathname); boot(); } };
$('out').onclick = async () => { await signOutHere(); location.reload(); };

let email = '';
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return show('v-login');
  const { data: owner, error } = await sb.rpc('is_owner');
  if (error) { show('v-login'); msg('Could not reach Murry cloud. Check the internet connection and reload.'); return; } // offline is not "not allowed"
  if (owner !== true) { await signOutHere(); show('v-login'); msg('This account is not allowed.'); return; }
  email = session.user.email;
  const { data: keys } = await sb.auth.passkey.list();
  // No passkey yet: create one first (also on the phone-connect path), then hand off to Murry.
  if (!keys?.length) return show('v-register');
  if (wantsPhone()) return show('v-phone');
  if (new URLSearchParams(location.search).has('setup')) return show('v-register');
  open();
}
let timer;
function open() {
  $('gate').hidden = true; $('app').hidden = false; $('out').title = 'Signed in as ' + email;
  $('talk').hidden = !(window.SpeechRecognition || window.webkitSpeechRecognition);
  route(); load(); clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) load(); }, 60000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('app').hidden) load(); });

// ---------- data ----------
let D = null, view = { name: 'clients' }, loading = false, more = {}, kind = 'all', tier = '', only = '', callHits = { q: '', ids: new Set() };
const cache = new Map(); // call id -> transcript, fetched only when opened

async function all(make) {
  const out = [];
  for (let from = 0; ; from += 1000) { const { data, error } = await make().range(from, from + 999); if (error) throw error; out.push(...data); if (data.length < 1000) return out; }
}
async function load() {
  if (loading) return; loading = true;
  try {
    const week = new Date(Date.now() - 7 * 864e5).toISOString();
    const [contacts, calls, feed, followUps, tasks, inquiries, review, health, errors, items, touches] = await Promise.all([
      all(() => sb.from('contacts').select('*').order('id')),
      all(() => sb.from('calls').select('id,external_key,contact_name,started_at,duration_sec,summary').order('started_at', { ascending: false }).order('id')),
      all(() => sb.from('feed_events').select('*').order('occurred_at', { ascending: false }).order('id')),
      all(() => sb.from('follow_ups').select('*').eq('status', 'open').order('id')),
      all(() => sb.from('tasks').select('*').eq('status', 'open').order('id')),
      all(() => sb.from('inquiries').select('*').eq('status', 'open').order('created_at', { ascending: false }).order('id')),
      sb.from('review_items').select('id', { count: 'exact', head: true }).eq('active', true).is('decided_at', null).then(r => { if (r.error) throw r.error; return r.count; }),
      sb.from('device_health').select('*').eq('external_key', 'phone').maybeSingle().then(r => { if (r.error) throw r.error; return r.data; }),
      all(() => sb.from('app_errors').select('*').eq('resolved', false).gte('last_at', week).order('last_at', { ascending: false }).order('id')),
      all(() => sb.from('items').select('*').eq('status', 'open').order('id')),
      all(() => sb.from('crm_touches').select('*').order('occurred_at', { ascending: false }).order('id')),
    ]);
    const finished = !more.done ? [] : (await Promise.all(['follow_ups', 'tasks'].map(async table => { // the latest 100 of each, only once asked for
      const { data, error } = await sb.from(table).select('*').eq('status', 'done').order('done_at', { ascending: false, nullsFirst: false }).order('id').limit(100);
      if (error) throw error; return data.map(r => ({ table, r })); }))).flat();
    const hidden = hiddenNames(contacts), ok = (r, k) => !isHidden(hidden, r[k]);
    D = { contacts: contacts.filter(r => ok(r, 'name')), calls: calls.filter(r => ok(r, 'contact_name')), feed: feed.filter(r => ok(r, 'title')), followUps: followUps.filter(r => ok(r, 'contact_name')),
      tasks: tasks.filter(r => ok(r, 'contact_name')), inquiries: inquiries.filter(r => ok(r, 'name')), items, touches: touches.filter(r => ok(r, 'lead_name')), finished: finished.filter(x => ok(x.r, 'contact_name')).sort((a, b) => new Date(b.r.done_at || 0) - new Date(a.r.done_at || 0)), review, health, errors, at: Date.now() };
    D.files = buildFiles(D); D.find = finder(D.files, f => f.c); D.pipe = pipeline(D); D.todo = [...D.followUps.map(r => ({ table: 'follow_ups', r })), ...D.tasks.map(r => ({ table: 'tasks', r })), ...D.items.map(r => ({ table: 'items', r }))].sort(byDue);
    $('bad').hidden = true;
    render(true);
  } catch (e) {
    $('bad').textContent = `Couldn't refresh from Murry cloud${D ? ', so this is from ' + when(D.at) : ''}: ${e.message || e}. Trying again in a minute.`; $('bad').hidden = false;
    if (!D) $('main').innerHTML = '';
  } finally { loading = false; }
}

// ---------- drawing ----------
// Background refreshes wait while something is being typed, read or picked, so nothing jumps.
const busy = () => { const a = document.activeElement; return !!a?.closest?.('#main') && a.matches('input:not([type=checkbox]),textarea,select') || !!document.querySelector('#main details[open]'); };
function render(background) {
  if (!D) return;
  const openAlerts = D.feed.filter(r => waiting(r)).length + D.inquiries.length;
  $('nAlerts').textContent = openAlerts || ''; $('nTodo').textContent = D.todo.length || ''; $('nReview').textContent = D.review || '';
  $('fresh').textContent = 'Updated ' + new Date(D.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  healthPill();
  if (background && (busy() || $('askForm'))) return; // the chat has nothing to refresh, and may hold a half-typed question
  document.querySelectorAll('[data-view]').forEach(b => b.closest('nav') && (b.dataset.view === (view.name === 'client' ? 'clients' : view.name) ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  const q = $('q').value.trim();
  $('main').innerHTML = q ? searchView(q) : ({ clients: board, pipeline: pipe, client: file, alerts, todo, calls, touches, health, ask })[view.name]();
  if (!q && view.name === 'ask') { openChat(); $('askQ').focus({ preventScroll: true }); }
}
const file1 = f => `#client/${encodeURIComponent(f.c.external_key || f.c.id)}`;
// A name anywhere opens that client's file, except inside that same file.
const who1 = name => { const f = D.find(name); return f && !(view.name === 'client' && file1(f) === location.hash) ? `<a class="who" href="${esc(file1(f))}">${esc(name)}</a>` : esc(name); };
const boat = f => (f.c.boats || []).join(', ') || f.c.boat_interest || '';
const last = f => f.last ? `${f.last.type === 'call' ? 'Call' : KIND[f.last.type] || 'Alert'} ${day(f.last.at)}` : 'No contact in Murry yet';
const KIND = { call: 'Call', text: 'Text', whatsapp: 'WhatsApp', email: 'Email', bys: 'BYS email', contract: 'Contract', voicemail: 'Voicemail', web: 'Website', other: 'Alert' };

const TODO = { follow_ups: 'Follow-up', tasks: 'Task', items: 'Item' };
function todoRow({ table, r }, who) {
  const b = dueBucket(r.due_at), call = r.call_key && D.calls.find(c => c.external_key === r.call_key);
  return `<div class="td"><input type="checkbox" aria-label="Done: ${esc(r.title)}" data-act="done" data-t="${table}" data-id="${r.id}"><span>${esc(r.title)}${who ? `<br><small>${TODO[table]}${r.contact_name ? ', ' + who1(r.contact_name) : ''}</small>` : ''}</span>
    <span class="when ${b}">${b === 'over' ? 'Overdue ' : ''}${b === 'today' ? 'Today' : r.due_at ? day(r.due_at) : esc(r.due_text)}</span>
    <details><summary>Details</summary>${r.notes ? `<div class="pre mut">${esc(r.notes)}</div>` : ''}<small>${TODO[table]}${r.source === 'call' ? ' from a call' : ''}, added ${when(r.created_at)}</small>
      ${call ? `<div class="from"><strong>Call ${when(call.started_at)}</strong>${callBody(call)}</div>` : ''}<div class="acts"><button class="sm sec" data-edit="${table}:${r.id}">Edit</button><button class="sm sec" data-act="remove" data-t="${table}" data-id="${r.id}">Delete</button></div></details></div>`;
}
// Replaces the details of one to-do. The due day is the browser's local day, like the phone's.
function editForm(t, r) {
  const d = r.due_at && new Date(r.due_at), at = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
  return `<form class="edit" data-t="${t}" data-id="${esc(r.id)}" data-due="${at}"><label>To-do<input name="title" value="${esc(r.title)}" required maxlength="500"></label>
    <div class="two">${t === 'items' ? '' : `<label>Who<input name="who" value="${esc(r.contact_name)}" maxlength="200"></label>`}<label>Due<input name="due" type="date" value="${at}"></label></div>
    <label>Notes<textarea name="notes" rows="3" maxlength="8000">${esc(r.notes)}</textarea></label><div class="acts"><button class="sm">Save</button><button class="sm sec" type="button" data-cancel="1">Cancel</button></div></form>`;
}
const statusPick = (f, id) => {
  const tags = TAGS.some(([k]) => k === f.tag) ? TAGS : [[f.tag, tagLabel(f.tag)], ...TAGS];
  return `<select ${id ? `id="${id}"` : `aria-label="Status of ${esc(f.c.name)}"`} data-contact="${esc(f.c.id)}">${tags.map(([k, l]) => `<option value="${esc(k)}"${k === f.tag ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
};
function clientCard(f) {
  const stale = f.group === 'active' && f.quiet !== null && f.quiet > 14;
  return `<article class="client"><button class="open" data-go="${esc(file1(f))}"><strong>${esc(f.c.name)}</strong>
    <small>${esc(boat(f) || 'No boat noted')}</small><small class="${stale ? 'quiet' : ''}">${esc(last(f))}${stale ? `, quiet ${f.quiet} days` : ''}</small></button><label class="status">Status ${statusPick(f)}</label>
    ${f.todo.length ? `<div class="todo">${f.todo.slice(0, 4).map(t => todoRow(t)).join('')}${f.todo.length > 4 ? `<small>and ${f.todo.length - 4} more in the file</small>` : ''}</div>` : ''}</article>`;
}
const reviewRow = c => `<div class="ev"><div class="k">${c.suggested_tag ? `<strong>${esc(tagLabel(c.suggested_tag))}</strong>suggested` : ''}</div><div><strong>${esc(c.name)}</strong> <small>${esc([c.phone && phone(c.phone), c.email, c.suggested_boat].filter(Boolean).join(' · '))}</small>
  <div class="acts"><button class="sm" data-act="approve" data-t="contacts" data-id="${esc(c.id)}">Approve</button><button class="sm sec" data-act="exclude" data-t="contacts" data-id="${esc(c.id)}">Exclude</button></div></div></div>`;
function board() {
  const pending = D.contacts.filter(c => c.review_status === 'pending'), past = D.files.filter(isPast).sort(boardOrder);
  return `${pending.length ? `<section class="panel waiting"><h2>Contacts to review</h2>${pending.map(reviewRow).join('')}</section>` : ''}<div class="cols">${GROUPS.map(([g, name]) => {
    const fs = D.files.filter(f => f.group === g).sort(boardOrder), n = more[g] ? fs.length : 12;
    const stale = g === 'active' ? fs.filter(f => f.quiet > 14).length : 0;
    return `<section class="col"><div class="colh"><h2>${name}</h2><span class="mut">${fs.length}</span><span>${stale ? stale + ' going quiet' : ''}</span></div>
      ${fs.slice(0, n).map(clientCard).join('') || '<p class="empty">Nobody here.</p>'}${fs.length > n ? `<button class="sec" data-more="${g}">Show all ${fs.length}</button>` : ''}</section>`; }).join('')}</div>
  ${past.length ? `<section class="past"><button class="sec" data-more="past">${more.past ? 'Hide' : 'Show'} past clients and owners (${past.length})</button>${more.past ? `<div class="cols">${past.map(clientCard).join('')}</div>` : ''}</section>` : ''}`;
}
function callBody(r) {
  return `<div class="pre">${esc(r.summary)}</div><details data-call="${r.id}"><summary>Read the conversation</summary><div>${cache.get(r.id) || 'Loading…'}</div></details>`;
}
const mins = r => r.duration_sec ? `, ${Math.max(1, Math.round(r.duration_sec / 60))} min` : '';
function event(x, name) {
  if (x.type === 'call') return `<div class="ev"><div class="k"><strong>Call</strong>${day(x.at)}</div><div><strong>${who1(name || x.r.contact_name)}${mins(x.r)}</strong>${callBody(x.r)}</div></div>`;
  const r = x.r;
  return `<div class="ev"><div class="k"><strong class="t-${esc(x.type)}">${esc(KIND[x.type] || x.type)}</strong>${day(x.at)}</div><div><strong>${who1(r.title)}</strong><div class="pre">${esc(r.body)}</div>
    ${r.status === 'open' ? `<div class="acts"><button class="sm" data-act="done" data-t="feed_events" data-id="${r.id}">Done</button><button class="sm sec" data-act="snooze" data-t="feed_events" data-id="${r.id}">Snooze a day</button></div>` : ''}</div></div>`;
}
function file() {
  const f = D.files.find(x => String(x.c.external_key || x.c.id) === view.id);
  if (!f) return '<p class="empty">That client is not in Murry any more.</p><button class="sec" data-go="#clients">Back to clients</button>';
  const kinds = [...new Set(f.log.map(x => x.type))], log = f.log.filter(x => kind === 'all' || x.type === kind);
  const phones = f.c.phones?.length ? f.c.phones : [f.c.phone].filter(Boolean), mails = f.c.emails?.length ? f.c.emails : [f.c.email].filter(Boolean);
  return `${history.state?.from ? '<button class="sec" data-back="1">Back</button>' : '<button class="sec" data-go="#clients">Back to clients</button>'}<div class="fh"><h1>${esc(f.c.name)}</h1><p>${esc(boat(f) || 'No boat noted')}</p></div>
  <div class="file"><section class="panel"><h2>Conversations</h2>${kinds.length > 1 ? `<div class="acts">${['all', ...kinds].map(k => `<button class="sm ${k === kind ? '' : 'sec'}" aria-pressed="${k === kind}" data-kind="${esc(k)}">${k === 'all' ? 'All' : esc(KIND[k] || k)}</button>`).join('')}</div>` : ''}
    ${log.map(x => event(x)).join('') || '<p class="empty">Nothing recorded yet.</p>'}</section>
  <aside><section class="panel"><h2>To do</h2>${f.todo.map(t => todoRow(t)).join('') || '<p class="empty">Nothing open.</p>'}${addForm(f.c.name)}</section>
    <section class="panel"><h2>Details</h2><dl><dt>Phone</dt><dd>${phones.map(p => `<a href="tel:${esc(p)}">${esc(phone(p))}</a>`).join('<br>') || 'None'}</dd><dt>Email</dt><dd>${mails.map(m => `<a href="mailto:${esc(m)}">${esc(m)}</a>`).join('<br>') || 'None'}</dd>
      <dt><label for="boatIn">Boat</label></dt><dd><form id="boat" data-id="${esc(f.c.id)}"><input id="boatIn" name="boat" value="${esc(boat(f))}" placeholder="The boat they own or want" maxlength="200"><button class="sm sec">Save</button></form></dd><dt><label for="tag">Status</label></dt><dd>${statusPick(f, 'tag')}</dd>
      ${f.c.notes ? `<dt>Notes</dt><dd class="pre">${esc(f.c.notes)}</dd>` : ''}</dl>
      <details class="cut"><summary>Exclude from Murry</summary><p class="mut">Murry stops capturing them, and your phone deletes the alerts, messages and call notes it has from them.</p><button class="sm sec" data-cut="${esc(f.c.id)}">Exclude ${esc(f.c.name)}</button></details></section></aside></div>`;
}
const phone = p => { const d = String(p).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : p; };
const addForm = who => `<form class="add" id="add"><input name="title" aria-label="New to-do" placeholder="Add a to-do" required maxlength="500"><div class="two">${who === undefined ? '<input name="who" aria-label="Who it is for" placeholder="Who (optional)" maxlength="200">' : `<input type="hidden" name="who" value="${esc(who)}">`}<input name="due" type="date" aria-label="Due date"></div>
  <select name="table" aria-label="Kind of to-do"><option value="tasks">Task</option><option value="follow_ups"${who === undefined ? '' : ' selected'}>Follow-up</option></select>
  ${who === undefined ? '<textarea name="notes" aria-label="Notes" rows="2" placeholder="Notes"></textarea>' : ''}<button class="sm" type="submit">Add</button></form>`;

// The phone's Pipeline: what came in today and this week, by group, with the next to-dos beside it.
function pipe() {
  const P = D.pipe, list = tier ? P.week.filter(x => x.tier === tier) : P.rows, n = more.pipe || 25, total = P.week.length;
  const hour = new Date().getHours(), label = TIERS.find(([k]) => k === tier)?.[2];
  return `<div class="ph"><h1>${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, Jason</h1><p class="mut">${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</p></div>
  <section class="panel hero"><div class="big"><div><strong>${P.today}</strong> ${P.today === 1 ? 'new touchpoint' : 'new touchpoints'} today</div><div><strong>${total}</strong> in the last 7 days</div></div>
    <div class="seg" aria-hidden="true">${TIERS.filter(([k]) => P.count[k]).map(([k]) => `<i class="b-${k}" style="flex:${P.count[k]}"></i>`).join('')}</div>
    <div class="stats">${TIERS.map(([k, , l]) => `<button class="stat" data-tier="${k}" aria-pressed="${k === tier}"><i class="b-${k}"></i><strong>${P.count[k]}</strong>${l}</button>`).join('')}<button class="stat" data-go="#todo"><i class="b-todo"></i><strong>${D.todo.length}</strong>To do</button></div></section>
  <div class="two-pane pp"><section class="panel"><div class="colh"><h2>${tier ? `${label}, last 7 days` : 'Latest'}</h2><span class="mut">${list.length}</span>${tier ? '<button class="sm sec" data-tier="">Show everything</button>' : ''}</div>
    ${list.slice(0, n).map(pipeRow).join('') || `<p class="empty">${tier ? 'None in the last 7 days.' : 'All quiet. New buyer and seller inquiries land here.'}</p>`}${list.length > n ? '<button class="sec" data-more="pipe">Show 25 more</button>' : ''}</section>
  <section class="panel"><div class="colh"><h2>To do</h2><span class="mut">${D.todo.length} open</span></div>${D.todo.slice(0, 8).map(t => todoRow(t, true)).join('') || '<p class="empty">Nothing to do.</p>'}${D.todo.length > 8 ? '<button class="sec" data-go="#todo">See all</button>' : ''}</section></div>`;
}
function pipeRow({ r, tier: t }) {
  const at = `data-t="feed_events" data-id="${r.id}"`;
  return `<div class="pr b-${t}"><span class="av" aria-hidden="true">${esc(initials(r.title))}</span><div><div class="r"><strong>${who1(r.title)}</strong><small title="${esc(when(r.occurred_at))}">${ago(r.occurred_at)}</small></div>
    <small><b class="tier">${TIERS.find(([k]) => k === t)[1]}</b> ${esc(KIND[r.kind] || r.kind)}</small><div class="pre">${esc(alertText(r))}</div>
    <div class="acts">${waiting(r) ? `<button class="sm" data-act="done" ${at}>Done</button><button class="sm sec" data-act="snooze" ${at}>Snooze a day</button><button class="sm sec" data-task="${r.id}">Make to-do</button>`
      : `<small>${r.status === 'snoozed' ? 'Snoozed until ' + when(r.snoozed_until) : 'Handled'}</small><button class="sm sec" data-act="reopen" ${at}>Reopen</button>`}</div></div></div>`;
}
function alerts() {
  const rows = D.pipe.all, open = rows.filter(x => waiting(x.r)), handled = rows.filter(x => !waiting(x.r)), fits = x => !only || x.tier === only || x.r.kind === only;
  const chips = [['', 'All'], ...TIERS.map(([k, , l]) => [k, l]), ...[...new Set(rows.map(x => x.r.kind))].filter(k => k !== 'other').sort().map(k => [k, KIND[k] || k])];
  const o = open.filter(fits), h = handled.filter(fits), n = more.handled || 0;
  return `<div class="stack">${D.inquiries.length ? `<section class="panel"><h2>Website inquiries</h2>${D.inquiries.map(r => `<div class="ev"><div class="k"><strong>Website</strong>${day(r.created_at)}</div><div><strong>${who1(r.name)}</strong> <small>${esc([r.phone, r.email, r.boat].filter(Boolean).join(' · '))}</small><div class="pre">${esc(r.message)}</div>
    <div class="acts"><button class="sm" data-act="handled" data-t="inquiries" data-id="${r.id}">Handled</button></div></div></div>`).join('')}</section>` : ''}
    <section class="panel"><h2>Open alerts</h2><div class="acts">${chips.map(([k, l]) => `<button class="sm ${k === only ? '' : 'sec'}" aria-pressed="${k === only}" data-only="${esc(k)}">${esc(l)} ${(k ? open.filter(x => x.tier === k || x.r.kind === k) : open).length}</button>`).join('')}</div>
      ${o.map(pipeRow).join('') || '<p class="empty">Nothing waiting.</p>'}</section>
    ${h.length ? `<section class="panel"><h2>Handled and snoozed</h2>${h.slice(0, n).map(pipeRow).join('')}${h.length > n ? `<button class="sec" data-more="handled">${n ? 'Show 25 more' : `Show ${h.length}`}</button>` : ''}</section>` : ''}</div>`;
}
const doneRow = ({ table, r }) => `<div class="ev"><div class="k">${r.done_at ? day(r.done_at) : ''}</div><div>${esc(r.title)}<br><small>${TODO[table]}${r.contact_name ? ', ' + who1(r.contact_name) : ''}</small>
  <div class="acts"><button class="sm sec" data-act="reopen" data-t="${table}" data-id="${r.id}">Reopen</button></div></div></div>`;
function todo() {
  const B = [['over', 'Overdue'], ['today', 'Today'], ['later', 'Coming up'], ['none', 'No date']];
  return `<div class="two-pane"><div class="stack">${B.map(([b, name]) => { const l = D.todo.filter(t => dueBucket(t.r.due_at) === b); return l.length ? `<section class="panel"><h2>${name}</h2>${l.map(t => todoRow(t, true)).join('')}</section>` : ''; }).join('') || '<p class="empty">Nothing to do.</p>'}
    <section class="panel"><h2>Finished</h2>${!more.done ? '<button class="sec" data-more="done">Show finished to-dos</button>' : D.finished.map(doneRow).join('') || '<p class="empty">Nothing finished yet.</p>'}</section></div>
    <section class="panel"><h2>New to-do</h2>${addForm()}</section></div>`;
}
function calls() {
  const n = more.calls || 50;
  return `<section class="panel"><h2>Calls</h2>${D.calls.slice(0, n).map(r => event({ type: 'call', at: r.started_at, r })).join('') || '<p class="empty">No calls yet.</p>'}${D.calls.length > n ? `<button class="sec" data-more="calls">Show 50 more</button>` : ''}</section>`;
}
// The phone's Sync > Touches list. Read only: the phone does the logging in DealerRock.
const TOUCH = { logged: ['ok', 'Logged in DealerRock'], failed: ['bad', "Couldn't log"], skipped: ['', 'Skipped'], queued: ['warn', 'Waiting to log'] };
function touches() {
  const n = more.touches || 50, off = D.health?.checks?.auto_touch === false, bad = D.touches.filter(r => r.status === 'failed').length;
  return `<section class="panel"><div class="colh"><h2>DealerRock touches</h2><span class="mut">${D.touches.length}</span><span>${bad ? `${bad} not logged` : ''}</span></div>
    <p class="mut">Your calls and texts with your own DealerRock leads. The phone logs one of each per lead per day and checks every 10 minutes.</p>
    ${off ? '<p class="quiet">Auto-logging is turned off. Turn it on in the Murry app under Leads, Sync, Touches.</p>' : ''}
    ${D.touches.slice(0, n).map(r => { const [c, t] = TOUCH[r.status] || ['', r.status]; return `<div class="ev"><div class="k"><strong>${r.kind === 'call' ? 'Call' : 'Text'}</strong>${day(r.occurred_at)}</div><div><strong>${who1(r.lead_name)}</strong> <span class="pill ${c}">${esc(t)}</span>
      <div class="pre">${esc(r.note)}</div><small>${when(r.occurred_at)}${r.contacted ? ', contacted' : r.attempted ? ', attempted' : ''}${r.error && r.status !== 'logged' ? `. ${r.status === 'queued' ? 'Will retry: ' : ''}${esc(r.error)}` : ''}</small></div></div>`; }).join('') || '<p class="empty">No touches yet. The next call or text with one of your DealerRock leads shows up here after the phone syncs.</p>'}${D.touches.length > n ? '<button class="sec" data-more="touches">Show 50 more</button>' : ''}</section>`;
}
function searchView(q) {
  const fs = D.files.filter(f => matches(q, f.c.name, boat(f), f.c.phones, f.c.phone, f.c.emails, f.c.email, f.c.notes)).sort(boardOrder);
  const evs = [...D.calls.filter(r => matches(q, r.contact_name, r.summary) || (callHits.q === q && callHits.ids.has(r.id))).map(r => ({ type: 'call', at: r.started_at, r })),
    ...D.feed.filter(r => r.kind !== 'call' && matches(q, r.title, r.body)).map(r => ({ type: r.kind, at: r.occurred_at, r }))].sort((a, b) => new Date(b.at) - new Date(a.at));
  const td = D.todo.filter(t => matches(q, t.r.title, t.r.notes, t.r.contact_name));
  const askIt = `<div class="acts" style="margin:0 0 16px"><button class="sm sec" data-ask="${esc(q)}">Ask Murry: ${esc(q)}</button></div>`;
  if (!fs.length && !evs.length && !td.length) return `${askIt}<p class="empty">${callHits.q === q ? 'Nothing matches. Try fewer words.' : 'Searching call transcripts…'}</p>`;
  return `${askIt}<div class="stack">${fs.length ? `<section><div class="cols">${fs.slice(0, 12).map(clientCard).join('')}</div>${fs.length > 12 ? `<p class="empty">${fs.length - 12} more clients match. Add a word to narrow it.</p>` : ''}</section>` : ''}
    ${td.length ? `<section class="panel"><h2>To do</h2>${td.map(t => todoRow(t, true)).join('')}</section>` : ''}
    ${evs.length ? `<section class="panel"><h2>Conversations, newest first</h2>${evs.slice(0, 50).map(x => event(x)).join('')}${evs.length > 50 ? `<p class="empty">Showing the newest 50 of ${evs.length}.</p>` : ''}</section>` : ''}</div>`;
}

// Murry's hourly health check (public.device_health) and its automatic error log (public.app_errors).
function healthPill() { const [c, t] = healthState(D.health); $('health').className = 'pill ' + c; $('health').textContent = t; }
function health() {
  const d = D.health, [c, t] = healthState(d), k = d?.checks || {}, yes = (v, n) => `<li>${v ? 'OK' : '<span class="quiet">Off</span>'}: ${n}</li>`;
  const broken = D.errors.filter(r => !r.fixed_by_murry), fixed = D.errors.filter(r => r.fixed_by_murry);
  return `<div class="stack"><section class="panel"><h2>Murry on the phone</h2><p><span class="pill ${c}">${t}</span></p>${d ? `<p class="mut">${esc(d.app_version)}, checked ${when(d.updated_at)}</p>
    ${d.problems?.length ? `<ul>${d.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}<ul>${yes(k.service_running, 'Background service')}${yes(k.wake_running, 'Hey Murray')}${yes(k.cloud_signed_in, 'Cloud sync')}${yes(k.exact_alarms, `Alarms (${Number(k.alarms_pending) || 0} set)`)}${yes(k.notification_listener, 'Message reader')}${yes(!(k.missing_permissions || []).length, 'Permissions')}</ul>
    ${k.crm_note ? `<p class="mut">DealerRock and BoatWizard: ${esc(k.crm_note)}</p>` : ''}` : ''}</section>
    <section class="panel"><h2>Errors in the last 7 days</h2>${broken.map(r => `<div class="ev"><div class="k"><strong>${esc(r.area)}</strong>${day(r.last_at)}</div><div>${esc(r.message)} <small>${r.count} time${r.count === 1 ? '' : 's'}, ${esc(r.app_version)}</small>${r.detail ? `<details><summary>Technical detail</summary><div class="pre mut">${esc(r.detail)}</div></details>` : ''}
      <div class="acts"><button class="sm sec" data-act="resolved" data-t="app_errors" data-id="${r.id}">Resolved</button></div></div></div>`).join('') || '<p class="empty">None open.</p>'}
      ${fixed.length ? `<details><summary>${fixed.length} fixed by Murry itself</summary>${fixed.map(r => `<p class="mut">${esc(r.message)}, ${r.count} time${r.count === 1 ? '' : 's'}, ${when(r.last_at)}</p>`).join('')}</details>` : ''}</section></div>`;
}

// A call as a chat thread: Jason on the right, the other person on the left.
const mmss = ms => { const t = Math.floor((ms || 0) / 1000); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
document.addEventListener('toggle', async e => {
  const el = e.target; if (!el.matches?.('details[data-call]') || !el.open || cache.has(el.dataset.call)) return;
  const { data: c, error } = await sb.from('calls').select('transcript,turns').eq('id', el.dataset.call).maybeSingle();
  const html = error ? `Couldn't load it: ${esc(error.message)}. Close this and open it again.` : c?.turns?.length ? '<div class="thread">' + c.turns.map(t => t.me ? `<div class="bub me">${esc(t.text)}<small>${mmss(t.start_ms)}</small></div>`
    : `<div class="bub them"><b>${esc(t.name)}</b>${esc(t.text)}<small>${mmss(t.start_ms)}</small></div>`).join('') + '</div>' : c?.transcript ? `<div class="pre mut">${esc(c.transcript)}</div>` : 'No transcript for this call.';
  if (!error) cache.set(el.dataset.call, html);
  el.lastElementChild.innerHTML = html;
}, true);

// ---------- moving around ----------
function route() {
  const [name, id] = location.hash.slice(1).split('/');
  view = ['clients', 'pipeline', 'client', 'alerts', 'todo', 'calls', 'touches', 'health', 'ask'].includes(name) ? { name, id: decodeURIComponent(id || '') } : { name: 'clients' };
  const s = history.state || {}; // the search and scroll position this screen was left with
  kind = 'all'; $('q').value = s.q || ''; s.q ? search() : render(); window.scrollTo(0, s.y || 0);
}
// Switch at once: waiting for hashchange could wipe a search typed right after the click.
const keep = x => history.replaceState({ ...history.state, ...x }, '');
const go = h => { if (location.hash !== h) { keep({ y: window.scrollY }); history.pushState({ from: true }, '', h); } else keep({ q: '', y: 0 }); route(); };
window.addEventListener('hashchange', () => { if (!$('app').hidden) route(); });

let typing;
function search() {
  render(); clearTimeout(typing);
  const q = $('q').value.trim(); keep({ q }); if (q.length < 3) { callHits = { q, ids: new Set() }; render(); return; }
  typing = setTimeout(async () => { // transcripts stay in the cloud, so they are searched there
    let r = sb.from('calls').select('id').limit(200);
    for (const w of norm(q).split(' ')) r = r.ilike('transcript', `%${w.replace(/[\\%_]/g, '\\$&')}%`);
    const { data, error } = await r; if ($('q').value.trim() !== q) return;
    callHits = { q, ids: new Set((data || []).map(x => x.id)) };
    if (error) toast("Couldn't search call transcripts: " + error.message);
    if (!document.querySelector('#main details[open]')) render();
  }, 350);
}
$('q').addEventListener('input', search);
$('find').onsubmit = e => { e.preventDefault(); search(); };
document.addEventListener('keydown', e => { if (e.key === '/' && !$('app').hidden && !e.target.matches('input,textarea,select')) { e.preventDefault(); $('q').focus(); } });

let rec;
// Fills a box from the microphone. Only a search runs by itself; a question waits for Send, so a pause can't cut it off.
function listen(btn, box, done) {
  if (rec) { rec.stop(); return; }
  rec = new (window.SpeechRecognition || window.webkitSpeechRecognition)(); rec.lang = 'en-US'; rec.interimResults = true;
  const had = done ? '' : box.value.trim() && box.value.trim() + ' ';
  rec.continuous = !done;
  const stop = () => { rec = null; btn.textContent = 'Talk'; btn.classList.remove('on'); };
  rec.onresult = e => { const t = [...e.results].map(r => r[0].transcript).join(''); box.value = done ? t.replace(/[.?!]$/, '') : had + t; if (!done) draft = box.value; if (done && e.results[e.results.length - 1].isFinal) done(); };
  rec.onerror = e => { if (e.error !== 'aborted') toast({ 'not-allowed': 'The browser is blocking the microphone for this site. Allow it from the icon beside the address.', 'no-speech': "I didn't hear anything.", 'audio-capture': 'No microphone found on this computer.', network: 'Voice needs the internet, or this network blocks it.' }[e.error] || 'Voice stopped: ' + e.error); };
  rec.onend = stop;
  try { rec.start(); btn.textContent = done ? 'Listening…' : 'Stop'; btn.classList.add('on'); } catch (e) { stop(); toast('Voice could not start.'); }
}
$('talk').onclick = () => listen($('talk'), $('q'), search);

// ---------- Ask Murry ----------
// Answers come from the murry-ask function, which reads Murry cloud as Jason. The chat is saved there too, so it follows him between computers.
let chat = { id: null, log: [], state: '', wait: false }, draft = '';
const TRIES = ['What should I do first today?', 'Who has gone quiet?', 'What did we say on my last call?'];
function ask() {
  return `<div class="chat"><div class="colh"><h2>Ask Murry</h2>${chat.log.length ? `<button class="sm sec" id="newChat"${chat.wait ? ' disabled' : ''}>New chat</button>` : ''}</div>
    <p class="mut">Murry answers from your clients, calls, alerts and to-dos. It can't see your full work emails, text threads or calendar here. For those, ask Murry on your phone.</p>
    ${chat.state === 'bad' ? '<p class="quiet">Couldn\'t load your last chat. You can still ask something new.</p>' : ''}
    <div class="thread" id="chatLog" role="log" aria-live="polite">${chat.log.map(m => m.did ? `<div class="did">${esc(m.did)}</div>` : `<div class="bub ${m.role === 'user' ? 'me' : 'them'}">${esc(m.content)}</div>`).join('')}${chat.wait ? '<div class="bub them mut">Looking through Murry…</div>' : ''}</div>
    ${!chat.log.length && /ready|bad/.test(chat.state) ? `<div class="tries">${TRIES.map(t => `<button class="sm sec" data-ask="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}
    <form id="askForm"><textarea id="askQ" rows="2" maxlength="4000" aria-label="Your question" placeholder="Ask about a client, a boat or a call, or say what to add to your to-dos">${esc(draft)}</textarea>${$('talk').hidden ? '' : '<button class="sec" type="button" id="askTalk">Talk</button>'}<button${chat.wait ? ' disabled' : ''}>Send</button></form></div>`;
}
const drawChat = () => { if (view.name === 'ask' && !$('q').value.trim()) { render(); $('askForm').scrollIntoView({ block: 'nearest' }); } };
async function openChat() { // the latest chat, once per page load
  if (chat.state) return; chat.state = 'loading';
  const c = await sb.from('conversations').select('id').order('updated_at', { ascending: false }).limit(1).maybeSingle();
  const m = c.data ? await sb.from('messages').select('role,content').eq('conversation_id', c.data.id).order('created_at', { ascending: false }).limit(50) : { data: [] };
  if (chat.state !== 'loading' || chat.log.length) return; // he already asked something
  chat.state = c.error || m.error ? 'bad' : 'ready';
  if (chat.state === 'ready' && c.data) { chat.id = c.data.id; chat.log = m.data.reverse(); }
  drawChat();
}
async function sendAsk(q) {
  q = q.trim(); if (!q || chat.wait) return;
  rec?.abort(); draft = ''; const mine = chat;
  if (chat.state === 'loading') chat.state = 'ready';
  chat.log.push({ role: 'user', content: q }); chat.wait = true; drawChat();
  const { data, error } = await sb.functions.invoke('murry-ask', { body: { message: q, conversation_id: mine.id || undefined } });
  mine.wait = false;
  if (error || !data?.reply) {
    const why = await error?.context?.json?.().then(x => x.error, () => '') || error?.message || 'no answer came back';
    mine.log.pop(); draft = draft || q; toast("Murry couldn't answer: " + why + '. Your question is still in the box.');
  } else {
    mine.id = data.conversation_id; mine.log.push(...(data.actions || []).map(did => ({ did })), { role: 'assistant', content: data.reply });
    if (!data.saved) toast('Answered, but this chat could not be saved for your other computers.');
    if (data.actions?.length) load();
  }
  drawChat();
}
document.addEventListener('input', e => { if (e.target.id === 'askQ') draft = e.target.value; });
document.addEventListener('keydown', e => { if (e.target.id === 'askQ' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendAsk(e.target.value); } });
document.addEventListener('submit', e => { if (e.target.id === 'askForm') { e.preventDefault(); sendAsk($('askQ').value); } });
document.addEventListener('click', e => {
  if (e.target.id === 'askTalk') listen(e.target, $('askQ'));
  if (e.target.id === 'newChat') { chat = { id: null, log: [], state: 'ready', wait: false }; draft = ''; drawChat(); }
});

// ---------- changes ----------
let toastTimer;
function toast(text, undo) {
  $('toast').innerHTML = `<span>${esc(text)}</span>${undo ? '<button>Undo</button>' : ''}`; $('toast').hidden = false;
  if (undo) $('toast').querySelector('button').onclick = () => { $('toast').hidden = true; undo(); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, undo ? 8000 : 6000);
}
async function save(table, id, patch) {
  const { data, error } = await sb.from(table).update(patch).eq('id', id).select('id');
  if (error || !data.length) { toast('Not saved: ' + (error?.message || 'that item is gone')); return false; }
  return true;
}
const refresh = async () => { while (loading) await new Promise(r => setTimeout(r, 50)); document.activeElement?.blur?.(); await load(); if (busy()) render(); };
const now = () => new Date().toISOString(), stamp = t => t === 'follow_ups' || t === 'tasks' ? { updated_at: now() } : {};
const ACTS = {
  remove: t => t === 'items' ? [{ status: 'dismissed' }, 'Deleted', { status: 'open' }] : [{ status: 'deleted', ...stamp(t) }, 'Deleted', { status: 'open', ...stamp(t) }],
  approve: () => [{ review_status: 'approved', reviewed_at: now() }, 'Approved', { review_status: 'pending', reviewed_at: null }],
  exclude: () => [{ review_status: 'excluded', reviewed_at: now() }, 'Excluded. Murry will stop capturing them and clear what it has.', { review_status: 'pending', reviewed_at: null }],
  done: t => t === 'items' ? [{ status: 'done', completed_at: now() }, 'Done', { status: 'open', completed_at: null }] : [{ status: 'done', ...(stamp(t).updated_at && { done_at: now() }), ...stamp(t) }, 'Done', { status: 'open', ...(stamp(t).updated_at && { done_at: null }), ...stamp(t) }],
  snooze: () => [{ status: 'snoozed', snoozed_until: new Date(Date.now() + 864e5).toISOString() }, 'Snoozed until tomorrow', { status: 'open', snoozed_until: null }],
  reopen: (t, r) => t !== 'feed_events' ? [{ status: 'open', done_at: null, ...stamp(t) }, 'Reopened', { status: 'done', done_at: r.done_at, ...stamp(t) }] : [{ status: 'open', snoozed_until: null }, 'Reopened', { status: r.status, snoozed_until: r.snoozed_until }],
  handled: () => [{ status: 'handled', handled_at: now() }, 'Handled', { status: 'open', handled_at: null }],
  resolved: () => [{ resolved: true }, 'Marked resolved', { resolved: false }],
};
document.addEventListener('click', async e => {
  const a = e.target.closest('a.who');
  if (a) { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); return go(a.hash); }
  const b = e.target.closest('[data-act],[data-go],[data-back],[data-more],[data-kind],[data-tier],[data-only],[data-task],[data-cut],[data-ask],[data-edit],[data-cancel],[data-view]'); if (!b) return;
  const d = b.dataset;
  if (d.back) return history.back();
  if (d.go) return go(d.go);
  if (d.view) return go('#' + d.view);
  if (d.tier !== undefined) { tier = d.tier === tier ? '' : d.tier; more.pipe = 0; render(); $('main').querySelector(`[data-tier="${tier || d.tier || 'hot'}"]`)?.focus(); return; }
  if (d.only !== undefined) { only = d.only; more.handled = 0; render(); $('main').querySelector(`[data-only="${CSS.escape(only)}"]`)?.focus(); return; }
  if (d.task) return makeTodo(D.feed.find(r => String(r.id) === d.task), b);
  if (d.ask) { go('#ask'); return sendAsk(d.ask); }
  if (d.edit) { const [t, id] = d.edit.split(':'), x = D.todo.find(y => y.table === t && String(y.r.id) === id); if (x) { const box = b.closest('details'); box.innerHTML = '<summary>Details</summary>' + editForm(t, x.r); box.querySelector('[name=title]').focus(); } return; }
  if (d.cancel) return render();
  if (d.cut) return cut(D.contacts.find(c => String(c.id) === d.cut), b);
  if (d.kind) { kind = d.kind; return render(); }
  if (d.more === 'past') { more.past = !more.past; return render(); }
  if (d.more === 'done') { more.done = true; b.disabled = true; return refresh(); }
  if (d.more) { more[d.more] = d.more === 'handled' ? (more.handled || 0) + 25 : d.more === 'calls' || d.more === 'touches' ? (more[d.more] || 50) + 50 : d.more === 'pipe' ? (more.pipe || 25) + 25 : true; return render(); }
  const [patch, text, back] = ACTS[d.act](d.t, d.t === 'feed_events' ? D.feed.find(r => String(r.id) === d.id) : D.finished.find(x => x.table === d.t && String(x.r.id) === d.id)?.r);
  b.disabled = true;
  if (!await save(d.t, d.id, patch)) { b.disabled = false; if (b.type === 'checkbox') b.checked = false; return; }
  toast(text, async () => { if (await save(d.t, d.id, back)) refresh(); }); refresh();
});
// Same as Make task on the phone: the to-do now holds the work, so the alert closes.
async function makeTodo(r, b) {
  b.disabled = true;
  const text = alertText(r), key = 'portal:' + crypto.randomUUID();
  const { data, error } = await sb.from('tasks').insert({ external_key: key, title: `${KIND[r.kind] || 'Alert'} from ${r.title}: ${(text.split('\n').find(l => l.trim()) || '').trim().slice(0, 70)}`,
    contact_name: r.title || '', notes: text.slice(0, 4000), source: 'feed', source_ref: r.external_key || '', due_at: null, due_text: '' }).select('id').single();
  if (error) { b.disabled = false; toast('Not added: ' + error.message); return; }
  const back = { status: r.status, snoozed_until: r.snoozed_until ?? null };
  if (await save('feed_events', r.id, { status: 'done' })) toast('Moved to To do', async () => {
    if (await save('tasks', data.id, { status: 'deleted', ...stamp('tasks') }) && await save('feed_events', r.id, back)) refresh(); });
  else toast('Added to To do, but the alert is still open. Click Done on it.');
  refresh();
}
async function cut(c, b) {
  b.disabled = true; const tags = c.tags || [];
  if (!await save('contacts', c.id, { review_status: 'excluded', reviewed_at: now() })) { b.disabled = false; return; }
  toast(`${c.name} is excluded`, async () => { if (await save('contacts', c.id, { review_status: 'approved', tags })) refresh(); });
  go('#clients'); refresh();
}
document.addEventListener('submit', async e => {
  if (e.target.id !== 'boat') return; e.preventDefault();
  const c = D.contacts.find(x => String(x.id) === e.target.dataset.id), v = new FormData(e.target).get('boat').trim(), old = { boats: c.boats || [], boat_interest: c.boat_interest ?? null };
  if (!await save('contacts', c.id, { boats: v ? [v] : [], boat_interest: v || null })) return;
  toast(v ? 'Boat saved' : 'Boat cleared', async () => { if (await save('contacts', c.id, old)) refresh(); }); refresh();
});
document.addEventListener('submit', async e => {
  if (!e.target.matches('form.edit')) return; e.preventDefault();
  const { t, id, due } = e.target.dataset, r = D.todo.find(x => x.table === t && String(x.r.id) === id)?.r; if (!r) return toast('Not saved: that to-do is gone');
  const v = Object.fromEntries(new FormData(e.target)), patch = { title: v.title.trim(), notes: v.notes.trim() }; if (!patch.title) return;
  if (t !== 'items') patch.contact_name = v.who.trim();
  if (v.due !== due) { // an untouched date keeps its own time and wording, such as "after the survey"
    const d = v.due ? new Date(v.due + 'T08:00') : null; patch.due_at = d ? d.toISOString() : null;
    if (t !== 'items') patch.due_text = d ? d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '') : '';
  }
  const old = Object.fromEntries(Object.keys(patch).map(k => [k, r[k] ?? null])), btn = e.target.querySelector('button'); btn.disabled = true;
  if (!await save(t, id, { ...patch, ...stamp(t) })) { btn.disabled = false; return; }
  e.target.closest('details').open = false;
  toast(t === 'items' ? 'Saved' : 'Saved. It reaches your phone at its next sync.', async () => { if (await save(t, id, { ...old, ...stamp(t) })) refresh(); }); refresh();
});
document.addEventListener('change', async e => {
  const s = e.target.closest('[data-contact]'); if (!s) return;
  const c = D.contacts.find(x => x.id === s.dataset.contact), old = c.tags || [];
  if (!await save('contacts', c.id, { tags: [s.value] })) { s.value = old[0] || ''; return; }
  toast(`${c.name} is now ${tagLabel(s.value)}`, async () => { if (await save('contacts', c.id, { tags: old })) refresh(); }); refresh();
});
document.addEventListener('submit', async e => {
  if (e.target.id !== 'add') return; e.preventDefault();
  const v = Object.fromEntries(new FormData(e.target)), title = v.title.trim(); if (!title) return;
  const due = v.due ? new Date(v.due + 'T08:00') : null, btn = e.target.querySelector('button'); btn.disabled = true;
  const { error } = await sb.from(v.table === 'follow_ups' ? 'follow_ups' : 'tasks').insert({ external_key: 'portal:' + crypto.randomUUID(), title, contact_name: (v.who || '').trim(), notes: (v.notes || '').trim(), source: 'portal',
    due_at: due ? due.toISOString() : null, due_text: due ? due.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '') : '' });
  if (error) { btn.disabled = false; toast('Not added: ' + error.message); return; }
  toast('Added. It reaches your phone at its next sync.'); refresh();
});
boot().catch(e => { show('v-login'); msg('Murry could not start: ' + (e.message || e)); });
