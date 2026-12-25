// The voice button's page (chip.cjs) in a window Kea opened: a click goes to Kea, and Kea says how the button looks.
// The page itself runs no script.
const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', () => {
  const button = document.getElementById('v');
  if (!button) return;
  button.addEventListener('click', () => ipcRenderer.send('voiceChip:toggle'));
  ipcRenderer.on('voiceChip:state', (_e, s) => {
    document.body.dataset.look = String((s && s.look) || 'off');
    button.title = String((s && s.title) || '');
    button.setAttribute('aria-pressed', s && s.on ? 'true' : 'false');
  });
  ipcRenderer.send('voiceChip:hello');
});
