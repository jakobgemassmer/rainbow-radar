// Kleiner JS-Lexer für tests/config.test.mjs: liefert Zahlen-Literale mit Zeilennummer; Kommentare, Texte,
// Template-Texte und reguläre Ausdrücke werden übersprungen (Zahlen in ${…} zählen).
export function numbers(src) {
  const out = []; let i = 0, line = 1, prev = ''; // prev significant token char/word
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
    if (c === '\n') { line++; i++; continue; }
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
      out.push({ v: m[0], line }); i += m[0].length; prev = 'num'; continue;
    }
    if (isId(c)) { let j = i; while (j < n && isId(src[j])) j++; prev = src.slice(i, j); i = j; continue; }
    prev = c; i++;
  }
  return out;
}
