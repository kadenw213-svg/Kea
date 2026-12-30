const q = new URLSearchParams(location.search);
const titles = { purchase: 'Allow this purchase?', message: 'Allow this message?', delete: 'Allow this delete?' };
document.getElementById('title').textContent = titles[q.get('kind')] || 'Allow this?';
document.getElementById('message').textContent = (q.get('message') || '').replace(/\nAllow it\?$/, '');
document.getElementById('yes').addEventListener('click', () => window.kea.answer(true));
document.getElementById('no').addEventListener('click', () => window.kea.answer(false));
document.getElementById('no').focus();
window.addEventListener('keydown', (e) => e.key === 'Escape' && window.kea.answer(false));
