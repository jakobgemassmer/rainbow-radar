// Einstieg für Cloudflare: verbindet die Anfragen (router.js) mit der Datenbank der Einladungen (einladungen.js) und dem
// Vorrat an Wetterdaten für Berlin (vorrat.js), den ein Zeitplan füllt (wrangler.jsonc: crons).
import { DurableObject } from 'cloudflare:workers';
import { InviteStore } from './einladungen.js';
import { handle } from './router.js';
import { refillEurope } from './europa.js';
import { PARTS, packOf, refill } from './vorrat.js';

export class Einladungen extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new InviteStore((q, ...args) => ctx.storage.sql.exec(q, ...args).toArray());
  }

  call(method, ...args) { return this.store[method](...args); }
}

const TILE = 'kachel/';
/** Die Teile des Vorrats als fertiger Text: Name -> JSON; dazu die Kacheln für Europa (europa.js): 'kachel/<Bild>/z/x/y' -> PNG */
export class Vorrat extends DurableObject {
  put(name, text) { return this.ctx.storage.put(name, text); }
  async images() { return (await this.ctx.storage.get('bilder')) ?? []; }
  tile(key) { return this.ctx.storage.get(TILE + key); }
  async putImage(id, tiles, keep) {
    const have = await this.images();
    await this.ctx.storage.put(Object.fromEntries(tiles.map(([t, png]) => [`${TILE}${id}/${t}`, png])));
    await this.ctx.storage.put('bilder', [...have.filter((i) => i !== id && keep.includes(i)), id]);
    for (const old of have.filter((i) => !keep.includes(i))) await this.ctx.storage.delete([...(await this.ctx.storage.list({ prefix: `${TILE}${old}/` })).keys()]);
  }

  async pack() { return packOf(await this.ctx.storage.get(PARTS)); }
}

/** „eu“: Die Daten liegen in der EU. „wrangler dev“ kennt das nicht, dafür LOKAL=1 in cloudflare/.dev.vars */
function open(env, ns) {
  const eu = env.LOKAL ? ns : ns.jurisdiction('eu');
  return eu.get(eu.idFromName('alle'));
}

/** Zeitplan für europa.js, wie in wrangler.jsonc */
const EUROPE_CRON = '3-59/5 4-21 * * *';

export default {
  fetch(req, env) {
    const store = open(env, env.EINLADUNGEN);
    return handle(req, { assets: env.ASSETS, adminKey: env.ADMIN_KEY, fetch: (...a) => fetch(...a), call: (...a) => store.call(...a), pack: () => open(env, env.VORRAT).pack(), tile: (key) => open(env, env.VORRAT).tile(key) });
  },

  async scheduled(event, env) {
    const store = open(env, env.VORRAT);
    const net = (...a) => fetch(...a);
    // zwei Zeitpläne, damit jeder seine eigene Rechenzeit hat (kostenloser Tarif: 10 ms je Aufruf)
    const errors = event.cron === EUROPE_CRON
      ? await refillEurope({ fetch: net, images: () => store.images(), put: (...a) => store.putImage(...a) })
      : await refill({ now: event.scheduledTime, fetch: net, put: (name, text) => store.put(name, text) });
    if (errors.length) console.warn(errors.join(' | ')); // sichtbar mit „wrangler tail“
  },
};
