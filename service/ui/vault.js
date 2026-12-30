const list = document.getElementById('list');
async function draw() {
  const items = await window.kea.vaultList();
  list.textContent = '';
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'None yet. Kea asks for a sign-in the first time Claude needs one.';
    return list.append(li);
  }
  for (const it of items) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'grow';
    name.textContent = it.site;
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = it.username;
    const rm = document.createElement('button');
    rm.textContent = 'Remove';
    rm.addEventListener('click', async () => {
      await window.kea.vaultRemove(it.site, it.username);
      draw();
    });
    li.append(name, who, rm);
    list.append(li);
  }
}
draw();
