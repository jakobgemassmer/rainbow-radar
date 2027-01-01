// Verwaltung der Einladungen (/verwaltung). Die Seite selbst enthält keine Daten; die kommen erst nach der Anmeldung.
const $ = (id) => document.getElementById(id);
const login = $('login'), admin = $('admin'), create = $('create'), list = $('list'), msg = $('msg');
const PRESETS = { privat: { months: null, devices: 3 }, bewerbung: { months: 3, devices: null } };

const say = (text) => { msg.textContent = text; msg.hidden = !text; };
const showLogin = (on) => { login.hidden = !on; admin.hidden = on; };
const day = (iso) => iso.split('-').reverse().join('.');
const linkFor = (code) => `${location.origin}/#code=${code.match(/.{4}/g).join('-')}`;

async function post(action, data = {}) {
  const res = await fetch(`/verwaltung/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  if (res.status === 403 && action !== 'anmelden') showLogin(true);
  return { ok: res.ok, status: res.status, ...(await res.json()) };
}

function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function button(text, run, className = '') {
  const b = el('button', { type: 'button', className, textContent: text });
  b.addEventListener('click', () => guard(() => run(b)));
  return b;
}

/** Aktion ausführen und Fehler zeigen statt verschlucken */
async function guard(run) {
  say('');
  try { await run(); } catch { say('Das hat nicht geklappt. Bitte prüfe die Verbindung und versuche es noch einmal.'); }
}

async function change(action, id) {
  const r = await post(action, { id });
  if (!r.ok && r.status !== 403) throw new Error(action);
  await load();
}

async function copy(code, b) {
  const link = linkFor(code);
  try {
    await navigator.clipboard.writeText(link);
    b.textContent = 'Kopiert';
    setTimeout(() => { b.textContent = 'Link kopieren'; }, 2000);
  } catch { prompt('Link zum Kopieren:', link); }
}

function card(inv) {
  const valid = inv.stand === 'gültig';
  const facts = [valid ? 'Gültig' : inv.stand === 'abgelaufen' ? 'Abgelaufen' : 'Gesperrt', inv.bis ? `bis ${day(inv.bis)}` : 'ohne Ablauf',
    inv.geraete ? `${inv.angemeldet} von ${inv.geraete} Geräten` : `${inv.angemeldet} ${inv.angemeldet === 1 ? 'Gerät' : 'Geräte'}`];
  return el('section', { className: `card invite${valid ? '' : ' off'}` },
    el('h3', { textContent: inv.name }), el('p', { textContent: facts.join(' · ') }),
    el('div', { className: 'btns' },
      ...(valid ? [button('Link kopieren', (b) => copy(inv.code, b))] : []),
      ...(inv.stand === 'gesperrt' ? [button('Freigeben', () => change('freigeben', inv.id))] : [button('Sperren', () => change('sperren', inv.id))]),
      ...(inv.angemeldet ? [button('Geräte abmelden', () => confirm(`Alle Geräte von „${inv.name}“ abmelden? Sie brauchen den Link dann erneut.`) && change('geraete-abmelden', inv.id))] : []),
      button('Löschen', () => confirm(`Einladung „${inv.name}“ löschen? Ihre Geräte verlieren den Zugang.`) && change('loeschen', inv.id), 'danger')));
}

async function load() {
  const res = await fetch('/verwaltung/liste');
  if (res.status === 403) { showLogin(true); return; }
  if (!res.ok) throw new Error('Liste');
  const invites = await res.json();
  showLogin(false);
  list.replaceChildren(...(invites.length ? invites.map(card) : [el('p', { className: 'card', textContent: 'Noch keine Einladungen. Leg zuerst eine für dich selbst an.' })]));
}

function preset() {
  const { months, devices } = PRESETS[create.elements.art.value];
  const d = new Date();
  if (months) d.setMonth(d.getMonth() + months);
  create.elements.bis.value = months ? d.toLocaleDateString('sv-SE') : '';
  create.elements.geraete.value = devices ?? '';
}

login.addEventListener('submit', (e) => {
  e.preventDefault();
  guard(async () => {
    const r = await post('anmelden', { schluessel: login.elements.schluessel.value });
    if (r.ok) { login.reset(); await load(); return; }
    say(r.status === 503 ? 'Die Verwaltung ist noch nicht eingerichtet: ADMIN_KEY fehlt oder hat weniger als 20 Zeichen.' : 'Der Schlüssel stimmt nicht.');
  });
});
create.elements.art.addEventListener('change', preset);
create.addEventListener('submit', (e) => {
  e.preventDefault();
  guard(async () => {
    const { name, bis, geraete } = create.elements;
    const r = await post('anlegen', { name: name.value, bis: bis.value || null, geraete: geraete.value ? Number(geraete.value) : null });
    if (!r.ok) { if (r.status !== 403) say('Bitte prüfe die Angaben.'); return; }
    name.value = '';
    await load();
  });
});
$('logout').addEventListener('click', () => guard(async () => { await post('abmelden'); showLogin(true); }));

preset();
guard(load);
