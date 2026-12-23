// Sind die Teile des Zweigs „data“ noch aktuell? Für den Wartungs-Check (tools/check-deps.mjs), nach meta.json.

/** h – ab diesem Alter gilt ein Teil als stehen geblieben (üblich: Messwerte 1–2, MOSMIX 1–2, Satellit bis 5) */
const STALE_H = 12;
const PARTS = [['Stationsvorhersage', (m) => m.mosmix?.issued], ['Messwerte', (m) => m.obs?.t1], ['Satellit', (m) => m.sat?.t]];

/** Veraltete oder fehlende Teile als Text, z. B. „Messwerte (30 h alt)“; now in s */
export function staleParts(meta, now) {
  return PARTS.flatMap(([name, at]) => {
    const t = at(meta ?? {});
    if (!Number.isFinite(t)) return `${name} (fehlt)`;
    const h = (now - t) / 3600;
    return h > STALE_H ? `${name} (${Math.round(h)} h alt)` : [];
  });
}
