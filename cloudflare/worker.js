// Einstieg für Cloudflare: verbindet die Anfragen (router.js) mit der Datenbank der Einladungen (einladungen.js) und dem
// Vorrat an Wetterdaten für Berlin (vorrat.js), den ein Zeitplan füllt (wrangler.jsonc: crons).
import { DurableObject } from 'cloudflare:workers';
import { InviteStore } from './einladungen.js';
import { handle } from './router.js';
import { PARTS, packOf, refill } from './vorrat.js';

export class Einladungen extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new InviteStore((q, ...args) => ctx.storage.sql.exec(q, ...args).toArray());
  }

  call(method, ...args) { return this.store[method](...args); }
}

/** Die Teile des Vorrats als fertiger Text: Name -> JSON */
export class Vorrat extends DurableObject {
  put(name, text) { return this.ctx.storage.put(name, text); }
  async pack() { return packOf(await this.ctx.storage.get(PARTS)); }
}

/** „eu“: Die Daten liegen in der EU. „wrangler dev“ kennt das nicht, dafür LOKAL=1 in cloudflare/.dev.vars */
function open(env, ns) {
  const eu = env.LOKAL ? ns : ns.jurisdiction('eu');
  return eu.get(eu.idFromName('alle'));
}

export default {
  fetch(req, env) {
    const store = open(env, env.EINLADUNGEN);
    return handle(req, { assets: env.ASSETS, adminKey: env.ADMIN_KEY, fetch: (...a) => fetch(...a), call: (...a) => store.call(...a), pack: () => open(env, env.VORRAT).pack() });
  },

  async scheduled(event, env) {
    const store = open(env, env.VORRAT);
    const errors = await refill({ now: event.scheduledTime, fetch: (...a) => fetch(...a), put: (name, text) => store.put(name, text) });
    if (errors.length) console.warn(errors.join(' | ')); // sichtbar mit „wrangler tail“
  },
};
