// Kleiner JS-Lexer für tests/config.test.mjs: liefert Zahlen-Literale mit Zeilennummer; Kommentare, Texte,
// Template-Texte und reguläre Ausdrücke werden übersprungen (Zahlen in ${…} zählen).
// named: die Zahl steht im Wert einer benannten Konstante auf Modulebene (const GROSS_GESCHRIEBEN = …;),
// also an genau einer, benannten Stelle – nicht mitten im Code.
export function numbers(src) {
  const out = []; let i = 0, line = 1, prev = ''; // prev significant token char/word
  let depth = 0;                     // Klammertiefe ( [ { außerhalb von Template-Texten
  let decl = 0;                      // 0: nichts, 1: nach „const“ auf Modulebene, 2: nach dem Namen, 3: im Wert
  const UPPER = /^[A-Z][A-Z0-9_]*$/;
  const n = src.length;
  const stack = []; // template nesting: brace depth counters
  const isId = (c) => /[A-Za-z0-9_$]/.test(c);
  const regexOk = () => prev === '' || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || /^(return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/.test(prev);
  function tmpl() { // inside template literal after `
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '\n') line++;
      if (c === '`') { i++; prev = 'str'; return; }
      if (c === '$' && src[i + 1] === '{') { i += 2; stack.push(0); prev = '{'; return 'expr'; }
      i++;
    }
  }
  while (i < n) {
    const c = src[i];
    if (c === '\n') {
      // Zeilenende nach einem vollständigen Wert beendet die Konstante auch ohne Semikolon
      if (decl === 3 && depth === 0 && !stack.length && /[\w$)\]}]$/.test(prev)) decl = 0;
      line++; i++; continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); for (let k = i; k < e; k++) if (src[k] === '\n') line++; i = e + 2; continue; }
    if (c === '"' || c === "'") { i++; while (i < n && src[i] !== c) { if (src[i] === '\\') i++; i++; } i++; prev = 'str'; continue; }
    if (c === '`') { i++; tmpl(); continue; }
    if (stack.length && c === '{') { stack[stack.length - 1]++; i++; prev = '{'; continue; }
    if (stack.length && c === '}') { if (stack[stack.length - 1] === 0) { stack.pop(); i++; tmpl(); continue; } stack[stack.length - 1]--; i++; prev = '}'; continue; }
    if (c === '/' && regexOk()) { i++; let cls = false; while (i < n) { const d = src[i]; if (d === '\\') { i += 2; continue; } if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; i++; } i++; while (isId(src[i] || '')) i++; prev = 're'; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1]))) {
      const m = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][+-]?\d+)?n?)/.exec(src.slice(i));
      out.push({ v: m[0], line, named: decl === 3 }); i += m[0].length; prev = 'num'; continue;
    }
    if (isId(c)) {
      let j = i; while (j < n && isId(src[j])) j++; prev = src.slice(i, j); i = j;
      if (depth === 0 && !stack.length) {
        if (prev === 'const' && decl !== 3) decl = 1;
        else if (decl === 1) decl = UPPER.test(prev) ? 2 : 0;
        else if (decl === 2) decl = 0;
      }
      continue;
    }
    if (!stack.length) {
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
      else if (depth === 0 && c === '=' && decl === 2 && src[i + 1] !== '=') decl = 3;
      else if (depth === 0 && c === ';') decl = 0;
      else if (depth === 0 && c === ',' && decl === 3) decl = 1; // const A = 1, B = 2;
    }
    if (decl === 2 && c !== '=') decl = 0;
    prev = c; i++;
  }
  return out;
}
