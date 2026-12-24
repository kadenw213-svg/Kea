// The staff page (packs/work/main/staff): what someone without Kea uses on their phone. It can do three things: show
// their own shifts (and the schedule, when the organization shows it), clock in and out, and ask for time off.
// It talks only to its own address (./_/... for signing in, ./api/... for the rest). While the manager's computer is
// off, the same calls are answered from the saved copy and what is sent waits for it; the page says so in plain words.
(function () {
  'use strict';
  var app = document.getElementById('app');
  var KEY = 'kea-work-link';
  var state = null, me = null, note = null;

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] === true) n.setAttribute(k, '');
      else if (attrs[k] != null && attrs[k] !== false) n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function call(method, path, body) {
    return fetch(path, { method: method, credentials: 'same-origin', headers: method === 'POST' ? { 'content-type': 'application/json', 'x-kea-work': '1' } : {}, body: method === 'POST' ? JSON.stringify(body || {}) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; }); })
      .catch(function () { return { status: 0, body: { error: 'No connection. Check your phone’s internet and try again.' } }; });
  }
  var day = function (iso, tz) { return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz || undefined }); };
  var time = function (iso, tz) { return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz || undefined }); };
  var today = function () { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  // The personal link's key comes in the address after # (never sent to any server by the browser). It is kept on this
  // phone so the PIN is all that's asked next time, and taken out of the address bar.
  (function takeKey() {
    var m = /[#&]k=([A-Za-z0-9_-]{20,80})/.exec(location.hash);
    if (m) { try { localStorage.setItem(KEY, m[1]); } catch (e) {} history.replaceState(null, '', location.pathname); }
  })();
  var linkKey = function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } };

  function start() {
    call('GET', '_/state').then(function (r) {
      if (r.status !== 200) return show([el('div', { class: 'card narrow' }, [el('p', { text: r.body.error || 'This page isn’t available right now.' })])]);
      state = r.body;
      document.title = state.org.name;
      if (!state.signedIn) return signIn();
      load();
    });
  }
  function show(nodes) { app.replaceChildren.apply(app, nodes); }

  function signIn(error) {
    var key = linkKey();
    if (!key) return show([el('div', { class: 'card narrow' }, [el('h1', { text: state.org.name }), el('p', { class: 'quiet', text: 'Open the personal link your manager gave you. It signs this phone in.' })])]);
    var pin = el('input', { class: 'pin', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '8', 'aria-label': 'PIN', autofocus: true });
    var go = el('button', { class: 'primary', text: 'Sign in' });
    var msg = el('p', { class: 'msg bad', text: error || '' });
    var send = function () {
      if (!/^\d{4,8}$/.test(pin.value)) { msg.textContent = 'Type the PIN your manager gave you.'; return; }
      go.disabled = true;
      call('POST', '_/signin', { key: key, pin: pin.value }).then(function (r) {
        if (r.status === 200) { state.signedIn = true; return load(); }
        go.disabled = false; pin.value = ''; msg.textContent = r.body.error || 'That didn’t work. Try again.';
      });
    };
    pin.addEventListener('keydown', function (e) { if (e.key === 'Enter') send(); });
    go.addEventListener('click', send);
    show([el('div', { class: 'card narrow' }, [el('h1', { text: state.org.name }), el('label', { text: 'Your PIN' }), pin, msg, el('div', { class: 'actions' }, [go])])]);
    pin.focus();
  }

  function load() {
    call('GET', 'api/me').then(function (r) {
      if (r.status === 401) { state.signedIn = false; return signIn(); }
      if (r.status !== 200) return show([header(), el('div', { class: 'offline' }, [el('strong', { text: r.body.offline ? 'Your manager’s computer is offline.' : 'Something isn’t right.' }), r.body.error || ''])]);
      me = r.body;
      render();
    });
  }
  function header() {
    return el('header', {}, [el('h1', { text: (me && me.org.name) || state.org.name }), el('span', { class: 'who' }, [(me && me.me.name) || (state.me && state.me.name) || '', ' · ', el('button', { class: 'link', text: 'Sign out', onclick: function () { call('POST', '_/signout').then(function () { state.signedIn = false; me = null; signIn(); }); } })])]);
  }
  var QUEUED = { punch: function (q) { return q.body.type === 'in' ? 'Clock in' : 'Clock out'; }, 'time-off': function (q) { return 'Time off, ' + q.body.startDate + (q.body.endDate && q.body.endDate !== q.body.startDate ? ' to ' + q.body.endDate : ''); }, availability: function () { return 'Availability'; } };

  function render() {
    var tz = me.org.tz, offline = me.online === false;
    var parts = [header()];
    if (offline) parts.push(el('div', { class: 'offline' }, [el('strong', { text: 'Your manager’s computer is offline.' }), 'This is the schedule as of ' + day(new Date(me.savedAt).toISOString(), tz) + ', ' + time(new Date(me.savedAt).toISOString(), tz) + '. What you send here is saved and reaches your manager when their computer is back on.']));
    var grid = el('div', { class: 'grid' });

    // The clock.
    if (me.me.canClock) {
      var btn = el('button', { class: 'primary big', text: me.me.clockedIn ? 'Clock out' : 'Clock in' });
      btn.addEventListener('click', function () {
        btn.disabled = true;
        call('POST', 'api/clock', { type: me.me.clockedIn ? 'out' : 'in' }).then(function (r) {
          note = r.status === 200 ? { ok: true, text: r.body.message || (me.me.clockedIn ? 'Clocked out.' : r.body.late ? 'Clocked in, ' + r.body.minutesLate + ' minutes late.' : 'Clocked in.') } : { ok: false, text: r.body.error || 'That didn’t work. Try again.' };
          load();
        });
      });
      grid.appendChild(el('section', { class: 'card' }, [el('h2', { text: 'Time clock' }), el('p', { class: 'state', text: me.me.clockedIn ? 'You’re clocked in.' : 'You’re clocked out.' }), btn, note ? el('p', { class: 'msg ' + (note.ok ? 'ok' : 'bad'), text: note.text }) : null]));
      note = null;
    }

    // My shifts.
    var mine = me.me.shifts || [];
    grid.appendChild(el('section', { class: 'card' }, [el('h2', { text: 'Your shifts' }), mine.length ? el('ul', {}, mine.map(function (s) { return el('li', {}, [el('span', { class: 'when', text: day(s.start, tz) + ', ' + time(s.start, tz) + ' to ' + time(s.end, tz) }), el('span', { class: 'what', text: s.position || '' })]); })) : el('p', { class: 'quiet', text: 'No shifts coming up.' })]));

    // Waiting to be sent (while the manager's computer is off).
    if ((me.queued || []).length) grid.appendChild(el('section', { class: 'card' }, [el('h2', { text: 'Waiting for your manager’s computer' }), el('ul', {}, me.queued.map(function (q) { return el('li', {}, [el('span', { text: (QUEUED[q.kind] || function () { return 'Saved'; })(q) }), el('span', { class: 'what', text: day(new Date(q.at).toISOString(), tz) + ', ' + time(new Date(q.at).toISOString(), tz) })]); }))]));

    // Time off.
    if ((me.timeOffKinds || []).length) {
      var kind = el('select', { 'aria-label': 'Kind' }, me.timeOffKinds.map(function (k) { return el('option', { value: k, text: k.charAt(0).toUpperCase() + k.slice(1) }); }));
      var from = el('input', { type: 'date', min: today(), value: today() }), to = el('input', { type: 'date', min: today(), value: today() });
      from.addEventListener('change', function () { if (to.value < from.value) to.value = from.value; });
      var msg = el('p', { class: 'msg' });
      var ask = el('button', { text: 'Ask for time off' });
      ask.addEventListener('click', function () {
        ask.disabled = true;
        call('POST', 'api/time-off', { kind: kind.value, startDate: from.value, endDate: to.value }).then(function (r) {
          ask.disabled = false;
          msg.className = 'msg ' + (r.status === 200 ? 'ok' : 'bad');
          msg.textContent = r.status === 200 ? r.body.message || 'Sent. Your manager decides.' : r.body.error || 'That didn’t work. Try again.';
          if (r.status === 200 && r.body.online === false) load();
        });
      });
      var asked = (me.timeOff || []).length ? el('ul', {}, me.timeOff.map(function (t) { return el('li', {}, [el('span', { text: t.startDate + (t.endDate !== t.startDate ? ' to ' + t.endDate : '') }), el('span', { class: 'what', text: t.status === 'pending' ? 'Waiting' : t.status.charAt(0).toUpperCase() + t.status.slice(1) })]); })) : null;
      grid.appendChild(el('section', { class: 'card' }, [el('h2', { text: 'Time off' }), asked, el('label', { text: 'Kind' }), kind, el('div', { class: 'row' }, [el('div', {}, [el('label', { text: 'First day' }), from]), el('div', {}, [el('label', { text: 'Last day' }), to])]), msg, el('div', { class: 'actions' }, [ask])]));
    }

    // Everyone's schedule, when the organization shows it.
    var all = me.schedule || [];
    if (all.length) grid.appendChild(el('section', { class: 'card wide' }, [el('h2', { text: 'Schedule' }), el('ul', {}, all.map(function (s) { return el('li', {}, [el('span', { class: 'when', text: day(s.start, tz) + ', ' + time(s.start, tz) + ' to ' + time(s.end, tz) }), el('span', { class: 'what', text: (s.name ? s.name + ' · ' : '') + (s.position || '') })]); }))]));

    parts.push(grid);
    show(parts);
  }

  start();
})();
