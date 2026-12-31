// Einladungen und angemeldete Geräte. Kennt nur SQL, nichts von Cloudflare: So prüft tests/zugang.test.mjs dieselben Regeln in Node.
// Von einem Gerät steht hier nur der Hash einer Zufallskennung und ein auf rund einen Monat genauer Tag – keine IP-Adresse,
// kein Ort, kein Browser. Alle Methoden laufen ohne await durch, zwei Geräte können sich also nicht überholen.

const DAY_MS = 86400000;
/** So lange bleibt ein Gerät ohne Besuch angemeldet (Browser halten Cookies höchstens 400 Tage) */
export const DEVICE_DAYS = 400;
/** Beim Besuch eines Geräts höchstens so oft den Tag erneuern: So entsteht kein Nutzungsprofil */
const RENEW_DAYS = 30;
/** Abgelaufene Einladungen verschwinden nach dieser Zeit samt Namen */
const KEEP_EXPIRED_DAYS = 30;
/** Anmeldung in der Verwaltung */
export const ADMIN_DAYS = 7;

const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' });
/** Tag in Deutschland als JJJJ-MM-TT */
export const dayOf = (ms) => berlin.format(ms);

export class InviteStore {
  constructor(sql, now = Date.now) {
    this.sql = sql;
    this.now = now;
    sql(`CREATE TABLE IF NOT EXISTS einladung (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      bis TEXT, geraete INTEGER, gesperrt INTEGER NOT NULL DEFAULT 0, angelegt TEXT NOT NULL)`);
    sql('CREATE TABLE IF NOT EXISTS geraet (hash TEXT PRIMARY KEY, einladung INTEGER NOT NULL, gesehen TEXT NOT NULL)');
    sql('CREATE INDEX IF NOT EXISTS geraet_einladung ON geraet (einladung)');
    sql('CREATE TABLE IF NOT EXISTS verwaltung (hash TEXT PRIMARY KEY, bis TEXT NOT NULL)');
  }

  day(offset = 0) { return dayOf(this.now() + offset * DAY_MS); }

  /** Altes entfernen: lange nicht genutzte Geräte, abgelaufene Einladungen, alte Anmeldungen der Verwaltung */
  sweep() {
    this.sql('DELETE FROM einladung WHERE bis < ?', this.day(-KEEP_EXPIRED_DAYS));
    this.sql('DELETE FROM geraet WHERE gesehen < ? OR einladung NOT IN (SELECT id FROM einladung)', this.day(-DEVICE_DAYS));
    this.sql('DELETE FROM verwaltung WHERE bis < ?', this.day());
  }

  /** Warum eine Einladung nicht gilt, sonst null */
  problem(inv) {
    if (!inv) return 'unbekannt';
    if (inv.gesperrt) return 'gesperrt';
    return inv.bis && inv.bis < this.day() ? 'abgelaufen' : null;
  }

  /** Darf dieses Gerät die App laden? renew: Cookie erneuern */
  check(hash) {
    const [d] = this.sql('SELECT e.*, g.gesehen FROM geraet g JOIN einladung e ON e.id = g.einladung WHERE g.hash = ?', hash);
    if (this.problem(d) || d.gesehen < this.day(-DEVICE_DAYS)) return { ok: false };
    const renew = d.gesehen <= this.day(-RENEW_DAYS);
    if (renew) this.sql('UPDATE geraet SET gesehen = ? WHERE hash = ?', this.day(), hash);
    return { ok: true, renew };
  }

  /** Code einlösen: meldet das Gerät hash an; war es mit dem Hash old schon angemeldet, zählt es nicht doppelt */
  redeem(code, hash, old) {
    this.sweep();
    const [inv] = this.sql('SELECT * FROM einladung WHERE code = ?', code);
    const problem = this.problem(inv);
    if (problem) return { ok: false, grund: problem };
    const [{ n }] = this.sql('SELECT COUNT(*) AS n FROM geraet WHERE einladung = ? AND hash <> ?', inv.id, old ?? '');
    if (inv.geraete != null && n >= inv.geraete) return { ok: false, grund: 'voll' };
    if (old) this.signOut(old);
    this.sql('INSERT INTO geraet (hash, einladung, gesehen) VALUES (?, ?, ?)', hash, inv.id, this.day());
    return { ok: true };
  }

  signOut(hash) { this.sql('DELETE FROM geraet WHERE hash = ?', hash); }

  // ---------------- Verwaltung ----------------

  adminSignIn(hash) { this.sweep(); this.sql('INSERT INTO verwaltung (hash, bis) VALUES (?, ?)', hash, this.day(ADMIN_DAYS)); }
  adminSignOut(hash) { this.sql('DELETE FROM verwaltung WHERE hash = ?', hash); }
  isAdmin(hash) { return this.sql('SELECT 1 FROM verwaltung WHERE hash = ? AND bis >= ?', hash, this.day()).length > 0; }

  list() {
    this.sweep();
    return this.sql(`SELECT e.*, (SELECT COUNT(*) FROM geraet g WHERE g.einladung = e.id) AS angemeldet FROM einladung e ORDER BY e.id DESC`)
      .map((e) => ({ id: e.id, code: e.code, name: e.name, bis: e.bis, geraete: e.geraete, angemeldet: e.angemeldet, stand: this.problem(e) ?? 'gültig' }));
  }

  create({ code, name, bis, geraete }) {
    this.sql('INSERT INTO einladung (code, name, bis, geraete, angelegt) VALUES (?, ?, ?, ?, ?)', code, name, bis, geraete, this.day());
  }

  setLocked(id, locked) { this.sql('UPDATE einladung SET gesperrt = ? WHERE id = ?', locked ? 1 : 0, id); }
  signOutAll(id) { this.sql('DELETE FROM geraet WHERE einladung = ?', id); }
  remove(id) { this.signOutAll(id); this.sql('DELETE FROM einladung WHERE id = ?', id); }
}
