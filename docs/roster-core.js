/* Lista postaci i ich płci: jedna wspólna tabela w repo (postacie/postacie.csv), czytana przez edytor
   i zapisywana przez pośrednika. Bez DOM, żeby dało się testować w Node. Wzorzec: dane i zachowanie
   w klasach, a nie w warunkach po nazwie czy ikonie. */
(function (root) {
  'use strict';
  const Core = typeof module !== 'undefined' && module.exports ? require('./csv-core.js') : root.Core;

  const HEADERS = ['postac', 'plec', 'aliasy', 'uwagi'];
  // Pospolite słowa i zaślepki (Daeva, System…) są na liście, ale nie podpowiadamy ich w tekstach questów.
  const NO_SEARCH = 'nie szukaj w tekstach';

  /* Rodzaj płci postaci. Każdy wie, jak się zapisuje w pliku, jak się pokazuje i jak się odmienia opis. */
  class Gender {
    constructor(id, sign, label, filter, kind) { Object.assign(this, { id, sign, label, filter, kind }); Object.freeze(this); }
    toString() { return this.id; }
  }
  const FEMALE = new Gender('kobieta', '♀', 'kobieta', 'kobieta', 'f');
  const MALE = new Gender('mężczyzna', '♂', 'mężczyzna', 'mężczyzna', 'm');
  const UNKNOWN = new Gender('', '?', 'nie ustalono', 'nieznana', 'u');
  const ALL = [FEMALE, MALE, UNKNOWN];
  Gender.of = (id) => ALL.find((gender) => gender.id === String(id ?? '').trim()) || null;
  Gender.all = ALL;

  class Character {
    constructor(name, gender, aliases = [], note = '') { Object.assign(this, { name, gender, aliases, note }); }
    get searchable() { return !this.note.includes(NO_SEARCH); }
    get words() { return [this.name, ...this.aliases]; }
  }

  class Roster {
    constructor(text = '') {
      this.characters = new Map();
      this.aliases = new Map(); // nazwa z klucza pliku -> nazwa postaci
      for (const row of Core.parse(text).slice(1)) {
        const [name, gender, aliases, note] = [0, 1, 2, 3].map((i) => (row[i] ? Core.lf(row[i].value).trim() : ''));
        if (!name || !Gender.of(gender)) continue;
        const list = aliases ? aliases.split('|').map((alias) => alias.trim()).filter(Boolean) : [];
        this.characters.set(name, new Character(name, Gender.of(gender), list, note));
        for (const alias of list) this.aliases.set(alias, name);
      }
    }

    get size() { return this.characters.size; }
    has(name) { return this.characters.has(name); }
    names() { return [...this.characters.keys()]; }
    /** Nazwa postaci dla nazwy z klucza pliku (np. „Kalid” → „Caelid”). */
    canonical(name) { return this.aliases.get(name) || name; }
    genderOf(name) { return this.characters.get(this.canonical(name))?.gender || UNKNOWN; }
    /** Nazwy i aliasy, których szukamy w tekstach questów. */
    searchWords() { return [...this.characters.values()].filter((character) => character.searchable).flatMap((character) => character.words); }

    /** Nowa treść pliku z podmienionymi płciami. changes: Map nazwa -> {plec, base}.
        `bad` to nazwy, których nie ma w tabeli albo których płeć zmieniła się od czasu zmiany. */
    static apply(text, changes) {
      const cuts = [], bad = [], seen = new Set();
      for (const row of Core.parse(text).slice(1)) {
        const change = changes.get(row[0].value);
        if (!change) continue;
        seen.add(row[0].value);
        if (row.length !== HEADERS.length) throw new Error('Wiersz „' + row[0].value + '” nie ma czterech kolumn');
        if (Core.lf(row[1].value).trim() !== change.base) { bad.push(row[0].value); continue; }
        if (change.plec !== change.base) cuts.push([row[1], change.plec]);
      }
      for (const name of changes.keys()) if (!seen.has(name)) bad.push(name);
      let out = '', at = 0;
      for (const [field, value] of cuts) {
        out += text.slice(at, field.start) + Core.encodeField(value);
        at = field.end;
      }
      return { text: out + text.slice(at), bad, changed: cuts.length };
    }

    /** To samo, czego pilnuje .github/sprawdz_teksty.py dla tego pliku. Pusta lista = OK. */
    static check(before, after) {
      const a = Core.parse(before), b = Core.parse(after), errors = [];
      if ((b[0] || []).map((field) => field.value.trim()).join(',') !== HEADERS.join(',')) errors.push('zmieniony nagłówek');
      if (a.length !== b.length) return errors.concat('zmieniona liczba wierszy');
      for (let i = 1; i < a.length; i++) {
        for (const column of [0, 2, 3]) {
          if ((a[i][column] || {}).value !== (b[i][column] || {}).value) errors.push('zmieniona kolumna ' + HEADERS[column] + ' w wierszu ' + (i + 1));
        }
        if (!Gender.of(b[i][1] && b[i][1].value)) errors.push('niedozwolona płeć w wierszu ' + (i + 1));
      }
      return errors;
    }
  }

  const api = { HEADERS, NO_SEARCH, Gender, Character, Roster, FEMALE, MALE, UNKNOWN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RosterCore = api;
})(this);
