/* CSV i kontrole tekstów dla edytora społecznościowego. Bez DOM, żeby dało się testować w Node. */
(function (root) {
  'use strict';

  const HEADERS = ['klucz', 'angielski', 'polski', 'uwagi'];
  const lf = (value) => value.replace(/\r\n?/g, '\n');

  /* Wiersze jako tablice pól {value, start, end}; start/end to pozycje surowego pola w tekście,
     dzięki czemu przy zapisie podmieniamy tylko zmienione pola, a reszta pliku zostaje znak w znak. */
  function parse(text) {
    const rows = [];
    let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    let row = [];
    const n = text.length;
    while (i < n) {
      const start = i;
      let value = '';
      if (text[i] === '"') {
        i++;
        for (;;) {
          const q = text.indexOf('"', i);
          if (q < 0) throw new Error('Niezamknięty cudzysłów w pliku CSV (pozycja ' + start + ')');
          value += text.slice(i, q);
          if (text[q + 1] === '"') { value += '"'; i = q + 2; } else { i = q + 1; break; }
        }
      }
      const rest = i;
      while (i < n && text[i] !== ',' && text[i] !== '\n' && text[i] !== '\r') i++;
      value += text.slice(rest, i);
      row.push({ value, start, end: i });
      if (i >= n) break;
      if (text[i] === ',') {
        i++;
        if (i === n) row.push({ value: '', start: i, end: i });
        continue;
      }
      i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1;
      rows.push(row);
      row = [];
    }
    if (row.length) rows.push(row);
    return rows.filter((r) => !(r.length === 1 && r[0].start === r[0].end));
  }

  function encodeField(value) {
    return /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;
  }

  /* changes: Map klucz -> {pl, uw}. Zwraca nową treść pliku. */
  function patch(text, changes) {
    const cuts = [];
    for (const row of parse(text).slice(1)) {
      const change = changes.get(row[0].value);
      if (!change) continue;
      if (row.length !== 4) throw new Error('Wiersz „' + row[0].value + '” nie ma czterech kolumn');
      if (lf(row[2].value) !== change.pl) cuts.push([row[2], change.pl]);
      if (lf(row[3].value) !== change.uw) cuts.push([row[3], change.uw]);
    }
    let out = '', at = 0;
    for (const [field, value] of cuts) {
      out += text.slice(at, field.start) + encodeField(value);
      at = field.end;
    }
    return out + text.slice(at);
  }

  /* To samo, czego pilnuje .github/sprawdz_teksty.py. Zwraca listę problemów (pusta = OK). */
  function checkLikePR(before, after) {
    const a = parse(before), b = parse(after), errors = [];
    if ((b[0] || []).map((f) => f.value.trim()).join(',') !== HEADERS.join(',')) errors.push('zmieniony nagłówek');
    if (a.length !== b.length) errors.push('zmieniona liczba wierszy');
    for (let i = 1; i < Math.min(a.length, b.length); i++) {
      if (a[i][0].value !== b[i][0].value) errors.push('zmieniony klucz w wierszu ' + (i + 1));
      else if ((a[i][1] || {}).value !== (b[i][1] || {}).value) errors.push('zmieniony angielski w wierszu ' + (i + 1));
    }
    return errors;
  }

  /* Odpowiednik TOKENS z translation_rules.py (\w z Pythona = litery i cyfry Unicode). */
  const TOKEN_SOURCE = String.raw`\{[^{}]+\}|<[^>]+>|%(?:hh|mm|ss)(?![\p{L}\p{N}_])|%(?:\d+\$)?(?:[\-+0#]*\d*(?:\.\d+)?[sdfiu]|[\-+0 #]*\d*(?:\.\d+)?[sdfiu](?![\p{L}\p{N}_]))`;
  const tokens = () => new RegExp(TOKEN_SOURCE, 'gu');

  function countTokens(list) {
    const counts = new Map();
    for (const token of list) counts.set(token, (counts.get(token) || 0) + 1);
    return counts;
  }

  /* Lista błędów tłumaczenia; odpowiada validate_entry z translation_rules.py. */
  function validate(key, english, polish) {
    const errors = [];
    if (!polish.trim()) return ['Polski tekst nie może być pusty.'];
    if (polish.includes('\0')) errors.push('Tekst zawiera znak NUL.');
    if (english.includes('\n') && !english.includes('\\n') && polish.includes('\\n'))
      errors.push('Użyj zwykłego Entera zamiast zapisu \\n.');
    const want = english.match(tokens()) || [], got = [];
    for (const match of polish.matchAll(tokens())) {
      const token = match[0];
      if (token.startsWith('% ') && !want.includes(token) && match.index > 0 && /[\p{Nd}}]/u.test(polish[match.index - 1])) continue;
      got.push(token);
    }
    const w = countTokens(want), g = countTokens(got), missing = [], extra = [];
    for (const [t, c] of w) for (let k = g.get(t) || 0; k < c; k++) missing.push(t);
    for (const [t, c] of g) for (let k = w.get(t) || 0; k < c; k++) extra.push(t);
    if (missing.length) errors.push('Brakuje znacznika: ' + missing.join('  '));
    if (extra.length) errors.push('Nadmiarowy znacznik: ' + extra.join('  '));
    const lastPart = (s) => s.split('\n\n').pop();
    const stagger = /^(\d+)\s+Stagger Gauge Damage\.?$/.exec(lastPart(english).trim());
    if (stagger) {
      const numbers = lastPart(polish).replace(tokens(), '').match(/\d+/g) || [];
      if (numbers.length === 1 && Number(numbers[0]) !== Number(stagger[1]))
        errors.push('Zachowaj wartość Stagger Gauge Damage z oryginału: ' + stagger[1]);
    }
    if (key.startsWith('QuestString_') && key.endsWith('_quest_title') && polish !== english
        && !polish.startsWith(english + ' (') && !polish.startsWith(english + '\n')
        && !(polish.endsWith(' (' + english + ')') && polish.slice(0, -(english.length + 3)).trim()))
      errors.push('Tytuł questa musi zawierać angielski oryginał, np. „Polski tytuł (' + english + ')”.');
    return errors;
  }

  const api = { HEADERS, lf, parse, encodeField, patch, checkLikePR, validate, tokens };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(this);
