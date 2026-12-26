// supabase-js 2.118.0 self-hosted (docs/vendor/supabase.js, UMD → window.supabase): no third-party CDN sees visitors' IPs.
const { createClient } = window.supabase;
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

// Read before createClient, which clears the hash: a password reset link signs the user in, an expired link brings an error.
const linkHash = new URLSearchParams(location.hash.slice(1));
let recovering = linkHash.get('type') === 'recovery'; // until the new password is saved

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// Unwrap a supabase-js result, surfacing the server-side message (e.g. from save_lineup).
async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

let me = null, days = [], players = [], picked = new Set();
let matches = [], teamName = new Map(), records = new Map(); // team id → name, team id → {wins, losses}
let prevDay, prevVal = new Map(); // last finished day, player id → its rating
let leagues = [], league = ''; // league = id shown in the standings, '' = everyone
// Invite link ?lega=CODE: joined right after login, or passed to signUp so the server joins it at account creation.
let invite = new URLSearchParams(location.search).get('lega')?.toUpperCase().replace(/[^A-Z0-9]/g, '') || null;

const isLocked = d => Date.parse(d.starts_at) <= Date.now();
const dayLabel = d => `${d.day}ª giornata — ${new Date(d.starts_at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}${d === inProgress() ? ' · in corso' : isLocked(d) ? ' · chiusa' : ''}`;
// A started day that is not over yet: the next lineup opens only when it ends (as in save_lineup).
const inProgress = () => days.find(d => isLocked(d) && Date.parse(d.ends_at) > Date.now());
const currentDay = () => (days.find(d => !isLocked(d)) ?? days.at(-1))?.day;
// The last day to show: the one being played, else the next to pick (as in save_lineup).
const lineupDay = () => inProgress()?.day ?? currentDay();
const record = id => { const r = records.get(id); return r ? `${r.wins}-${r.losses}` : '0-0'; };
// The match a team plays on a day: { m: match, opp: name, home: bool, oppRecord: 'W-L' } or undefined.
function matchup(team, day) {
  const m = matches.find(m => m.day === day && (teamName.get(m.home_id) === team || teamName.get(m.away_id) === team));
  if (!m) return;
  const home = teamName.get(m.home_id) === team, opp = home ? m.away_id : m.home_id;
  return { m, opp: teamName.get(opp), oppId: opp, home, oppRecord: record(opp) };
}
const loadMatches = () => q(sb.from('matches').select('id, day, starts_at, home_id, away_id, status, home_score, away_score').order('starts_at'));
// Score seen from one side, its own points first; W/L only once the match is over.
function score(m, home) {
  const [mine, theirs] = home ? [m.home_score, m.away_score] : [m.away_score, m.home_score];
  if (!mine && !theirs) return ''; // null or 0-0: LBA has no score yet
  return `${mine}-${theirs}${m.status === 2 ? `<b class="${mine > theirs ? 'w' : 'l'}">${mine > theirs ? 'W' : 'L'}</b>` : ''}`;
}
const playing = m => m.status !== 2 && Date.parse(m.starts_at) <= Date.now();
// Reload the matches (their status changes while the page stays open) with the match sheets of the day's started games: m.sheet = player id → minutes.
// LBA gives no game clock: ten players are always on court, so the minute is the sum of the minutes played / 10.
async function refreshDay(day) {
  const fresh = await loadMatches(), ms = fresh.filter(m => m.day === day && Date.parse(m.starts_at) <= Date.now());
  const { data } = ms.length ? await sb.from('ratings').select('match_id, player_id, min').in('match_id', ms.map(m => m.id)) : {}; // on failure: no sheets
  for (const m of ms) {
    m.sheet = new Map((data ?? []).filter(r => r.match_id === m.id).map(r => [r.player_id, r.min]));
    if (playing(m)) m.minute = Math.round([...m.sheet.values()].reduce((sum, min) => sum + min, 0) / 10);
  }
  matches = fresh;
}
// Where a team's match of the day stands: over, being played (both with the score, plus the minute), or when it starts.
function gameState(team, day) {
  const { m, home } = matchup(team, day) ?? {};
  if (!m) return 'non gioca';
  const s = score(m, home), res = s && ` · <span class="res">${s}</span>`;
  if (m.status === 2) return `terminata${res}`;
  if (playing(m)) return `<span class="live">in corso${m.minute ? ` · ${m.minute}'` : ''}</span>${res}`;
  return new Date(m.starts_at).toLocaleString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
// Points of a lineup player on a day, plus a note when he isn't playing. The sheet lists the whole bench from the tip-off:
// not in it = out of the game (NE), in it with 0 minutes = available but never on court.
function outcome(r, day, none = '–') {
  const { m } = matchup(r.team, day) ?? {};
  const id = r.id ?? players.find(p => p.name === r.name && p.team === r.team)?.id; // day_lineup rows come without it
  if (r.points == null) return m && (m.status === 2 || m.sheet?.size) && !m.sheet?.has(id) ? { val: 'NE', cls: 'out', note: 'non a referto' } : { val: none };
  const min = matches.find(x => x.day === day && x.sheet?.has(id))?.sheet.get(id), live = m && playing(m);
  if (min !== 0 || r.points || (live && !m.minute)) return { val: r.points }; // first minute: everyone is still at 0
  return { val: r.points, cls: 'bench', note: live ? 'in panchina' : 'non entrato' };
}
const noteTag = o => o.note ? `<span class="note ${o.cls}">${o.note}</span>` : '';
// shortcut: codes keyed by LBA team id (names change with sponsors); a new team falls back to its first 3 letters until added here
const CODES = { 1750: 'VIR', 1751: 'MIL', 1752: 'TOR', 1753: 'VEN', 1760: 'REG', 1761: 'BCR', 1762: 'MAX', 1763: 'TNT', 1764: 'TVB',
  1765: 'CTU', 1766: 'VAR', 1767: 'TRI', 1768: 'SCA', 1769: 'VER', 1771: 'UDI', 1772: 'NAP' };
const code = id => CODES[id] ?? String(teamName.get(id) ?? '').slice(0, 3).toUpperCase();
const lastPlayedDay = () => (days.findLast(isLocked) ?? days[0])?.day;

function fillDaySelect(sel, selected) {
  // only the next day can be played, once the previous one is over: later ones stay hidden
  sel.innerHTML = days.filter(d => d.day <= lineupDay()).map(d => `<option value="${d.day}" ${d.day === selected ? 'selected' : ''}>${esc(dayLabel(d))}</option>`).join('');
}

// ---------- tabs ----------
let tab = 'home';
function showTab(name) {
  tab = name;
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('active', x.dataset.tab === name));
  document.querySelectorAll('main section').forEach(s => s.hidden = s.id !== `tab-${name}`);
  if (name === 'day') loadStandings($('#day-table'), $('#standings-day').value);
  if (name === 'total') loadStandings($('#total-table'), null, $('#standings-season').value);
  if (name === 'stats') loadStats().catch(err => { statsLoaded = false; $('#stats-msg').textContent = err.message; });
  if (name === 'profile') { resetPasswordForm(); $('#rename-msg').textContent = ''; loadProfile().catch(err => $('#rename-msg').textContent = err.message); }
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  showTab(b.dataset.tab);
  if (b.dataset.tab === 'lineup' && isLocked(selectedDay())) loadLineup(); // fresh points; an open day would lose unsaved picks
});

// Ties share the position and the next one skips: 1, 1, 3. Rows come sorted by points.
const rank = (rows, r) => rows.findIndex(x => x.points === r.points) + 1;

// range: '' = whole season, 'a-b' = only days a..b (a MiniSeason)
async function loadStandings(tbody, day, range) {
  const [from, to] = range ? range.split('-').map(Number) : [];
  const rows = await q(sb.rpc('standings', { ...(day && { p_day: Number(day) }), ...(league && { p_league: Number(league) }), ...(from && { p_from: from, p_to: to }) }));
  const started = day && isLocked(days.find(d => d.day === Number(day))); // lineups are public once the day starts
  const who = u => started ? `<details name="five" data-user="${esc(u)}"><summary>${esc(u)}</summary><ul class="five"></ul></details>` : esc(u);
  tbody.innerHTML = rows.length
    ? rows.map(r => `<tr class="${r.username === me?.username ? 'me' : ''}" data-rank="${rank(rows, r)}"><td>${rank(rows, r)}</td><td>${who(r.username)}</td><td>${r.points}</td></tr>`).join('')
    : '<tr><td colspan="3" class="empty">Nessuna formazione per ora</td></tr>';
  countUp(tbody.querySelectorAll('td:last-child'));
}
$('#standings-day').onchange = e => loadStandings($('#day-table'), e.target.value);
$('#standings-season').onchange = e => loadStandings($('#total-table'), null, e.target.value);
// MiniSeason = 5 days in a row (1-5, 6-10, ...); only the started ones are listed.
function fillSeasonSelect() {
  if (!days.length) return;
  const y = new Date(days[0].starts_at).getFullYear(), opts = [`<option value="">Stagione ${y}/${String((y + 1) % 100).padStart(2, '0')}</option>`];
  for (let a = 1, n = 1; a <= lineupDay(); a += 5, n++) {
    const b = Math.min(a + 4, days.at(-1).day);
    opts.push(`<option value="${a}-${b}">MiniSeason ${n} (Giornate ${a}-${b})</option>`);
  }
  $('#standings-season').innerHTML = opts.join('');
}
// Opening a player's name loads their five for the selected day (once).
$('#day-table').addEventListener('toggle', async e => {
  const ul = e.target.querySelector?.('.five');
  if (!e.target.open || !ul || ul.childElementCount) return;
  try {
    const day = Number($('#standings-day').value);
    const [rows] = await Promise.all([q(sb.rpc('day_lineup', { p_day: day, p_username: e.target.dataset.user })), refreshDay(day)]);
    ul.innerHTML = rows.length ? rows.map(r => [r, outcome(r, day)]).map(([r, o]) => `<li><span>${esc(r.name)}<small>${esc(r.team ?? '')}${r.cost != null ? ` · ${dan(Math.round(r.cost * 10))}` : ''}</small><small>${gameState(r.team, day)}</small>${noteTag(o)}</span><b>${o.val}</b></li>`).join('')
      : '<li class="empty">Nessuna formazione</li>';
  } catch (err) { ul.innerHTML = `<li class="empty">${esc(err.message)}</li>`; }
}, true);
document.querySelectorAll('.standings-league').forEach(sel => sel.onchange = () => { league = sel.value; fillLeagueSelects(); showTab(tab); });

// ---------- leagues ----------
function fillLeagueSelects() {
  if (!leagues.some(l => String(l.id) === league)) league = '';
  document.querySelectorAll('.standings-league').forEach(sel => {
    sel.innerHTML = `<option value="">Generale</option>${leagues.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}`;
    sel.value = league;
    sel.parentElement.hidden = !leagues.length;
  });
}
const leaguesMsg = t => $('#leagues-msg').textContent = t;

async function loadLeagues() {
  leagues = me ? await q(sb.rpc('my_leagues')) : [];
  fillLeagueSelects();
  $('#leagues-list').innerHTML = leagues.length ? leagues.map(l => `
    <article class="card league" data-id="${l.id}">
      <header><h3>${esc(l.name)}</h3><small>${l.members} ${l.members == 1 ? 'membro' : 'membri'} · codice <code>${esc(l.code)}</code></small></header>
      <div class="row">
        <button class="small" data-act="share">Invita amici</button>
        <button class="small ghost" data-act="standings">Classifica</button>
        ${l.is_owner ? '<button class="small ghost" data-act="rename">Rinomina</button><button class="small ghost" data-act="delete">Elimina</button>'
                     : '<button class="small ghost" data-act="leave">Esci</button>'}
      </div>
      <details><summary>Membri</summary><ul class="roster"></ul></details>
    </article>`).join('') : '<p class="hint">Non fai ancora parte di nessuna lega: creane una e invita i tuoi amici.</p>';
}

async function joinInvite() {
  const code = invite;
  invite = null;
  history.replaceState(null, '', location.pathname + location.hash); // drop ?lega= so a reload doesn't retry
  try {
    await q(sb.rpc('join_league', { p_code: code }));
    await loadLeagues();
    showTab('leagues');
    leaguesMsg(`Sei entrato nella lega «${leagues.find(l => l.code === code)?.name ?? code}».`);
  } catch (err) { showTab('leagues'); leaguesMsg(err.message); }
}

const inviteLink = code => `${location.origin}${location.pathname}?lega=${code}`;
async function shareLeague(l) {
  const url = inviteLink(l.code), text = `Entra nella mia lega «${l.name}» su Starting5!`;
  if (navigator.share) {
    try { return await navigator.share({ title: 'Starting5', text, url }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); leaguesMsg('Link di invito copiato: incollalo su WhatsApp o dove vuoi.'); }
  catch { prompt('Copia questo link e mandalo ai tuoi amici:', url); }
}

async function loadRoster(card) {
  const l = leagues.find(x => x.id == card.dataset.id);
  const rows = await q(sb.rpc('league_roster', { p_league: l.id }));
  card.querySelector('.roster').innerHTML = rows.map(r => `<li><span>${esc(r.username)}</span>${r.is_owner ? '<small class="tag">creatore</small>'
    : l.is_owner ? `<button class="small ghost" data-act="remove" data-user="${r.user_id}" data-name="${esc(r.username)}">Rimuovi</button>` : ''}</li>`).join('');
}
// 'toggle' doesn't bubble: listen in the capture phase
$('#leagues-list').addEventListener('toggle', e => { if (e.target.open) loadRoster(e.target.closest('.league')).catch(err => leaguesMsg(err.message)); }, true);

$('#leagues-list').onclick = async e => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const card = btn.closest('.league'), l = leagues.find(x => x.id == card.dataset.id);
  try {
    switch (btn.dataset.act) {
      case 'share': return await shareLeague(l);
      case 'standings': league = String(l.id); fillLeagueSelects(); return showTab('total');
      case 'rename': {
        const name = prompt('Nuovo nome della lega', l.name);
        if (!name || name.trim() === l.name) return;
        await q(sb.rpc('rename_league', { p_league: l.id, p_name: name }));
        break;
      }
      case 'delete':
        if (!confirm(`Eliminare la lega «${l.name}»? La classifica della lega sparisce per tutti i membri (le formazioni restano).`)) return;
        await q(sb.rpc('delete_league', { p_league: l.id }));
        break;
      case 'leave':
        if (!confirm(`Uscire dalla lega «${l.name}»?`)) return;
        await q(sb.rpc('leave_league', { p_league: l.id }));
        break;
      case 'remove':
        if (!confirm(`Rimuovere ${btn.dataset.name} dalla lega «${l.name}»?`)) return;
        await q(sb.rpc('remove_member', { p_league: l.id, p_user: btn.dataset.user }));
        break;
    }
    leaguesMsg('');
    await loadLeagues();
  } catch (err) { leaguesMsg(err.message); }
};

$('#league-create').onsubmit = async e => {
  e.preventDefault();
  try {
    const [{ code }] = await q(sb.rpc('create_league', { p_name: e.target.elements.name.value }));
    e.target.reset();
    await loadLeagues();
    leaguesMsg(`Lega creata! Codice ${code}: premi «Invita amici» per mandare il link.`);
  } catch (err) { leaguesMsg(err.message); }
};
$('#league-join').onsubmit = async e => {
  e.preventDefault();
  invite = e.target.elements.code.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  e.target.reset();
  await joinInvite();
};

// ---------- account ----------
async function setUser(user) {
  // same user again (token refresh, tab back in view): reloading would wipe unsaved picks
  if (me && user?.id === me.id) return;
  const justLoggedIn = user && !me;
  me = user ? { id: user.id, email: user.email, username: (await q(sb.from('profiles').select('username').eq('id', user.id).maybeSingle()))?.username } : null;
  $('#account').innerHTML = me ? `<button id="user-btn" class="user" aria-expanded="false" aria-controls="user-menu">${esc(me.username)}</button>
    <div id="user-menu" class="user-menu" hidden><button data-act="profile">Profilo</button><button data-act="logout">Esci</button></div>` : '';
  document.body.classList.toggle('logged', !!me);
  if (!me) recovering = false;
  $('#auth').hidden = !!me;
  $('#login-hint').hidden = !!me;
  $('[data-tab="lineup"]').hidden = !me;
  if (!me && (tab === 'lineup' || tab === 'profile')) showTab('home');
  $('#lineup').hidden = !me;
  $('#leagues-hint').hidden = !!me;
  $('#leagues-box').hidden = !me;
  $('#invite-msg').hidden = !(invite && !me);
  if (me) loadLineup();
  if (me && justLoggedIn) showTab('lineup');
  await loadLeagues();
  if (me && invite) await joinInvite();
  if (me && recovering) {
    showTab('profile');
    $('#password').elements.password.focus();
  }
}

// ---------- user menu + profile ----------
const userMenu = open => { $('#user-btn')?.setAttribute('aria-expanded', open); const m = $('#user-menu'); if (m) m.hidden = !open; };
$('#account').onclick = e => {
  if (e.target.closest('#user-btn')) return userMenu($('#user-menu').hidden);
  const act = e.target.closest('[data-act]')?.dataset.act;
  userMenu(false);
  if (act === 'profile') showTab('profile');
  if (act === 'logout') sb.auth.signOut();
};
document.addEventListener('click', e => { if (!e.target.closest('#account')) userMenu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#user-menu')?.hidden === false) { userMenu(false); $('#user-btn').focus(); } });

async function loadProfile() {
  $('#rename').elements.username.value = me.username;
  // position as in the standings tables (ties share it); 'Generale' first, then each league
  const boards = [{ name: 'Generale' }, ...leagues];
  const [history, ...tables] = await Promise.all([q(sb.rpc('my_history')),
    ...boards.map(l => q(sb.rpc('standings', l.id ? { p_league: l.id } : {}))), refreshDay(lastPlayedDay())]);
  $('#my-ranks').innerHTML = boards.map((l, i) => {
    const row = tables[i].find(r => r.username === me.username);
    return `<li><span>${esc(l.name)}</span>${row ? `<small>su ${tables[i].length} · ${row.points} punti</small><b>${rank(tables[i], row)}ª</b>` : '<small>non ancora in classifica</small><b>—</b>'}</li>`;
  }).join('');
  const days = new Map(); // day → its rows (already ordered by day desc)
  history.forEach(r => days.set(r.day, [...(days.get(r.day) ?? []), r]));
  $('#my-history').innerHTML = days.size ? [...days].map(([day, rows]) => `<li>
    <header><b>${day}ª giornata</b>${rows[0].from_day < day ? `<small>formazione della ${rows[0].from_day}ª</small>` : ''}<em>${rows.reduce((s, r) => s + Number(r.points ?? 0), 0)}</em></header>
    <p>${rows.map(r => `<span>${esc(r.name)} <b>${outcome(r, day, 0).val}</b></span>`).join('')}</p></li>`).join('')
    : '<li class="empty">Nessuna giornata giocata finora.</li>';
}

$('#rename').onsubmit = async e => {
  e.preventDefault();
  const name = e.target.elements.username.value.trim(), msg = $('#rename-msg');
  if (name === me.username) return msg.textContent = '';
  try {
    await q(sb.rpc('rename_user', { p_username: name }));
    me.username = name;
    $('#user-btn').textContent = name;
    msg.textContent = 'Nome aggiornato ✔';
  } catch (err) { msg.textContent = err.message; }
};

// After a reset link the current password is not asked: it is the forgotten one.
function resetPasswordForm() {
  const form = $('#password'), { current } = form.elements;
  form.reset();
  current.disabled = current.parentElement.hidden = recovering;
  $('#password-msg').textContent = recovering ? 'Scegli la nuova password.' : '';
}
function checkConfirm(f) {
  if (f.get('password') !== f.get('confirm')) throw new Error('Le due password non coincidono.');
}

$('#password').onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target), msg = $('#password-msg'), btn = e.target.querySelector('button');
  btn.disabled = true;
  msg.textContent = 'Attendere…';
  try {
    checkConfirm(f);
    if (!recovering) await q(sb.auth.signInWithPassword({ email: me.email, password: f.get('current') }));
    await q(sb.auth.updateUser({ password: f.get('password') }));
    recovering = false;
    resetPasswordForm();
    msg.textContent = 'Password aggiornata ✔';
  } catch (err) {
    msg.textContent = /invalid login credentials/i.test(err.message) ? 'La password attuale è errata.' : authError(err);
  } finally {
    btn.disabled = false;
  }
};

$('#delete-account').onclick = async () => {
  if (!confirm(`Eliminare definitivamente l'account "${me.username}"? Email, username, tutte le formazioni e le leghe che hai creato verranno cancellati. Non si può annullare.`)) return;
  try {
    await q(sb.rpc('delete_account'));
    await sb.auth.signOut({ scope: 'local' }); // the server session is already gone with the user
    alert('Account eliminato.');
  } catch (err) { alert(err.message); }
};

const authError = ({ message }) => /email not confirmed/i.test(message) ? 'Email non ancora confermata: clicca il link nella mail che ti abbiamo mandato (se non la trovi, guarda nella cartella Spam).'
  : /invalid login credentials/i.test(message) ? 'Email o password errate.'
  : /rate limit|for security purposes/i.test(message) ? 'Troppe richieste, riprova tra qualche minuto.'
  : /different from the old/i.test(message) ? 'La nuova password deve essere diversa da quella attuale.'
  : message;

if (linkHash.has('error_code')) $('#auth-msg').textContent = 'Il link non è valido o è scaduto. Se volevi reimpostare la password, richiedine uno nuovo con «Password dimenticata?».';

$('#auth').onsubmit = async e => {
  e.preventDefault();
  if (e.submitter.value === 'forgot' && !e.target.elements.email.reportValidity()) return; // the button skips the form validation
  const f = new FormData(e.target);
  const email = f.get('email'), password = f.get('password'), username = f.get('username').trim();
  const msg = $('#auth-msg');
  const buttons = e.target.querySelectorAll('button');
  buttons.forEach(b => b.disabled = true); // no double submit while waiting
  msg.textContent = 'Attendere…';
  try {
    if (e.submitter.value === 'login') {
      await q(sb.auth.signInWithPassword({ email, password }));
      msg.textContent = '';
    } else if (e.submitter.value === 'forgot') {
      await q(sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split('#')[0] }));
      msg.textContent = `Se ${email} è registrata, riceverai una mail con il link per scegliere una nuova password. Non la trovi? Guarda nella cartella Spam.`;
    } else {
      checkConfirm(f);
      if (!/^[A-Za-z0-9_.-]{3,20}$/.test(username)) throw new Error('Username: 3-20 caratteri tra lettere, numeri, _ . -');
      const taken = await q(sb.from('profiles').select('id').ilike('username', username.replace(/[_%\\]/g, '\\$&')));
      if (taken.length) throw new Error('Username già registrato. Se ti sei appena registrato tu, conferma dal link nella mail e poi clicca Accedi.');
      const { session } = await q(sb.auth.signUp({ email, password, options: { data: { username, ...(invite && { league: invite }) }, emailRedirectTo: location.href.split('#')[0] } }));
      msg.textContent = session ? '' : `Registrazione fatta! Abbiamo mandato una mail a ${email}: clicca il link per confermare, poi accedi qui. Non la trovi? Guarda nella cartella Spam e segnala «Non è spam».`;
    }
  } catch (err) {
    msg.textContent = authError(err);
  } finally {
    buttons.forEach(b => b.disabled = false);
  }
};

// ---------- lineup ----------
const selectedDay = () => days.find(d => d.day === Number($('#lineup-day').value));
// At least 2 piccoli and 2 lunghi, as in save_lineup. Unknown role ('-'): not selectable until set in players.role.
const roleOf = p => p?.role ?? players.find(x => x.id === p?.id)?.role; // lineup rows come without it
const slotOf = p => { const r = roleOf(p); return /Play|Guardia/.test(r) ? 'P' : /Ala|Centro/.test(r) ? 'L' : null; };
const counts = () => { const c = { P: 0, L: 0 }; picked.forEach(id => c[slotOf(players.find(p => p.id === id))]++); return c; };
// Budget, as in save_lineup: each player costs his season average (negative or no games = 0). Tenths as integers: no float drift.
const BUDGET = 80, cost = p => Math.max(Math.round(Number(p?.avg_val ?? 0) * 10), 0);
const left = () => BUDGET * 10 - [...picked].reduce((s, id) => s + cost(players.find(p => p.id === id)), 0);
const dan = tenths => `${(tenths / 10).toFixed(1)} Ðan`;
const canPick = p => { const c = counts(), s = slotOf(p); return !!s && picked.size < 5 && c[s] < 3 && cost(p) <= left(); };

async function loadLineup() {
  const day = selectedDay();
  if (!day) return;
  const locked = isLocked(day);
  const [mine] = await Promise.all([q(sb.rpc('my_lineup', { p_day: day.day })), locked && refreshDay(day.day)]);
  picked = new Set(mine.map(p => p.id));
  $('#picker').hidden = locked;
  $('#lineup-status').textContent = locked
    ? `Giornata bloccata. Totale: ${mine.reduce((s, p) => s + (p.points ?? 0), 0)} punti`
    : `Si blocca il ${new Date(day.starts_at).toLocaleString('it-IT', { dateStyle: 'full', timeStyle: 'short' })}`;
  const from = mine[0]?.from_day; // lineups carry over until a new one is saved
  if (from < day.day) $('#lineup-status').textContent += ` · Vale la formazione della ${from}ª giornata${locked ? '' : ', finché non ne salvi una nuova'}`;
  renderPicks(locked ? mine : null);
  if (locked) countUp(document.querySelectorAll('#picks em'));
  renderPlayers();
}
$('#lineup-day').onchange = loadLineup;

// Small bar-chart button that opens the player card (handled once, on the document).
const statsBtn = p => `<button type="button" class="stats-btn" data-stats="${p.id}" aria-label="Statistiche di ${esc(p.name)}" title="Statistiche"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14V9h3v5zM6.5 14V2h3v12zM11 14V6h3v8z"/></svg></button>`;
document.addEventListener('click', e => { const b = e.target.closest('[data-stats]'); if (b) { e.preventDefault(); openPlayer(Number(b.dataset.stats)); } });

function renderPicks(scored, added) {
  const all = scored ?? [...picked].map(id => players.find(p => p.id === id)).filter(Boolean), day = selectedDay()?.day;
  const P = all.filter(p => slotOf(p) === 'P'), L = all.filter(p => slotOf(p) === 'L'), J = all.filter(p => !slotOf(p));
  const list = [...P, ...J, ...Array(Math.max(0, 5 - all.length)), ...L]; // piccoli from the left, lunghi from the right
  const vs = team => { const g = matchup(team, day); return g ? `<span class="vs" title="${g.home ? 'In casa contro' : 'In trasferta a'} ${esc(g.opp)}">${g.home ? 'vs' : '@'} ${code(g.oppId)}${g.oppRecord && ` ${g.oppRecord}`}</span>` : '<span class="vs">non gioca</span>'; };
  $('#picks').innerHTML = [0, 1, 2, 3, 4].map(i => {
    const p = list[i];
    if (!p) return `<li class="slot"><span class="pos">${i + 1}</span><small>Scegli un ${i < 2 ? 'piccolo' : i > 2 ? 'lungo' : 'piccolo o lungo'}</small></li>`;
    const o = scored ? outcome(p, day) : {};
    return `<li class="slot filled${p.id === added ? ' pop' : ''}${o.cls ? ` ${o.cls}` : ''}"><span class="pos">${i + 1}</span><b>${esc(p.name)} <small>${esc(roleOf(p))}</small></b><small>${esc(p.team)}</small><span class="next">${vs(p.team)}<span class="cost" title="Costo al momento della scelta">${dan(scored ? Math.round((p.cost ?? 0) * 10) : cost(p))}</span>${statsBtn(p)}</span>${scored
      ? `<em>${o.val}</em>${noteTag(o)}`
      : `<button class="remove" data-id="${p.id}" aria-label="Togli ${esc(p.name)}">×</button>`}</li>`;
  }).join('');
  $('#save').disabled = picked.size !== 5 || left() < 0;
  $('#save').textContent = `Salva formazione (${picked.size}/5)`;
  $('#budget b').textContent = (left() / 10).toFixed(1);
  $('#budget').classList.toggle('over', left() < 0);
}

// Two columns, piccoli and lunghi, filtered by the value range. No search: the 25 best averages each that still fit the budget. With a search: every match. Each row shows that day's opponent.
function renderPlayers() {
  // a full five can't take anyone else: no lists, just how to change it
  const full = picked.size === 5;
  $('#search').hidden = $('#value').hidden = full;
  if (full) return $('#players').innerHTML = `<p class="hint">${left() < 0 ? 'Sei oltre il budget' : 'Quintetto completo'}: per cambiare un giocatore toglilo con × qui sopra.</p>`;
  const s = $('#search').value.trim().toLowerCase(), day = selectedDay()?.day;
  const [lo, hi] = $('#value').value.split(',').map(Number); // cost range in tenths, (lo, hi]
  const found = players.filter(p => (!s || `${p.name} ${p.team}`.toLowerCase().includes(s)) && cost(p) > lo && cost(p) <= hi);
  // without a search, the best 25 of each among the ones you can still afford; roleless players are hidden
  const cols = [['Piccoli', found.filter(p => slotOf(p) === 'P')], ['Lunghi', found.filter(p => slotOf(p) === 'L')]]
    .map(([t, l]) => [t, s ? l : l.filter(p => picked.has(p.id) || cost(p) <= left()).slice(0, 25)]);
  const vs = team => {
    const g = matchup(team, day);
    return g ? `vs ${esc(g.opp)}${g.oppRecord && ` <b title="Record ${esc(g.opp)}: vinte-perse">${g.oppRecord}</b>`} · ${g.home ? 'in casa' : 'in trasferta'}` : 'non gioca questa giornata';
  };
  $('#players').innerHTML = cols.map(([title, shown]) => `<fieldset><legend>${title} · ${s ? `${shown.length} ${shown.length === 1 ? 'trovato' : 'trovati'}` : `i migliori per media entro ${dan(Math.max(left(), 0))}`}</legend>${shown.map(p => `
    <label><input type="checkbox" value="${p.id}" ${picked.has(p.id) ? 'checked' : ''}
      ${!picked.has(p.id) && !canPick(p) ? 'disabled' : ''}>
      <span class="nm"><span>${esc(p.name)} <small>${esc(p.role)}</small></span><span class="meta">${esc(p.team)}${prevDay ? ` · ${prevDay}ª giornata <b title="Valutazione nella ${prevDay}ª giornata">${prevVal.get(p.id) ?? '–'}</b>` : ''}</span><span class="opp">${vs(p.team)}</span></span>
      <span class="avg" title="Costo = valutazione media${p.games ? ` in ${p.games} partite` : ': nessuna partita giocata'}">${dan(cost(p))}</span>${statsBtn(p)}</label>`).join('')}</fieldset>`).join('');
}
$('#picks').onclick = e => {
  const id = Number(e.target.closest('.remove')?.dataset.id);
  if (!id) return;
  picked.delete(id);
  renderPicks();
  renderPlayers();
};
$('#search').oninput = $('#value').onchange = renderPlayers;
$('#players').onchange = e => {
  const id = Number(e.target.value);
  e.target.checked ? picked.add(id) : picked.delete(id);
  renderPicks(null, e.target.checked && id);
  renderPlayers(); // the affordable list changes with the budget left
  $(`#players input[value="${id}"]`)?.focus({ preventScroll: true });
};

$('#save').onclick = async () => {
  $('#save').disabled = true; // no double tap while waiting
  try {
    await q(sb.rpc('save_lineup', { p_day: selectedDay().day, p_players: [...picked] }));
    $('#lineup-status').textContent = 'Formazione salvata ✔';
  } catch (err) { alert(err.message); }
  finally { renderPicks(); }
};

// ---------- boot ----------
let topSeason, topDay, teams, recs;
try {
[days, players, topSeason, topDay, matches, teams, recs] = await Promise.all([
  q(sb.from('days').select('*').order('day')),
  q(sb.from('player_list').select('*').order('avg_val', { ascending: false, nullsFirst: false }).order('name')),
  q(sb.from('top_season').select('*')),
  q(sb.from('top_last_day').select('*')),
  loadMatches(),
  q(sb.from('teams').select('id, name')),
  q(sb.from('team_records').select('*')),
]);
} catch (err) { // e.g. the free-plan project is paused: say so instead of leaving empty sections
  $('main').innerHTML = '<p class="hint">Il servizio non risponde in questo momento. Riprova tra qualche minuto.</p>';
  throw err;
}
teamName = new Map(teams.map(t => [t.id, t.name]));
records = new Map(recs.map(r => [r.team_id, r]));
// Last finished day's ratings, shown in the picker; a failure only hides them.
prevDay = days.filter(d => Date.parse(d.ends_at) <= Date.now()).at(-1)?.day;
if (prevDay) prevVal = new Map((await sb.from('ratings').select('player_id, val, matches!inner(day)').eq('matches.day', prevDay)).data?.map(r => [r.player_id, r.val]) ?? []);
const topList = (rows, val) => rows.length
  ? rows.map(r => `<li><span class="nm">${esc(r.name)} <small>${esc(r.team)}</small></span><b>${val(r)}</b></li>`).join('')
  : '<li class="empty">Ancora nessun dato</li>';
$('#top-season').innerHTML = topList(topSeason, r => Number(r.avg_val).toFixed(1));
$('#top-day').innerHTML = topList(topDay, r => r.val);
if (topDay[0]) $('#top-day-title').textContent = `Top 5 · ${topDay[0].day}ª giornata`;
const nextDay = currentDay(), nextGames = matches.filter(m => m.day === nextDay);
if (nextGames.length) {
  $('#next-games-title').textContent = `Prossima giornata · ${nextDay}ª`;
  const team = id => `<span class="team">${esc(teamName.get(id))} <small>${record(id)}</small></span>`;
  $('#next-games-list').innerHTML = nextGames.map(m => `<li><time datetime="${m.starts_at}">${esc(new Date(m.starts_at).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' }))}<b>${new Date(m.starts_at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</b></time>${team(m.home_id)}<span class="dash">–</span>${team(m.away_id)}</li>`).join('');
  $('#next-games').hidden = false;
}
// Countdown to the next lock (first tip-off of the next open day), refreshed every second.
let clockDay;
function tick() {
  const d = days.find(d => !isLocked(d)), el = $('#countdown'), live = inProgress(), key = `${d?.day}/${live?.day}`;
  // a day just locked, or the one in progress just ended: refresh the lineup
  if (clockDay && clockDay !== key) { fillDaySelect($('#lineup-day'), lineupDay()); if (me) loadLineup(); }
  clockDay = key;
  el.hidden = !d && !live;
  if (live) { // no countdown while a day is being played
    if (el.dataset.day !== `live${live.day}`) {
      el.dataset.day = `live${live.day}`;
      el.classList.remove('soon');
      el.setAttribute('aria-label', `${live.day}ª giornata in corso`);
      el.innerHTML = `<p>In campo ora · <b>${live.day}ª giornata in corso</b></p>`;
    }
    return;
  }
  if (!d) return;
  const s = Math.floor((Date.parse(d.starts_at) - Date.now()) / 1000);
  const parts = [[Math.floor(s / 86400), 'giorni'], [Math.floor(s / 3600) % 24, 'ore'], [Math.floor(s / 60) % 60, 'min'], [s % 60, 'sec']];
  el.classList.toggle('soon', s < 3600);
  el.setAttribute('aria-label', `Formazioni chiuse tra ${parts.map(([n, u]) => `${n} ${u}`).join(' ')}`);
  if (el.dataset.day != d.day) {
    el.dataset.day = d.day;
    el.innerHTML = `<p>Formazioni chiuse tra · <b>${d.day}ª giornata</b></p><dl class="digits">${parts.map(([, u]) => `<div><dt>${u}</dt><dd></dd></div>`).join('')}</dl>`;
  }
  // touch only the digits that changed, so each one can play its flip
  el.querySelectorAll('dd').forEach((dd, i) => {
    const v = String(parts[i][0]).padStart(2, '0');
    if (dd.textContent === v) return;
    dd.textContent = v;
    dd.classList.remove('flip'); void dd.offsetWidth; dd.classList.add('flip');
  });
}

// Numbers roll up from 0 when they appear.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function countUp(els) {
  if (calm.matches) return;
  els.forEach(el => {
    const end = parseFloat(el.textContent), dec = (el.textContent.split('.')[1] ?? '').length, t0 = performance.now();
    if (!isFinite(end)) return;
    const step = t => {
      const k = Math.min(1, (t - t0) / 700), e = 1 - (1 - k) ** 3;
      el.textContent = (end * e).toFixed(dec);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// Scrolling ribbon under the hero, like the arena LED board: next games, then the season's best.
function fillTicker() {
  const items = [
    ...nextGames.map(m => `<span><b>${new Date(m.starts_at).toLocaleString('it-IT', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</b> ${esc(teamName.get(m.home_id))} – ${esc(teamName.get(m.away_id))}</span>`),
    ...topSeason.map(r => `<span>${esc(r.name)} <b>${Number(r.avg_val).toFixed(1)}</b></span>`),
  ];
  if (!items.length) return;
  const run = items.join('<i></i>') + '<i></i>';
  $('#ticker .track').innerHTML = run + run; // two copies: the loop moves by exactly one
  $('#ticker').hidden = false;
}
fillTicker();
// News written by the sync (every 10 min): reload them every 5 min while the page is visible.
async function loadNews() {
  if (document.hidden) return;
  const news = await q(sb.from('news').select('day, body, created_at').order('id', { ascending: false }).limit(30)).catch(() => null);
  if (!news?.length) return;
  $('#news-list').innerHTML = news.map(n => `<li><time datetime="${n.created_at}"><b>${n.day}ª</b> · ${esc(new Date(n.created_at).toLocaleString('it-IT', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</time>${esc(n.body)}</li>`).join('');
  $('#news').hidden = false;
  fitNews();
}
// Show the latest 4 news, the older ones by scrolling the list (items have different heights, so measure them).
function fitNews() {
  const ul = $('#news-list'), fourth = ul.children[3];
  // capped at 70% of the screen: on a phone 4 long news are taller than the screen, and the page must stay scrollable past them
  ul.style.maxHeight = fourth ? `min(${fourth.getBoundingClientRect().bottom - ul.getBoundingClientRect().top + ul.scrollTop}px, 70vh)` : '';
}
new ResizeObserver(fitNews).observe($('#news')); // width changes (rotation, scrollbar)
document.fonts.ready.then(fitNews); // text heights change when the web font arrives
loadNews();
setInterval(loadNews, 5 * 60e3);
document.addEventListener('visibilitychange', loadNews);
countUp(document.querySelectorAll('.top b'));
tick();
setInterval(tick, 1000);

fillDaySelect($('#lineup-day'), lineupDay());
fillDaySelect($('#standings-day'), lastPlayedDay());
fillSeasonSelect();
// setTimeout: supabase-js advises against awaiting its calls inside this callback
sb.auth.onAuthStateChange((_event, session) => setTimeout(() => setUser(session?.user ?? null)));

// ---------- stats (last finished day, computed here from the public ratings) ----------
let statsLoaded = false;
async function loadStats() {
  if (statsLoaded) return;
  statsLoaded = true;
  if (!prevDay) return $('#stats-msg').textContent = 'Nessuna giornata conclusa finora.';
  $('#stats-msg').textContent = 'Caricamento…';
  const rows = [];
  for (let i = 0; ; i += 1000) { // the API returns at most 1000 rows per request
    const page = await q(sb.from('ratings').select('player_id, val, min, matches!inner(day)').lte('matches.day', prevDay)
      .order('match_id').order('player_id').range(i, i + 999));
    rows.push(...page);
    if (page.length < 1000) break;
  }
  // shortcut: only active players (player_list) are known by name and role; one who left the league is skipped
  const byId = new Map(players.map(p => [p.id, p])), st = new Map();
  for (const r of rows) {
    if (!(r.min > 0) || !byId.has(r.player_id)) continue; // bench minutes don't count, as in player_stats
    const s = st.get(r.player_id) ?? st.set(r.player_id, { g: 0, sum: 0 }).get(r.player_id);
    if (r.matches.day === prevDay) s.val = (s.val ?? 0) + r.val; else { s.g++; s.sum += r.val; }
  }
  // before = average up to the previous day, rounded as player_stats
  const played = [...st].filter(([, s]) => s.val !== undefined).map(([id, s]) => {
    const before = s.g ? Math.round(s.sum / s.g * 10) / 10 : null;
    return { ...byId.get(id), val: s.val, before, pct: before > 0 ? (s.val - before) / before * 100 : null }; // % over the own average
  });
  const pctText = p => { const n = Math.round(p.pct); return `${n > 0 ? '+' : ''}${n}%`; };
  const item = (p, detail, val) => `<li><span class="nm">${esc(p.name)} <small>${esc(p.team)}${detail ? ` · ${detail}` : ''}</small></span><b>${val}</b></li>`;
  const list = (sel, rows, f) => $(sel).innerHTML = rows.length ? rows.map(f).join('') : '<li class="empty">Ancora nessun dato</li>';
  const top = (arr, k) => [...arr].sort((a, b) => k(b) - k(a)).slice(0, 5);

  // % over the own average, only from an average of 5: below it a few points make huge percentages
  const vsAvg = played.filter(p => p.before >= 5);
  const pctItem = p => item(p, `${p.val} vs media ${p.before.toFixed(1)}`, pctText(p));
  list('#st-surprise', top(vsAvg, p => p.pct), pctItem);
  // flop by points lost, not %: below zero the % favours small averages (-3 on 5 = -160%, -5 on 14.7 = -134%)
  list('#st-flop', top(vsAvg, p => p.before - p.val), p => item(p, `${p.val} vs media ${p.before.toFixed(1)} · ${pctText(p)}`, (p.val - p.before).toFixed(1)));
  for (const [slot, name] of [['L', 'big'], ['P', 'small']]) {
    list(`#st-${name}-avg`, top(players.filter(p => slotOf(p) === slot && p.games >= 3), p => p.avg_val), p => item(p, `${p.games} partite`, Number(p.avg_val).toFixed(1)));
    list(`#st-${name}-day`, top(played.filter(p => slotOf(p) === slot), p => p.val), p => item(p, '', p.val));
  }
  const best = bestFive(played);
  const change = p => p.before === null ? ' · prima partita' : p.pct !== null ? ` · ${pctText(p)} sulla media` : ''; // the cost shown is the average itself
  list('#st-best', best, p => item(p, `${slotOf(p) === 'P' ? 'piccolo' : 'lungo'} · costava ${dan(costBefore(p))}${change(p)}`, p.val));
  $('#best-sum').textContent = best.length ? `${best.reduce((s, p) => s + p.val, 0)} punti · ${dan(best.reduce((s, p) => s + costBefore(p), 0))} spesi` : '';
  $('#stats-msg').textContent = `Dati della ${prevDay}ª giornata.`;
  countUp(document.querySelectorAll('#tab-stats ol:not(#st-surprise, #st-flop) b'));
}
// Price on the day = average before it, as the budget rule in save_lineup (negative or no games = 0), in tenths.
const costBefore = p => Math.max(Math.round((p.before ?? 0) * 10), 0);
// Highest total of 5 with 2-3 piccoli and the 80 Ðan budget: 0/1 knapsack over (players taken, piccoli taken, tenths spent).
function bestFive(cands) {
  cands = cands.filter(p => slotOf(p));
  const B = BUDGET * 10, at = (k, pk, b) => (k * 6 + pk) * (B + 1) + b;
  const sum = new Float64Array(6 * 6 * (B + 1)).fill(-Infinity), pick = [];
  sum[at(0, 0, 0)] = 0; pick[at(0, 0, 0)] = [];
  for (const p of cands) {
    const c = costBefore(p), isP = slotOf(p) === 'P' ? 1 : 0;
    for (let k = 4; k >= 0; k--) for (let pk = k; pk >= 0; pk--) for (let b = B - c; b >= 0; b--) { // descending k: each player once
      const from = at(k, pk, b), to = at(k + 1, pk + isP, b + c);
      if (sum[from] + p.val > sum[to]) { sum[to] = sum[from] + p.val; pick[to] = [...pick[from], p]; }
    }
  }
  let best = [], top = -Infinity;
  for (const pk of [2, 3]) for (let b = 0; b <= B; b++) {
    const i = at(5, pk, b);
    if (sum[i] > top) { top = sum[i]; best = pick[i]; }
  }
  return best.sort((a, b) => (slotOf(a) === 'P' ? 0 : 1) - (slotOf(b) === 'P' ? 0 : 1) || b.val - a.val);
}

// ---------- stats: player search and player card (season chart + box score of every game) ----------
$('#st-search').oninput = e => {
  const s = e.target.value.trim().toLowerCase();
  const found = s.length < 2 ? [] : players.filter(p => `${p.name} ${p.team}`.toLowerCase().includes(s)).slice(0, 8);
  $('#st-found').innerHTML = found.map(p => `<li><button class="pick" data-id="${p.id}"><span>${esc(p.name)}<small>${esc(p.team)} · ${esc(p.role ?? '')}</small></span>
    <b title="Valutazione media">${p.avg_val ?? '–'}</b></button></li>`).join('') || (s.length >= 2 ? '<li class="empty">Nessun giocatore trovato</li>' : '');
};
$('#st-found').onclick = e => { const id = e.target.closest('[data-id]')?.dataset.id; if (id) openPlayer(Number(id)); };
$('#pc-close').onclick = () => $('#player-card').close();
$('#player-card').onclick = e => { if (e.target === e.currentTarget) e.currentTarget.close(); }; // click on the backdrop

async function openPlayer(id) {
  const p = players.find(x => x.id === id), rowsEl = $('#pc-rows');
  if (!p) return; // no longer in an LBA roster: no name or team to show
  $('#pc-name').textContent = p.name;
  $('#pc-meta').textContent = `${p.team} · ${p.role ?? ''} · media ${p.avg_val ?? '–'} in ${p.games ?? 0} partite`;
  $('#pc-chart').innerHTML = '';
  rowsEl.innerHTML = '<tr><td colspan="16" class="empty">Caricamento…</td></tr>';
  $('#player-card').showModal();
  try {
    const games = (await q(sb.from('ratings').select('val, min, stats, matches!inner(day, home_id, away_id, home_score, away_score, status)').eq('player_id', id)))
      .sort((a, b) => a.matches.day - b.matches.day);
    let n = 0, sum = 0; // running average over the games actually played, as player_stats
    const played = games.filter(g => g.min > 0).map(g => ({ day: g.matches.day, val: g.val, avg: Math.round((sum += g.val) / ++n * 10) / 10 }));
    $('#pc-chart').innerHTML = chart(played);
    rowsEl.innerHTML = games.length ? games.reverse().map(g => boxRow(g, p)).join('') : '<tr><td colspan="16" class="empty">Nessuna partita finora</td></tr>';
  } catch (err) { rowsEl.innerHTML = `<tr><td colspan="16" class="empty">${esc(err.message)}</td></tr>`; }
}

function boxRow(g, p) {
  const m = g.matches, s = g.stats, home = s?.home ?? teamName.get(m.home_id) === p.team; // before the box score was saved: today's team
  const res = (m.status === 2 && score(m, home)) || 'in corso';
  const first = `<td><small>${m.day}ª · ${home ? 'vs' : '@'} ${esc(teamName.get(home ? m.away_id : m.home_id) ?? '')}</small><span class="res">${res}</span></td>`;
  if (!(g.min > 0)) return `<tr class="dnp">${first}<td colspan="14">non è entrato</td><td>${g.val}</td></tr>`;
  const v = k => s ? s[k] : '–', shot = k => s ? `${s[k + '_r']}/${s[k + '_t']}` : '–';
  return `<tr>${first}<td>${g.min}</td><td>${v('pun')}</td><td>${shot('t2')}</td><td>${shot('t3')}</td><td>${shot('tl')}</td><td>${v('rimbalzi_o')}</td><td>${v('rimbalzi_d')}</td>
    <td>${v('ass')}</td><td>${v('palle_r')}</td><td>${v('palle_p')}</td><td>${v('stoppate_dat')}</td><td>${v('stoppate_sub')}</td><td>${v('falli_c')}</td><td>${v('falli_sf')}</td><td>${g.val}</td></tr>`;
}

// Line chart: rating per day (solid, orange, dots with tooltip) and running average (dashed). One y axis, ticks every 10.
function chart(games) {
  if (!games.length) return '<p class="hint">Nessuna partita giocata finora.</p>';
  const W = 640, H = 230, L = 30, R = 56, T = 10, B = 26;
  const d0 = games[0].day, d1 = Math.max(games.at(-1).day, d0 + 1), all = games.flatMap(g => [g.val, g.avg]);
  const lo = Math.min(0, Math.floor(Math.min(...all) / 10) * 10), hi = Math.max(10, Math.ceil(Math.max(...all) / 10) * 10);
  const x = d => L + (d - d0) / (d1 - d0) * (W - L - R), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const ticks = Array.from({ length: (hi - lo) / 10 + 1 }, (_, i) => lo + i * 10);
  const path = k => games.map((g, i) => `${i ? 'L' : 'M'}${x(g.day).toFixed(1)},${y(g[k]).toFixed(1)}`).join('');
  const every = Math.ceil(games.length / 12); // day labels: at most ~12, so they never touch
  const last = games.at(-1), [ly1, ly2] = [y(last.val), y(last.avg)], gap = Math.abs(ly1 - ly2) < 14 ? (ly1 < ly2 ? -7 : 7) : 0;
  return `<p class="legend"><span><i></i>Valutazione</span><span><i class="avg"></i>Media</span></p>
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Valutazione per giornata e media: ultima ${last.val}, media ${last.avg}">
    ${ticks.map(t => `<line class="${t ? 'grid' : 'zero'}" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join('')}
    ${games.filter((g, i) => i % every === 0 || g === last).map(g => `<text x="${x(g.day)}" y="${H - 6}" text-anchor="middle">${g.day}ª</text>`).join('')}
    <path class="avg" d="${path('avg')}"/><path class="val" d="${path('val')}"/>
    ${games.map(g => `<g><circle class="hit" cx="${x(g.day)}" cy="${y(g.val)}" r="12" tabindex="0"><title>${g.day}ª giornata: ${g.val} (media ${g.avg.toFixed(1)})</title></circle><circle cx="${x(g.day)}" cy="${y(g.val)}" r="4"/></g>`).join('')}
    <text class="label" x="${x(last.day) + 10}" y="${ly1 + 4 + gap}">${last.val}</text>
    <text x="${x(last.day) + 10}" y="${ly2 + 4 - gap}">${last.avg.toFixed(1)}</text>
  </svg>`;
}
