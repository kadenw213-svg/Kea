const q = new URLSearchParams(location.search);
document.getElementById('site').textContent = q.get('site') || 'this site';
if (q.get('note')) {
  const n = document.getElementById('note');
  n.textContent = q.get('note');
  n.hidden = false;
}
const user = document.getElementById('username');
const pass = document.getElementById('password');
user.focus();
document.getElementById('form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!user.value.trim()) return user.focus();
  if (!pass.value) return pass.focus();
  window.kea.answer({ username: user.value.trim(), password: pass.value });
});
document.getElementById('self').addEventListener('click', () => window.kea.answer({ self: true }));
document.getElementById('cancel').addEventListener('click', () => window.kea.answer(null));
window.addEventListener('keydown', (e) => e.key === 'Escape' && window.kea.answer(null));
