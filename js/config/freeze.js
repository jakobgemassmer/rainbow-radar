// Konfigurationswerte unveränderlich machen (auch verschachtelt): ein versehentliches Ändern zur Laufzeit
// wirft im strikten Modus (ES-Module) sofort einen Fehler, statt still andere Ansichten zu verfälschen.
export function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}
