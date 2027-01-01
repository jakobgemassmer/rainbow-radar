// Startseite: Einladungscode einlösen. Ein Einladungslink (/#code=…) füllt das Feld nur aus; angemeldet wird erst mit dem Knopf.
// So verbrauchen Programme, die Links in E-Mails vorab öffnen, kein Gerät.
const form = document.getElementById('form'), input = document.getElementById('code'), msg = document.getElementById('msg');
const REASONS = {
  unbekannt: 'Diesen Code gibt es nicht. Bitte prüfe die Eingabe.',
  abgelaufen: 'Diese Einladung ist abgelaufen.',
  gesperrt: 'Diese Einladung gilt nicht mehr.',
  voll: 'Mit dieser Einladung sind schon alle erlaubten Geräte angemeldet.',
};

/** Code aus einem ganzen Link oder einer Eingabe */
const codeIn = (text) => text.split('code=').pop().trim();
const fromLink = () => { if (location.hash.startsWith('#code=')) input.value = codeIn(location.hash); };
const say = (text) => { msg.textContent = text; msg.hidden = !text; };

fromLink();
window.addEventListener('hashchange', fromLink);
// Die App darf sich nach einer neuen Sperre wieder neu laden (js/app-update.js)
try { sessionStorage.removeItem('rr:update-reload'); } catch { /* gesperrt */ }

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = form.querySelector('button');
  say('');
  button.disabled = true;
  try {
    const res = await fetch('/zugang/einloesen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: codeIn(input.value) }) });
    const data = await res.json();
    if (data.ok) {
      history.replaceState(null, '', '/'); // der Code bleibt nicht in der Adresszeile
      location.reload();
      return;
    }
    say(REASONS[data.grund] || 'Das hat nicht geklappt. Bitte versuche es noch einmal.');
  } catch { say('Keine Verbindung. Bitte versuche es noch einmal.'); }
  button.disabled = false;
});
