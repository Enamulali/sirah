/* Class game: the teacher plays one chapter's questions on the big screen; pupils join with a code and a name.
   Works only on Claude, through the room: the teacher's page sends the game (only editors may send),
   pupils' pages answer through their presence. A point for each right answer; no timer. */
(async () => {
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fx = s => esc(s).replace(/ﷺ/g, '<span class="saw">ﷺ</span>')
  .replace(/[؀-ۿ][؀-ۿ\s]*[؀-ۿ]/g, m => `<span class="ar" lang="ar">${m}</span>`);
const clean = s => String(s).replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20);
const shuffle = a => { for (let j = a.length - 1; j > 0; j--) { const r = Math.floor(Math.random() * (j + 1)); [a[j], a[r]] = [a[r], a[j]]; } return a; };
const LET = ['A', 'B', 'C', 'D'];
const TICK = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>';
const CROSS = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>';

let room = null, user = null;
try { room = await window.claude?.use('room'); } catch (e) {}
if (!room) return;
try { user = await window.claude?.use('user'); } catch (e) {}
const editor = user ? !!(await user.canEdit().catch(() => false)) : false;

/* the chapter's own questions: quizzes, true-or-false, and photo questions */
function questions(chId) {
  const C = COURSE.find(c => c.id === chId), out = [];
  for (const id of C.lessons || []) for (const c of LESSONS[id].cards) {
    if (c.type === 'quiz') { const o = shuffle(c.a.slice()); out.push({ k: 't', q: c.q, o, r: o.indexOf(c.a[0]), why: c.why || '' }); }
    else if (c.type === 'tf') for (const [s, v, why] of c.items) out.push({ k: 't', q: s, o: ['True', 'False'], r: v ? 0 : 1, why: why || '' });
    else if (c.type === 'photos') { const o = shuffle(c.opts.slice()); out.push({ k: 'p', q: c.q, o, r: o.indexOf(c.opts[0]), why: c.why || '' }); }
  }
  return out;
}

/* ---------- the overlay ---------- */
const box = document.createElement('div');
box.className = 'game'; box.id = 'game'; box.hidden = true;
box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Class game');
box.innerHTML = `<div class="gbar"><span class="gt" id="gTitle">Class game</span><button class="ib" id="gClose" aria-label="Leave the game">${CROSS}</button></div><div class="gstage" id="gStage"></div>`;
document.body.appendChild(box);
const show = () => { box.hidden = false; $('home').inert = true; document.body.style.overflow = 'hidden'; };
const hide = () => { box.hidden = true; $('home').inert = false; document.body.style.overflow = ''; };
let quit = () => hide();
$('gClose').onclick = () => quit();

const optsHTML = (g, cls = () => '', extra = () => '') => g.k === 'p'
  ? `<div class="gphotos">${g.o.map((n, j) => /^[a-z0-9]+$/.test(n) ? `<button class="gp ${cls(j)}" data-j="${j}"><img src="img/${n}.webp" alt=""><b>${LET[j]}</b>${extra(j)}</button>` : '').join('')}</div>`
  : `<div class="gopts">${g.o.map((t, j) => `<button class="opt ${cls(j)}" data-j="${j}"><b class="lt">${LET[j]}</b><span>${fx(t)}</span>${extra(j)}</button>`).join('')}</div>`;

/* joint places: 5, 5, 3 points are 1st, 1st, 3rd */
const placed = rows => { let last = null, pl = 0; return rows.map((r, k) => { if (r[1] !== last) { pl = k + 1; last = r[1]; } return [pl, ...r]; }); };
const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
/* owner: only the top 3 are ever shown. Equal points share a place, so nobody is cut off by the order of the names;
   during the game a tie too big for three lines waits until the points have spread out */
const top3 = rows => placed(rows.filter(r => r[1] > 0)).filter(r => r[0] <= 3);
const pts = n => n === 1 ? '1 point' : `${n} points`;

/* ---------- teacher ---------- */
async function host(chId) {
  const C = COURSE.find(c => c.id === chId), Q = questions(chId);
  const code = String(1000 + Math.floor(Math.random() * 9000));
  let R;
  show(); $('gTitle').textContent = C.title; $('gStage').innerHTML = `<div class="gwrap"><p class="gbig">Opening the game…</p></div>`;
  try { R = await room.join('sirah-' + code); } catch (e) { $('gStage').innerHTML = `<div class="gwrap"><h2>The game could not open</h2><p>Close this and try again.</p></div>`; return; }
  let ph = 'lobby', qi = 0, timer = null;
  const players = new Map();   // peer -> {name, score, here}
  const ans = [];              // ans[qi] = Map(peer -> choice)
  const send = () => {
    const g = Q[qi], d = { code, ph, qi, n: Q.length };
    if (ph === 'q' || ph === 'rev') Object.assign(d, { k: g.k, q: g.q, o: g.o });
    if (ph === 'rev') Object.assign(d, { r: g.r, why: g.why });
    if (ph === 'rev' || ph === 'end') { d.sc = {}; for (const [p, v] of players) d.sc[p] = v.score; }
    R.emit('game', d).catch(() => {});
  };
  const roster = () => [...players.entries()].filter(([, v]) => v.here);
  const draw = () => {
    const g = Q[qi], st = $('gStage');
    if (ph === 'lobby') {
      const r = roster();
      st.innerHTML = `<div class="gwrap"><p class="glead">On your phone or iPad, open this page, tap <b>Join a class game</b> and type</p><p class="gcode" aria-label="Code ${code.split('').join(' ')}">${code}</p>
        <h3 class="gh">${r.length === 1 ? '1 player' : r.length + ' players'}</h3><div class="gnames">${r.map(([, v]) => `<span>${esc(v.name)}</span>`).join('')}</div>
        <button class="btn main ggo" id="gGo"${r.length ? '' : ' disabled'}>Start</button></div>`;
      $('gGo').onclick = () => { ph = 'q'; qi = 0; ans[0] = new Map(); send(); draw(); };
    } else if (ph === 'q') {
      const m = ans[qi], r = roster();
      st.innerHTML = `<div class="gwrap"><p class="gnum">Question ${qi + 1} of ${Q.length}</p><h2 class="gq">${fx(g.q)}</h2>${optsHTML(g)}
        <div class="grow"><p class="gcount" id="gCount">${m.size} of ${r.length} answered</p><button class="btn main" id="gShow">Show the answer</button></div></div>`;
      st.querySelectorAll('[data-j]').forEach(b => b.disabled = true);
      $('gShow').onclick = () => {
        for (const [p, c] of m) if (c === g.r && players.has(p)) players.get(p).score++;
        ph = 'rev'; send(); draw();
      };
    } else if (ph === 'rev') {
      const m = ans[qi], n = g.o.map((_, j) => [...m.values()].filter(c => c === j).length);
      const t3 = top3([...players.values()].map(v => [v.name, v.score]).sort((a, b) => b[1] - a[1])), top = t3.filter(r => t3.filter(x => x[0] <= r[0]).length <= 3);
      const last = qi === Q.length - 1;
      st.innerHTML = `<div class="gwrap"><p class="gnum">Question ${qi + 1} of ${Q.length}</p><h2 class="gq">${fx(g.q)}</h2>
        ${optsHTML(g, j => j === g.r ? 'right' : '', j => `<span class="gn">${n[j]}</span>${j === g.r ? TICK : ''}`)}
        ${g.why ? `<p class="gwhy">${fx(g.why)}</p>` : ''}
        ${top.length ? `<ol class="gtop">${top.map(([pl, nm, s]) => `<li><b>${pl}</b><span>${esc(nm)}</span><em>${s}</em></li>`).join('')}</ol>` : ''}
        <div class="grow"><span></span><button class="btn main" id="gNext">${last ? 'See the top 3' : 'Next question'}</button></div></div>`;
      st.querySelectorAll('[data-j]').forEach(b => b.disabled = true);
      $('gNext').onclick = () => { if (last) ph = 'end'; else { qi++; ans[qi] = new Map(); ph = 'q'; } send(); draw(); };
    } else {
      const all = top3([...players.values()].map(v => [v.name, v.score]).sort((a, b) => b[1] - a[1]));
      st.innerHTML = `<div class="gwrap"><h2 class="gq">Top 3</h2><p class="glead">${Q.length} questions</p>
        <ol class="gtop gall">${all.map(([pl, nm, s]) => `<li class="${pl === 1 ? 'first' : ''}"><b>${ord(pl)}</b><span>${esc(nm)}</span><em>${pts(s)}</em></li>`).join('')}</ol>
        <div class="grow"><span></span><button class="btn main" id="gEnd">Finish</button></div></div>`;
      $('gEnd').onclick = () => quit();
    }
    $('gStage').scrollTop = 0;
  };
  /* pupils say who they are, and their answer, in their presence */
  const offPeers = R.onPeers(ch => {
    let joined = false;
    for (const p of ch.peers) {
      if (p.kind !== 'viewer' || p.sameTab) continue;
      const nm = typeof p.presence.n === 'string' ? clean(p.presence.n) : '';
      if (!nm) continue;
      if (!players.has(p.peer)) {
        /* someone who reloaded comes back with their points, if their name is free */
        let score = 0;
        for (const [k, v] of players) if (!v.here && v.name === nm) { score = v.score; players.delete(k); break; }
        players.set(p.peer, { name: nm, score, here: true }); joined = true;
      } else { const v = players.get(p.peer); v.name = nm; v.here = true; }
      const a = p.presence.a;
      if (ph === 'q' && a && a.q === qi && Number.isInteger(a.c) && a.c >= 0 && a.c < Q[qi].o.length && !ans[qi].has(p.peer)) ans[qi].set(p.peer, a.c);
    }
    const here = new Set(ch.peers.map(p => p.peer));
    for (const [k, v] of players) v.here = here.has(k);
    if (ch.joined.length || joined) send();
    if (ph === 'q') { const el = $('gCount'); if (el) el.textContent = `${ans[qi].size} of ${roster().length} answered`; }
    if (ph === 'lobby') draw();
  });
  timer = setInterval(send, 3000);
  quit = () => { clearInterval(timer); offPeers(); ph = 'end'; R.emit('game', { code, ph: 'gone' }).catch(() => {}); R.leave().catch(() => {}); quit = () => hide(); hide(); };
  draw(); send();
}

/* ---------- pupil ---------- */
function join() {
  show(); $('gTitle').textContent = 'Class game';
  let saved = {}; try { saved = JSON.parse(localStorage.getItem('sirah.game') || '{}'); } catch (e) {}
  $('gStage').innerHTML = `<div class="gwrap gsmall"><h2 class="gq">Join a class game</h2>
    <label class="glab" for="gCode">Code</label><input class="gin" id="gCode" inputmode="numeric" autocomplete="off" maxlength="4" value="">
    <label class="glab" for="gName">Your name</label><input class="gin" id="gName" autocomplete="off" maxlength="20" value="${esc(saved.n || '')}">
    <p class="fb" id="gErr"></p><button class="btn main gfull" id="gJoin">Join</button></div>`;
  $('gCode').focus();
  const go = async () => {
    const code = $('gCode').value.replace(/\D/g, ''), name = clean($('gName').value);
    if (code.length !== 4) { $('gErr').textContent = 'The code is 4 numbers.'; return; }
    if (!name) { $('gErr').textContent = 'Type your name.'; return; }
    try { localStorage.setItem('sirah.game', JSON.stringify({ n: name })); } catch (e) {}
    $('gJoin').disabled = true;
    let R; try { R = await room.join('sirah-' + code); } catch (e) { $('gJoin').disabled = false; $('gErr').textContent = 'That did not work. Try again.'; return; }
    play(R, code, name);
  };
  $('gJoin').onclick = go;
  $('gName').onkeydown = $('gCode').onkeydown = e => { if (e.key === 'Enter') go(); };
  quit = () => hide();
}
function play(R, code, name) {
  let me = null, s = null, pick = null, pickQ = -1, heard = false;
  R.presence({ n: name, a: null }).catch(() => {});
  const wait = setTimeout(() => { if (!heard) $('gStage').innerHTML = `<div class="gwrap gsmall"><h2 class="gq">No game with code ${esc(code)} yet</h2><p class="glead">Check the code with your teacher. This page will join as soon as the game opens.</p></div>`; }, 12000);
  const draw = () => {
    const st = $('gStage');
    if (!s || s.ph === 'lobby') { st.innerHTML = `<div class="gwrap gsmall"><h2 class="gq">You are in, ${esc(name)}</h2><p class="glead">Look at the board. The game starts when your teacher is ready.</p></div>`; return; }
    if (s.ph === 'gone') { st.innerHTML = `<div class="gwrap gsmall"><h2 class="gq">The game has finished</h2></div>`; return; }
    const sc = s.sc && me && Number.isInteger(s.sc[me]) ? s.sc[me] : null;
    if (s.ph === 'end') {
      const all = placed(Object.entries(s.sc || {}).map(([p, v]) => [p, v]).sort((a, b) => b[1] - a[1]));
      const mine = all.find(r => r[1] === me);
      st.innerHTML = `<div class="gwrap gsmall gend"><h2 class="gq">Well done, ${esc(name)}</h2>${mine ? `${mine[0] <= 3 && mine[2] > 0 ? `<p class="gplace">${ord(mine[0])}</p>` : ''}<p class="glead">${pts(mine[2])} out of ${s.n}</p>` : ''}</div>`;
      return;
    }
    const g = { k: s.k === 'p' ? 'p' : 't', q: String(s.q || ''), o: Array.isArray(s.o) ? s.o.slice(0, 4).map(String) : [] };
    if (s.ph === 'q') {
      const mine = pickQ === s.qi ? pick : null;
      st.innerHTML = `<div class="gwrap gsmall"><p class="gnum">Question ${s.qi + 1} of ${s.n}</p><h2 class="gq">${fx(g.q)}</h2>${optsHTML(g, j => j === mine ? 'sel' : '')}
        <p class="fb">${mine !== null ? 'Answer locked in' : ''}</p></div>`;
      st.querySelectorAll('[data-j]').forEach(b => {
        b.disabled = mine !== null;
        b.onclick = () => { pick = +b.dataset.j; pickQ = s.qi; R.presence({ a: { q: s.qi, c: pick } }).catch(() => {}); draw(); };
      });
    } else if (s.ph === 'rev') {
      const mine = pickQ === s.qi ? pick : null, ok = mine !== null && mine === s.r;
      st.innerHTML = `<div class="gwrap gsmall"><p class="gnum">Question ${s.qi + 1} of ${s.n}</p><h2 class="gq ${ok ? 'gok' : ''}">${mine === null ? 'No answer this time' : ok ? 'Right!' : 'Not this time'}</h2>
        ${optsHTML(g, j => j === s.r ? 'right' : j === mine ? 'wrong' : '', j => j === s.r ? TICK : j === mine ? CROSS : '')}
        ${sc !== null ? `<p class="gscore">${pts(sc)}</p>` : ''}</div>`;
      st.querySelectorAll('[data-j]').forEach(b => b.disabled = true);
    }
  };
  /* only the teacher's page may send the game; follow it */
  const off = R.on('game', m => {
    const d = m.data; if (!d || d.code !== code) return;
    heard = true; clearTimeout(wait);
    const key = s ? s.ph + s.qi : '';
    s = d;
    if (s.ph + s.qi !== key || s.ph === 'rev' || s.ph === 'end') draw();
  });
  const offP = R.onPeers(ch => { const mine = ch.peers.find(p => p.sameTab); if (mine) me = mine.peer; });
  quit = () => { clearTimeout(wait); off(); offP(); R.leave().catch(() => {}); quit = () => hide(); hide(); };
  draw();
}

/* ---------- the two ways in ---------- */
const foot = document.querySelector('.foot');
const jb = document.createElement('button');
jb.className = 'link'; jb.id = 'joinBtn'; jb.textContent = 'Join a class game';
foot.insertBefore(jb, foot.firstChild);
jb.onclick = join;
const addHost = id => {
  document.querySelector('.ghost')?.remove();
  if (!editor || !id) return;
  const C = COURSE.find(c => c.id === id);
  if (!C || !(C.lessons || []).length || !questions(id).length) return;
  const b = document.createElement('button');
  b.className = 'cbtn ghost'; b.textContent = 'Play this chapter as a class';
  b.onclick = () => host(id);
  $('lists').appendChild(b);
};
document.addEventListener('sirah:home', e => addHost(e.detail));
const m = location.hash.match(/^#c-(c\d+)$/); if (m) addHost(m[1]);
})();
