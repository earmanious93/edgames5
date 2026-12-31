/* Live class sessions. Answers travel over Supabase Realtime Broadcast and are never written to a database. */
(() => {
  const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';
  const cfg = window.LIVE_CONFIG || {};
  const KEY = 'live-student';
  const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { return null; } };
  const write = () => { try { me ? sessionStorage.setItem(KEY, JSON.stringify(me)) : sessionStorage.removeItem(KEY); } catch (e) {} };

  const sdk = () => window.supabase ? Promise.resolve() : new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = SDK; s.onload = ok; s.onerror = no; document.head.append(s);
  });
  window.liveClient = async () => { await sdk(); return window.supabase.createClient(cfg.url, cfg.key); };
  if (!cfg.url || !cfg.key || document.body.dataset.teacher) return;

  let me = read(), channel = null, teacherHere = false, lastClick = null;
  const title = () => (document.getElementById('ttl') || {}).textContent || '';
  const levelCount = () => { try { return JSON.parse(document.getElementById('game').textContent).levels.length; } catch (e) { return 0; } };
  const send = () => { if (channel && me) channel.send({ type: 'broadcast', event: 'progress', payload: me }); };
  const game = () => me.games[title()] || (me.games[title()] = { level: 0, levels: levelCount(), stars: {}, right: 0, wrong: 0, answers: [] });
  const changed = () => { me.at = Date.now(); write(); send(); };

  // What did the student just answer? Read it from the screen at the moment the game checks it.
  function picked() {
    const app = document.getElementById('app'), q = s => app.querySelector(s), all = s => [...app.querySelectorAll(s)];
    if (q('input')) return q('input').value;
    if (q('.slots')) return all('.slots button').map(b => b.textContent.replace(/^\d+\.\s*/, '')).join(' → ');
    if (q('.cutnum')) return q('.cutnum').textContent;
    const sel = all('.plot button.sel, .nline button.sel, .area button.sel');
    if (sel.length) return sel[sel.length - 1].getAttribute('aria-label');
    const bar = all('.bar button');
    if (bar.length) return `${bar.filter(b => b.classList.contains('sel')).length} of ${bar.length} parts`;
    return lastClick ? lastClick.textContent.replace(/^[✓✗]\s*/, '') : '';
  }
  document.addEventListener('click', e => { const b = e.target.closest('#app button'); if (b) lastClick = b; }, true);

  window.liveLevel = i => { if (!me) return; game().level = i + 1; changed(); };
  window.liveAnswer = (ok, it, answer) => {
    if (!me) return;
    const g = game(); ok ? g.right++ : g.wrong++;
    g.answers.push({ q: String(it.q || it.text || '').slice(0, 160), a: String(answer ?? picked()).slice(0, 200), ok: !!ok, level: g.level });
    g.answers = g.answers.slice(-30);
    // Keep the whole message small: only the three most recently played games keep their answer list.
    const names = Object.keys(me.games).filter(n => n !== title());
    names.slice(0, Math.max(0, names.length - 2)).forEach(n => { me.games[n].answers = []; });
    changed();
  };
  window.liveDone = (i, right, total) => {
    if (!me) return;
    const p = total ? right / total : 1;
    game().stars[i + 1] = Math.max(game().stars[i + 1] || 0, p >= .9 ? 3 : p >= .7 ? 2 : 1); changed();
  };

  /* ---------- small class bar, bottom of every page ---------- */
  const box = document.createElement('div');
  box.style.cssText = 'position:sticky;bottom:0;z-index:50;background:#fff;color:#1c223d;border-top:2px solid #38488a;padding:10px 14px;font:600 16px system-ui,sans-serif;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center';
  document.body.append(box);
  const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const field = 'font:inherit;min-height:40px;padding:4px 10px;border:2px solid #aab2cf;border-radius:10px;background:#fff;color:inherit';
  const button = (text, fn) => { const b = el('button', { type: 'button', textContent: text, onclick: fn }); b.style.cssText = field + ';cursor:pointer'; return b; };

  function draw(message) {
    if (me) {
      const status = teacherHere ? '' : ' (waiting for teacher)';
      box.replaceChildren(el('span', { textContent: `Class ${me.code}: ${me.name}${status}. Your teacher can see your answers.` }), button('Leave class', () => leave()));
    } else box.replaceChildren(button('Join a class', form), ...(message ? [el('span', { textContent: message })] : []));
  }
  function form() {
    const f = el('form'), code = el('input', { placeholder: 'Class code', maxLength: 6, required: true }), name = el('input', { placeholder: 'Nickname', maxLength: 20, required: true });
    f.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center';
    code.style.cssText = name.style.cssText = field; code.style.textTransform = 'uppercase';
    code.setAttribute('aria-label', 'Class code'); name.setAttribute('aria-label', 'Nickname');
    const go = button('Join'); go.type = 'submit';
    f.append(code, name, go, button('Cancel', () => draw()), el('span', { textContent: "Don't use your full name." }));
    f.onsubmit = e => {
      e.preventDefault();
      const c = code.value.trim().toUpperCase(), n = name.value.trim();
      if (!c || !n) return;
      me = { id: Math.random().toString(36).slice(2, 10), code: c, name: n, games: {}, at: Date.now() };
      write(); connect(true);
    };
    box.replaceChildren(f); code.focus();
  }
  function leave(message) {
    if (channel) channel.unsubscribe();
    channel = null; me = null; teacherHere = false; write(); draw(message);
  }
  async function connect(joining) {
    draw();
    let client;
    try { client = await window.liveClient(); } catch (e) { return leave('Could not connect. Try again.'); }
    if (!me) return;
    if (!me.checked) { // Send nothing until the database says an approved teacher opened this class.
      const who = me, { data, error } = await client.rpc('class_open', { class_code: who.code });
      if (me !== who) return;
      if (error) return leave('Could not connect. Try again.');
      if (!data) return leave('No teacher is running that code. Check it and try again.');
      me.checked = true; write();
    }
    const ch = channel = client.channel('class:' + me.code, { config: { presence: { key: me.id } } });
    ch.on('presence', { event: 'sync' }, () => {
      const here = Object.values(ch.presenceState()).flat().some(p => p.role === 'teacher');
      const arrived = here && !teacherHere; teacherHere = here; draw(); if (arrived) send();
    })
      .on('broadcast', { event: 'hello' }, () => send())
      .on('broadcast', { event: 'end' }, () => leave('The class session has ended.'))
      .subscribe(async status => { if (status === 'SUBSCRIBED') { await ch.track({ role: 'student' }); send(); } });
    if (joining) setTimeout(() => { if (channel === ch && !teacherHere) leave('No teacher is running that code. Check it and try again.'); }, 6000);
  }
  me ? connect(false) : draw();
})();
