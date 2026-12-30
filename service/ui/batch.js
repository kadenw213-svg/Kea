const q = new URLSearchParams(location.search);
let items = [];
try {
  items = JSON.parse(q.get('items') || '[]');
} catch {}
document.getElementById('title').textContent = items.length === 1 ? 'Send this?' : `Send these ${items.length}?`;
const list = document.getElementById('list');
const ticks = items.map((it, i) => {
  const li = document.createElement('li');
  const tick = document.createElement('input');
  tick.type = 'checkbox';
  tick.checked = true;
  tick.id = `t${i}`;
  const body = document.createElement('label');
  body.htmlFor = tick.id;
  body.className = 'grow';
  const where = document.createElement('span');
  where.className = 'who';
  where.textContent = it.heading;
  const text = document.createElement('span');
  text.className = 'draft';
  text.textContent = it.text;
  body.append(where, text);
  li.append(tick, body);
  list.append(li);
  return tick;
});
const send = document.getElementById('send');
const count = () => {
  const n = ticks.filter((t) => t.checked).length;
  send.disabled = !n;
  send.textContent = items.length === 1 ? 'Send' : n === items.length ? `Send all ${n}` : `Send ${n} of ${items.length}`;
};
for (const t of ticks) t.addEventListener('change', count);
count();
send.addEventListener('click', () => window.kea.answer(ticks.map((t) => t.checked)));
document.getElementById('none').addEventListener('click', () => window.kea.answer(ticks.map(() => false)));
document.getElementById('none').focus();
window.addEventListener('keydown', (e) => e.key === 'Escape' && window.kea.answer(ticks.map(() => false)));
