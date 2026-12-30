const q = new URLSearchParams(location.search);
document.getElementById('what').textContent = q.get('what') || 'key';
document.getElementById('label').textContent = q.get('what') || 'Key';
document.getElementById('help').textContent = q.get('help') || '';
const key = document.getElementById('key');
key.focus();
document.getElementById('form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!key.value.trim()) return key.focus();
  window.kea.answer(key.value.trim());
});
document.getElementById('cancel').addEventListener('click', () => window.kea.answer(null));
window.addEventListener('keydown', (e) => e.key === 'Escape' && window.kea.answer(null));
