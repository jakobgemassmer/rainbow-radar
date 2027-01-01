// Einstieg für Cloudflare: verbindet die Anfragen (router.js) mit der Datenbank der Einladungen (einladungen.js).
import { DurableObject } from 'cloudflare:workers';
import { InviteStore } from './einladungen.js';
import { handle } from './router.js';

export class Einladungen extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new InviteStore((q, ...args) => ctx.storage.sql.exec(q, ...args).toArray());
  }

  call(method, ...args) { return this.store[method](...args); }
}

export default {
  fetch(req, env) {
    // „eu“: Die Datenbank liegt in der EU. „wrangler dev“ kennt das nicht, dafür LOKAL=1 in cloudflare/.dev.vars
    const ns = env.LOKAL ? env.EINLADUNGEN : env.EINLADUNGEN.jurisdiction('eu');
    const store = ns.get(ns.idFromName('alle'));
    return handle(req, { assets: env.ASSETS, adminKey: env.ADMIN_KEY, fetch: (...a) => fetch(...a), call: (...a) => store.call(...a) });
  },
};
