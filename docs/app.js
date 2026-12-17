/* Edytor tłumaczenia Aion2PL: czyta CSV z publicznego repo, trzyma poprawki w przeglądarce,
   a przy wysyłce oddaje oryginalne pliki z podmienionymi tylko poprawionymi polami. */
(() => {
  'use strict';

  const REPO = 'Kashello/Aion2PL-teksty';
  const BRANCH = 'main';
  const PER_PAGE = 50;
  const PER_SEND = 300; // tyle poprawek naraz przyjmuje pośrednik (LIMITS.changes w edytor-serwer/server.js)
  // Pośrednik, który otwiera pull request za tłumacza. Gdy nie odpowiada, zostaje wysyłka ręczna.
  const SENDER = 'https://aion2pl.bieda.it';
  const CATEGORIES = {
    'questy': 'Questy', 'dialogi-cutscenki': 'Dialogi', 'interfejs': 'Interfejs', 'skille': 'Skille',
    'przedmioty': 'Przedmioty', 'komunikaty': 'Komunikaty', 'pozostale': 'Pozostałe',
  };

  const { Gender, Roster } = RosterCore;

  // Kolumna „uwagi”: podpowiedź programu („Mówi: …”), a po „ || ” to, co dopisali tłumacze.
  const SEPARATOR = ' || ';
  function readNotes(uw) {
    const cut = uw.indexOf(SEPARATOR);
    const auto = cut < 0 ? uw : uw.slice(0, cut);
    let rest = cut < 0 ? '' : uw.slice(cut + SEPARATOR.length);
    const take = (name) => {
      const match = new RegExp('\\[' + name + ': ([^\\]]+)\\]\\s*').exec(rest);
      if (!match) return '';
      rest = rest.replace(match[0], '');
      return match[1];
    };
    const who = take('mówi'), form = take('forma');
    const speaker = /^Mówi: (.+?)(?: \((kobieta|mężczyzna)\))?$/.exec(auto);
    return { auto, who, form, comment: rest, name: speaker ? speaker[1] : '', known: (speaker && speaker[2]) || '' };
  }
  function writeNotes({ auto, who, form, comment }) {
    const parts = [who && '[mówi: ' + who + ']', form && '[forma: ' + form + ']', comment].filter(Boolean);
    return parts.length ? auto + SEPARATOR + parts.join(' ') : auto;
  }
  // Płeć mówiącego: najpierw to, co tłumacz ustawił dla tej jednej kwestii, potem płeć postaci
  // (wspólna lista na GitHubie i moje zmiany), na końcu to, co program zgadł do uwag.
  function speakerGender(name, known) {
    const fromCast = cast.genderOf(name);
    return fromCast !== Gender.of('') ? fromCast : Gender.of(known) || fromCast;
  }
  function genderOfRow(row) {
    const notes = readNotes(valueOf(row).uw), own = Gender.of(notes.who);
    if (own && own.id) return own;
    const speaker = speakerOf(row);
    return speaker === NOBODY ? Gender.of('') : speakerGender(speaker, notes.known);
  }
  function inGender(row, value) {
    if (!value) return true;
    const found = genderOfRow(row);
    if (value === 'nieznana') return speakerOf(row) !== NOBODY && !found.id;
    return found.filter === value;
  }
  let gender = '';

  const $ = (selector) => document.querySelector(selector);
  const el = (tag, props = {}, children = []) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  function loadStore(name) {
    try { return JSON.parse(localStorage.getItem(name)) || {}; } catch { return {}; }
  }
  const edits = loadStore('aion2pl.edits');     // klucz -> {kat, en, base: {pl, uw}, pl, uw}
  const statuses = loadStore('aion2pl.status'); // klucz -> 'review' | 'done'
  const notes = loadStore('aion2pl.notes');     // „kategoria|quest” -> prywatna notatka, nigdzie nie wysyłana
  const seen = loadStore('aion2pl.seen');       // „kategoria|quest” -> podgląd już otwierany
  // Postacie i ich płeć: wspólna lista z GitHuba (postacie/postacie.csv) plus moje niewysłane zmiany.
  // Zmiana płci postaci obejmuje wszystkie jej kwestie, a nie jeden tekst.
  class Cast {
    roster = new Roster('');
    text = '';
    available = false;
    mine = loadStore('aion2pl.chars'); // nazwa -> {plec, base, sent?: {pr, at, plec}}
    pattern = null;
    load(text) {
      const roster = new Roster(text);
      if (!roster.size) return;
      Object.assign(this, { roster, text, available: true, pattern: null });
      // Zmiana, która jest już na GitHubie, albo dotyczy postaci spoza listy, przestaje być „moja”.
      for (const [name, entry] of Object.entries(this.mine)) {
        const now = roster.has(name) ? roster.genderOf(name).id : null;
        if (now === null || entry.plec === now) delete this.mine[name]; else entry.base = now;
      }
    }
    canonical(name) { return this.roster.canonical(name); }
    has(name) { return this.roster.has(this.canonical(name)); }
    genderOf(name) {
      const canon = this.canonical(name), entry = this.mine[canon];
      return (entry ? Gender.of(entry.plec) : this.roster.genderOf(canon)) || Gender.of('');
    }
    isMine(name) { return !!this.mine[this.canonical(name)]; }
    set(name, gender) {
      const canon = this.canonical(name);
      if (!this.roster.has(canon)) return;
      const base = this.roster.genderOf(canon).id;
      if (gender.id === base) delete this.mine[canon]; else this.mine[canon] = { plec: gender.id, base };
    }
    isWaiting(entry) { return !!entry.sent && entry.sent.plec === entry.plec; }
    pending() {
      return Object.entries(this.mine).filter(([, entry]) => !this.isWaiting(entry))
        .map(([name, entry]) => ({ name, plec: entry.plec, base: entry.base }));
    }
    markSent(items, pr) {
      for (const { name, plec } of items) if (this.mine[name]) this.mine[name].sent = { pr, at: Date.now(), plec };
    }
    names() { return this.roster.names(); }
    // Znane postacie wspomniane w tekście (nazwa albo alias), w kolejności pierwszego wystąpienia.
    mentioned(text) {
      if (!this.pattern) {
        const words = this.roster.searchWords()
          .sort((a, b) => b.length - a.length).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        this.pattern = words.length ? new RegExp('(?<![\\p{L}\\p{N}_])(?:' + words.join('|') + ')(?![\\p{L}\\p{N}_])', 'gu') : /$^/g;
      }
      const found = new Set();
      for (const match of text.matchAll(this.pattern)) found.add(this.canonical(match[0]));
      return [...found];
    }
  }
  const cast = new Cast();

  let storageFailed = false;
  function persist() {
    try {
      localStorage.setItem('aion2pl.chars', JSON.stringify(cast.mine));
      localStorage.setItem('aion2pl.edits', JSON.stringify(edits));
      localStorage.setItem('aion2pl.status', JSON.stringify(statuses));
      localStorage.setItem('aion2pl.notes', JSON.stringify(notes));
      localStorage.setItem('aion2pl.seen', JSON.stringify(seen));
    } catch {
      if (!storageFailed) alert('Przeglądarka nie pozwala zapisać postępu. Wyślij poprawki, zanim zamkniesz tę kartę.');
      storageFailed = true;
    }
  }

  let snapshot = null;          // {sha, files: {slug: [ścieżki]}}
  const loaded = new Map();     // slug -> {rows: [{key, en, pl, uw, path}], texts: Map ścieżka -> treść}
  let current = null, filter = 'all', query = '', page = 0, matches = [];
  // Podział na sezony z tlumaczenie/SEZONY.json; pusty, dopóki pliku nie ma.
  let seasons = [], season = '';
  const seasonOf = new Map();  // klucz -> [{nazwa, typ: 'nowe' | 'zmienione'}]

  async function getJSON(url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (response.status === 403 || response.status === 429)
      throw new Error('GitHub chwilowo ogranicza liczbę zapytań z Twojego adresu. Spróbuj ponownie za kilkanaście minut.');
    if (!response.ok) throw new Error('GitHub odpowiedział błędem ' + response.status + '.');
    return response.json();
  }

  // Listę plików podaje nasz serwer (GitHub bez logowania daje tylko 60 zapytań na godzinę z adresu).
  // Gdy serwer nie odpowiada, pytamy GitHuba bezpośrednio.
  async function listFiles() {
    try {
      const response = await fetch(SENDER + '/wersja', { signal: AbortSignal.timeout(6000), cache: 'no-store' });
      if (response.ok) {
        const data = await response.json();
        if (/^[0-9a-f]{40}$/.test(data.sha) && data.paths?.length) return data;
      }
    } catch { /* niżej droga zapasowa */ }
    const api = 'https://api.github.com/repos/' + REPO;
    const { sha } = await getJSON(api + '/commits/' + BRANCH);
    if (snapshot && snapshot.sha === sha) return { sha };
    const tree = await getJSON(api + '/git/trees/' + sha + '?recursive=1');
    return { sha, paths: tree.tree.filter((item) => item.type === 'blob').map((item) => item.path) };
  }

  async function takeSnapshot() {
    const { sha, paths } = await listFiles();
    if (snapshot && snapshot.sha === sha) return;
    const files = {};
    for (const path of paths) {
      const match = /^tlumaczenie\/([^/]+)\/AION2PL-[^/]+\.csv$/.exec(path);
      if (match) (files[match[1]] ||= []).push(path);
    }
    for (const list of Object.values(files)) list.sort();
    snapshot = { sha, files };
    loaded.clear();
    showVersion();
    await loadSeasons();
    await loadCast();
  }

  async function loadCast() {
    try { cast.load(await fetchText('postacie/postacie.csv')); } catch { /* bez listy edytor działa jak dotąd, tylko bez postaci */ }
    persist();
    updateCounters();
  }

  async function loadSeasons() {
    seasons = [];
    seasonOf.clear();
    try {
      seasons = JSON.parse(await fetchText('tlumaczenie/SEZONY.json')).sezony || [];
    } catch { /* bez pliku edytor działa jak dotąd, tylko bez filtra sezonów */ }
    for (const { nazwa, nowe, zmienione } of seasons) {
      for (const [typ, keys] of [['nowe', nowe], ['zmienione', zmienione]]) {
        for (const key of keys) {
          if (!seasonOf.has(key)) seasonOf.set(key, []);
          seasonOf.get(key).push({ nazwa, typ });
        }
      }
    }
    renderSeasonSelect();
  }

  function seasonOptions() {
    const options = [['', 'Sezon: wszystkie']];
    for (const { nazwa } of [...seasons].reverse()) {
      options.push(['nowe|' + nazwa, nazwa + ' — nowe'], ['zmienione|' + nazwa, nazwa + ' — zmieniony angielski']);
    }
    if (seasons.length) options.push(['starsze', 'Starsze niż ' + seasons[0].nazwa]);
    return options;
  }

  function inSeason(row, value) {
    if (!value) return true;
    const tags = seasonOf.get(row.key) || [];
    if (value === 'starsze') return !tags.some((tag) => tag.typ === 'nowe');
    const [typ, nazwa] = value.split('|');
    return tags.some((tag) => tag.typ === typ && tag.nazwa === nazwa);
  }

  function renderSeasonSelect() {
    const select = $('#season'), rows = loaded.get(current)?.rows;
    select.hidden = !seasons.length;
    const options = seasonOptions();
    if (!options.some(([value]) => value === season)) season = '';
    select.replaceChildren(...options.map(([value, label]) => el('option', {
      value, selected: value === season,
      textContent: value && rows ? label + ' (' + rows.filter((row) => inSeason(row, value)).length.toLocaleString('pl') + ')' : label,
    })));
    select.classList.toggle('on', !!season);
  }

  async function showVersion() {
    const sha = snapshot.sha;
    let date = '';
    try {
      const info = await fetchText('tlumaczenie/WERSJA.txt');
      const match = /^data=(\d{4})(\d{2})(\d{2})/m.exec(info);
      const build = /^build=(\d+)/m.exec(info);
      if (match) date = 'Teksty z ' + match[3] + '.' + match[2] + '.' + match[1] + ' · ';
      if (build) date += 'AION 2, build Steam ' + build[1] + ' · ';
    } catch { /* bez daty zostaje sam numer wersji */ }
    if (snapshot.sha === sha) $('#version').textContent = date + 'wersja ' + sha.slice(0, 7);
  }

  async function fetchText(path) {
    const response = await fetch('https://raw.githubusercontent.com/' + REPO + '/' + snapshot.sha + '/' + path);
    if (!response.ok) throw new Error('Nie udało się pobrać ' + path + ' (błąd ' + response.status + ').');
    // ignoreBOM: BOM zostaje w tekście, żeby plik wrócił do repo bajt w bajt.
    return new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(await response.arrayBuffer());
  }

  async function loadCategory(slug, onProgress = () => {}) {
    if (loaded.has(slug)) return loaded.get(slug);
    const paths = snapshot.files[slug] || [];
    const texts = new Map();
    const queue = [...paths];
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (queue.length) {
        const path = queue.shift();
        texts.set(path, await fetchText(path));
        onProgress(texts.size, paths.length);
      }
    }));
    const rows = [];
    for (const path of paths) {
      for (const fields of Core.parse(texts.get(path)).slice(1)) {
        const value = (i) => Core.lf(fields[i] ? fields[i].value : '');
        rows.push({ key: fields[0].value, en: value(1), pl: value(2), uw: value(3), path });
      }
    }
    // Poprawka, która jest już na GitHubie (scalony pull request), przestaje być „moją zmianą”.
    for (const row of rows) {
      const edit = edits[row.key];
      if (edit && edit.pl === row.pl && edit.uw === row.uw) delete edits[row.key];
    }
    persist();
    const data = { rows, texts, keys: new Set(rows.map((row) => row.key)) };
    loaded.set(slug, data);
    return data;
  }

  function isConflict(row) {
    const edit = edits[row.key];
    return !!edit && (edit.en !== row.en || edit.base.pl !== row.pl || edit.base.uw !== row.uw);
  }
  const valueOf = (row) => edits[row.key] || row;
  // Poprawka wysłana i od tamtej pory nieruszana: czeka na decyzję, nie wysyłamy jej drugi raz.
  const isWaiting = (edit) => !!edit && !!edit.sent && edit.sent.pl === edit.pl && edit.sent.uw === edit.uw;

  // Kto już poprawia który tekst (otwarte wysyłki innych): klucz -> [{pr, nick, pl}].
  let taken = {};
  async function loadTaken() {
    try {
      const response = await fetch(SENDER + '/zajete', { signal: AbortSignal.timeout(10000), cache: 'no-store' });
      if (!response.ok) return;
      taken = await response.json();
      for (const node of document.querySelectorAll('#rows .row')) node.showTaken?.();
    } catch { /* bez ostrzeżeń edytor działa jak dotąd */ }
  }

  const when = (time) => time ? new Date(time).toLocaleString('pl', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

  let checking = false;
  async function checkSent() {
    const numbers = [...new Set([...Object.values(edits), ...Object.values(cast.mine)].filter((edit) => edit.sent).map((edit) => String(edit.sent.pr)))];
    if (!numbers.length || checking) return;
    checking = true;
    const states = {};
    try {
      for (let at = 0; at < numbers.length; at += 30) {
        const response = await fetch(SENDER + '/stan?pr=' + numbers.slice(at, at + 30).join(','),
                                     { signal: AbortSignal.timeout(15000), cache: 'no-store' });
        if (!response.ok) break;
        const { inne, ...part } = await response.json();
        Object.assign(states, part);
        if (inne) states.inne = { ...states.inne, ...inne };
      }
    } catch { /* bez odpowiedzi nic nie kasujemy, spróbujemy przy następnym wejściu */ }
    checking = false;
    let merged = 0, closed = 0, other = 0;
    for (const [key, edit] of Object.entries(edits)) {
      if (isWaiting(edit) && states.inne?.[edit.sent.pr]?.includes(key)) {
        delete edits[key];
        other++;
        continue;
      }
      const state = edit.sent && states[edit.sent.pr];
      if (state !== 'merged' && state !== 'closed') continue;
      if (isWaiting(edit)) {
        delete edits[key];
        if (statuses[key] === 'done' && state === 'closed') delete statuses[key];
        state === 'merged' ? merged++ : closed++;
      } else delete edit.sent; // poprawiona jeszcze raz po wysłaniu: zostaje jako zwykła zmiana
    }
    for (const [name, entry] of Object.entries(cast.mine)) {
      const state = entry.sent && states[entry.sent.pr];
      if (state !== 'merged' && state !== 'closed') continue;
      if (cast.isWaiting(entry)) {
        delete cast.mine[name];
        state === 'merged' ? merged++ : closed++;
      } else delete entry.sent; // zmieniona jeszcze raz po wysłaniu: zostaje jako zwykła zmiana
    }
    persist();
    updateCounters();
    if (!merged && !closed && !other) return;
    if (merged || other) { snapshot = null; loaded.clear(); try { await takeSnapshot(); } catch { return; } }
    if (current && !atHome()) await openCategory(current);
    const parts = [];
    if (merged) parts.push('przyjęte: ' + merged);
    if (closed) parts.push('nieprzyjęte: ' + closed);
    if (other) parts.push('przyjęto inną wersję albo tekst się zmienił: ' + other);
    const notice = $('#notice');
    notice.textContent = 'Kashello przejrzał Twoje poprawki (' + parts.join(', ') + '). Zniknęły z „Moich zmian”.';
    notice.hidden = false;
  }
  // Błędy pokazujemy tylko przy własnych poprawkach oraz pod filtrem „Z błędem”.
  const errorsOf = (row) => Core.validate(row.key, row.en, valueOf(row).pl);

  function setValue(row, field, value) {
    const edit = edits[row.key] || { kat: current, en: row.en, base: { pl: row.pl, uw: row.uw }, pl: row.pl, uw: row.uw };
    edit[field] = value;
    if (!isConflictEdit(edit, row) && edit.pl === row.pl && edit.uw === row.uw) delete edits[row.key];
    else edits[row.key] = edit;
    persist();
    updateCounters();
  }
  const isConflictEdit = (edit, row) => edit.en !== row.en || edit.base.pl !== row.pl || edit.base.uw !== row.uw;

  function updateCounters() {
    const count = Object.values(edits).filter((edit) => !isWaiting(edit)).length + (cast.available ? cast.pending().length : 0);
    const button = $('#send');
    button.disabled = !count || !snapshot;
    button.textContent = count ? 'Wyślij poprawki (' + count + ')' : 'Wyślij poprawki';
  }

  function say(text, isError = false) {
    const box = $('#message');
    box.textContent = text;
    box.classList.toggle('error', isError);
  }

  const atHome = () => document.body.classList.contains('home');
  function renderCategories() {
    const home = el('button', { textContent: '🏠 Start', className: atHome() ? 'on' : '' });
    home.onclick = () => go('');
    $('#categories').replaceChildren(home, ...Object.entries(CATEGORIES)
      .filter(([slug]) => snapshot.files[slug])
      .map(([slug, name]) => {
        const button = el('button', { textContent: name, className: slug === current && !atHome() ? 'on' : '' });
        button.onclick = () => go(slug);
        return button;
      }));
    if (cast.available) {
      const people = el('button', { textContent: '👥 Postacie', title: 'Kto mówi i jaką ma płeć' });
      people.onclick = () => castPanel.open();
      $('#categories').append(people);
    }
  }

  // Strona startowa to adres bez „#kategoria”. Przejścia trafiają do historii, więc działa „wstecz”.
  const TILES = {
    'questy': ['📜', 'Tytuły, kroki, cele i dziennik'], 'dialogi-cutscenki': ['💬', 'Cutscenki i rozmowy postaci'],
    'interfejs': ['🖥️', 'Menu, okna i przyciski'], 'skille': ['⚔️', 'Opisy umiejętności, według klas'],
    'przedmioty': ['🎒', 'Opisy przedmiotów'], 'komunikaty': ['📢', 'Powiadomienia i komunikaty w grze'],
    'pozostale': ['🧩', 'Wszystko, co nie pasuje gdzie indziej'],
  };
  function go(slug) {
    history.pushState(null, '', slug ? '#' + slug : location.pathname + location.search);
    if (slug) openCategory(slug); else showHome();
    scrollTo(0, 0);
  }
  function showHome() {
    opening++;
    document.body.classList.add('home');
    renderCategories();
    jumpBar.hidden = true;
    say('');
    $('#tiles').replaceChildren(...Object.entries(CATEGORIES).filter(([slug]) => snapshot.files[slug]).map(([slug, name]) => {
      const tile = el('button', { type: 'button', className: 'tile' }, [
        el('span', { className: 'tile-icon', textContent: TILES[slug][0] }), el('b', { textContent: name }), el('small', { textContent: TILES[slug][1] }),
      ]);
      tile.onclick = () => go(slug);
      return tile;
    }));
    if (cast.available) {
      const people = el('button', { type: 'button', className: 'tile' }, [
        el('span', { className: 'tile-icon', textContent: '👥' }), el('b', { textContent: 'Postacie' }), el('small', { textContent: 'Kto mówi i jaką ma płeć' }),
      ]);
      people.onclick = () => castPanel.open();
      $('#tiles').append(people);
    }
  }
  addEventListener('popstate', () => {
    if (!snapshot || $('#preview[open]')) return;
    const slug = location.hash.slice(1);
    if (snapshot.files[slug]) openCategory(slug); else showHome();
  });
  $('.brand').onclick = () => { if (snapshot) go(''); };

  let opening = 0;
  async function openCategory(slug) {
    const ticket = ++opening;
    if (slug !== current) klass = '';
    current = slug;
    document.body.classList.remove('home');
    page = 0;
    history.replaceState(null, '', '#' + slug);
    renderCategories();
    $('#rows').replaceChildren();
    $('#classes').hidden = true;
    jumpBar.hidden = true;
    $('#pager').hidden = true;
    say('Wczytuję: ' + CATEGORIES[slug] + '…');
    try {
      await loadCategory(slug, (done, total) => {
        if (ticket === opening) say('Wczytuję: ' + CATEGORIES[slug] + ' (' + done + ' z ' + total + ' plików)…');
      });
    } catch (error) {
      if (ticket === opening) say(error.message, true);
      return;
    }
    if (ticket !== opening) return;
    makePacks(loaded.get(slug).rows, slug);
    updateCounters();
    applyFilters();
  }

  // Grupowanie po kluczu: teksty jednego questa albo jednej cutscenki stoją razem, w kolejności z gry.
  const QUEST_PARTS = {
    quest_title: [0, 'Tytuł'], quest_short_summary: [1, 'Krótki opis'],
    complete_desc: [3, 'Oddanie questa'], quest_summary_journal_progress: [4, 'Dziennik: w trakcie'],
    quest_summary_popup_complete: [5, 'Okienko po ukończeniu'], quest_summary_journal_complete: [6, 'Dziennik: po ukończeniu'],
  };
  const CLASSES = {
    GLADIATOR: 'Gladiator', TEMPLAR: 'Templar', ASSASSIN: 'Assassin', RANGER: 'Ranger', SORCERER: 'Sorcerer',
    ELEMENTALIST: 'Elementalist', CLERIC: 'Cleric', CHANTER: 'Chanter', FIGHTER: 'Fighter', COMMON: 'wspólne',
  };
  const SKILL_PARTS = { skill_desc_effect: [0, 'Opis'], skill_spec_effect: [1, 'Cecha'], specialized_skill_desc: [2, 'Specjalizacja'] };
  const SKILL_KINDS = { NPC: 'Skille potworów i NPC', ETC: 'Skille techniczne i inne', ITEM: 'Skille z przedmiotów' };
  const ITEM_KINDS = {
    TITLE: 'Tytuły', MATERIAL: 'Materiały', HOUSINGCATALOG: 'Katalog posiadłości', EVENT: 'Przedmioty z eventów',
    AGITDECO: 'Dekoracje', TEST: 'Przedmioty testowe', BOX: 'Skrzynie', VEHICLE: 'Wierzchowce', VEHICLESOUL: 'Dusze wierzchowców',
    WING: 'Skrzydła', GODSTONE: 'Kamienie bogów', QUESTSCROLL: 'Zwoje z questami', CARD: 'Karty', FOOD: 'Jedzenie',
    BATTLEPASS: 'Battle pass', CANDY: 'Cukierki', DRINK: 'Napoje', ENCHANT: 'Ulepszanie', SCROLL: 'Zwoje',
    POTION: 'Mikstury', EQUIP: 'Wyposażenie', MISC: 'Różne', KEY: 'Klucze', JELLY: 'Galaretki',
  };
  // Rodzaj grupy tekstów. Lista, checklista, podgląd i przeskakiwanie pytają obiekt, a nie sprawdzają typu,
  // więc nowy rodzaj to nowa klasa plus reguła w PLACE_RULES.
  class Group {
    icon = '📦';
    whole = 'Cała grupa';
    ready = 'gotowa';
    read = 'Przeczytaj całą grupę';
    preview = '👁 Podgląd';
    showAll = 'Pokaż całą grupę';
    jump = ['Poprzednia', 'Następna'];
    conversation = false; // podgląd jako dymki rozmowy, odsłaniane po jednym
    showId = true;
    castLabel = 'Postacie';
    speakers() { return []; } // kto mówi albo jest wspomniany; domyślnie nikt
    previewTitle(place) { return this.preview + ' · ' + (place.name || place.id); }
    lineClass() { return 'q-text'; }
    linePrefix() { return ''; }
  }
  class Quest extends Group {
    icon = '📜';
    whole = 'Cały quest';
    ready = 'gotowy';
    read = '👁 Przeczytaj cały quest';
    preview = '👁 Podgląd questa';
    showAll = 'Pokaż całego questa';
    jump = ['Poprzedni quest', 'Następny quest'];
    castLabel = 'Wspomniane w tekście';
    speakers(rows) { return cast.mentioned(rows.map((row) => row.en).join('\n')); } // questy nie mają pola „kto zleca”
    previewTitle(place) { return this.preview + ' · ' + place.id; }
    lineClass(place) { return place.order[0] === 0 ? 'q-title' : place.order[0] !== 2 ? 'q-text' : place.order[2] ? 'q-objective' : 'q-step'; }
    linePrefix(place) { return this.lineClass(place) === 'q-objective' ? '◇ ' : ''; }
  }
  class Scene extends Group {
    icon = '🎬';
    whole = 'Cała scenka';
    read = '💬 Przeczytaj całą rozmowę';
    preview = '💬 Symulacja rozmowy';
    showAll = 'Pokaż całą cutscenkę';
    jump = ['Poprzednia scenka', 'Następna scenka'];
    conversation = true;
    castLabel = 'Mówią';
    speakers(rows) { return [...new Set(rows.map(speakerOf))].filter((name) => name !== NOBODY); }
    previewTitle(place) { return this.preview + ' · ' + place.id; }
  }
  class Skill extends Group {
    icon = '⚔';
    whole = 'Cały skill';
    ready = 'gotowy';
    read = '👁 Przeczytaj cały skill';
    preview = '👁 Podgląd skilla';
    showAll = 'Pokaż całego skilla';
    jump = ['Poprzedni skill', 'Następny skill'];
  }
  class Pack extends Group {
    whole = 'Cała paczka';
    read = '👁 Przeczytaj całą paczkę';
    preview = '👁 Podgląd paczki';
    jump = ['Poprzednia paczka', 'Następna paczka'];
    showId = false;
    constructor(icon) { super(); if (icon) this.icon = icon; }
  }
  const QUEST = new Quest(), SCENE = new Scene(), SKILL = new Skill(), PACKS = new Map();
  const packKind = (icon) => PACKS.get(icon) || PACKS.set(icon, new Pack(icon)).get(icon);

  // Rozpoznawanie kluczy: każda reguła ma swój wzorzec i sama buduje miejsce tekstu w grupie.
  // Nowy rodzaj tekstu to nowa podklasa PlaceRule dopisana do PLACE_RULES; placeOf() się nie zmienia.
  class PlaceRule {
    pattern = /$^/;
    place(key) {
      const match = this.pattern.exec(key);
      return match ? this.build(match) : null;
    }
    build() { return null; }
  }
  class QuestRule extends PlaceRule {
    pattern = /^QuestString_(?:STR_([A-Z]+\d+)|(TestQuest_.+?_\d+))_(.+)$/;
    step = /^step(\d+)(?:_obj_(\d+))?$/;
    build(match) {
      const id = match[1] || match[2];
      return { id, kind: QUEST, test: !match[1], search: '_' + id + '_', ...this.part(match[3]) };
    }
    part(part) {
      const step = this.step.exec(part);
      if (step) return { order: [2, +step[1], +(step[2] || 0)], label: 'Krok ' + step[1] + (step[2] ? ' · cel ' + step[2] : '') };
      const [order, label] = QUEST_PARTS[part] || [9, part];
      return { order: [order], label };
    }
  }
  class SceneRule extends PlaceRule {
    pattern = /^CutsceneSubtitle_([A-Z]+\d+)_(.+?)_(\d+)_cv_text$/;
    build(match) {
      return { id: match[1], kind: SCENE, name: 'Cutscenka', search: '_' + match[1] + '_', order: [+match[3]], label: match[3] + ' · ' + match[2].replace(/_\d+$/, '') };
    }
  }
  class PlayerSkillRule extends PlaceRule {
    pattern = /^SkillString_STR_SKILL_PC_([A-Z]+)_(\d{4})(\d{4})_(.+)$/;
    build(match) {
      const [order, label] = SKILL_PARTS[match[4]] || [9, match[4]];
      return { id: match[1] + ' ' + match[2], kind: SKILL, name: (CLASSES[match[1]] || match[1]) + ' · skill ' + match[2],
               search: 'SKILL_PC_' + match[1] + '_' + match[2], order: [+match[3], order], label: label + ' · ' + match[3] };
    }
  }
  // Reguły paczek: teksty zbierane w duże paczki po PACK sztuk (big), każda z własną ikoną.
  class EffectRule extends PlaceRule {
    pattern = /^SkillAbnormalString_SkillAbnormalString_(?:.*_)?(\d+)_desc_(summary|effect)$/;
    parts = { summary: [0, 'Opis efektu'], effect: [1, 'Wartości efektu'] };
    build(match) {
      const [order, label] = this.parts[match[2]];
      return { id: 'ZZZ1 efekty', kind: packKind('✨'), name: 'Efekty: buffy i debuffy', big: true, order: [+match[1], order], label: label + ' · ' + match[1] };
    }
  }
  class OtherSkillRule extends PlaceRule {
    pattern = /^SkillString_(?:SkillString|STR_SKILL)_(.+?)_(\d+)_(skill_desc_effect|skill_spec_effect|specialized_skill_desc)$/;
    build(match) {
      const [order, label] = SKILL_PARTS[match[3]], kind = match[1];
      return { id: 'ZZZ2 ' + kind, kind: packKind('⚔'), name: SKILL_KINDS[kind] || 'Skille: ' + kind.replace(/_/g, ' '), big: true,
               order: [+match[2], order], label: label + ' · ' + match[2] };
    }
  }
  class ItemRule extends PlaceRule {
    pattern = /^String_STR_ITEM_([A-Za-z]+)_/;
    build(match) {
      const kind = match[1].toUpperCase();
      return { id: kind, kind: packKind('🎒'), name: ITEM_KINDS[kind] || 'Przedmioty: ' + kind, big: true, order: [], label: 'Opis' };
    }
  }
  // Kolejność ma znaczenie: pierwsza pasująca reguła wygrywa (skille graczy przed pozostałymi skillami).
  const PLACE_RULES = [new QuestRule(), new SceneRule(), new PlayerSkillRule(), new EffectRule(), new OtherSkillRule(), new ItemRule()];

  const places = new Map(); // klucz -> {kind, id, order, label, ...} albo null
  function placeOf(key) {
    if (!places.has(key)) places.set(key, PLACE_RULES.reduce((place, rule) => place || rule.place(key), null));
    return places.get(key);
  }
  // Teksty, które nie składają się w questa, scenkę ani skilla, idą w paczki po 25,
  // żeby w każdej kategorii działało to samo: checklista, podgląd, notatka, przeskakiwanie.
  const PACK = 25, packed = new WeakSet();
  function makePacks(rows, slug) {
    if (packed.has(rows)) return;
    packed.add(rows);
    const groups = new Map();
    for (const row of rows) {
      places.delete(row.key);
      const base = placeOf(row.key);
      if (base && !base.big) continue;
      const id = base ? base.id : 'ZZZ9 ' + slug;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ row, base });
    }
    for (const [id, list] of groups) {
      list.sort((a, b) => ((a.base?.order[0] || 0) - (b.base?.order[0] || 0)) || ((a.base?.order[1] || 0) - (b.base?.order[1] || 0)) || collator.compare(a.row.key, b.row.key));
      const total = Math.ceil(list.length / PACK);
      list.forEach(({ row, base }, index) => {
        const number = Math.floor(index / PACK) + 1, at = index % PACK, text = [...clean(row.pl || row.en).replace(/\s+/g, ' ')];
        places.set(row.key, {
          id: id + ' #' + String(number).padStart(5, '0'), kind: base ? base.kind : packKind(), order: [at],
          name: (base ? base.name : CATEGORIES[slug]) + ' · paczka ' + number.toLocaleString('pl') + ' z ' + total.toLocaleString('pl'),
          label: (at + 1) + '. ' + text.slice(0, 32).join('') + (text.length > 32 ? '…' : ''),
        });
      });
    }
  }
  const collator = new Intl.Collator('en', { numeric: true });
  function byPlace(a, b) {
    const x = placeOf(a.key), y = placeOf(b.key);
    if (!x || !y) return x ? -1 : y ? 1 : 0;
    if (x.id !== y.id) return (!!x.test - !!y.test) || collator.compare(x.id, y.id);
    for (let i = 0; i < 3; i++) if ((x.order[i] || 0) !== (y.order[i] || 0)) return (x.order[i] || 0) - (y.order[i] || 0);
    return x.big ? collator.compare(a.key, b.key) : 0;
  }
  let pageList = [[]]; // strony listy; quest ani cutscenka nie są dzielone między strony
  function paginate(rows) {
    const pages = [[]];
    let previous;
    for (const row of rows) {
      const id = placeOf(row.key)?.id, last = pages[pages.length - 1];
      // Duże grupy (np. wszystkie tytuły) wolno dzielić, questa ani skilla nie.
      const split = !id || id !== previous || placeOf(row.key).big;
      if (last.length >= PER_PAGE && split) pages.push([row]); else last.push(row);
      previous = id;
    }
    return pages;
  }
  function groupHeader(place) {
    const rows = loaded.get(current).rows.filter((row) => placeOf(row.key)?.id === place.id);
    const title = rows.find((row) => placeOf(row.key).label === 'Tytuł');
    const name = title ? valueOf(title).pl || title.en : place.name || 'Quest bez tytułu';
    const shown = matches.filter((row) => placeOf(row.key)?.id === place.id).length;
    const head = el('div', { className: 'group' }, [
      el('span', { className: 'group-name', textContent: place.kind.icon + ' ' + name }),
      ...(title ? [el('span', { className: 'group-en', textContent: title.en })] : []),
      el('span', { className: 'group-id', textContent: (place.kind.showId ? place.id + ' · ' : '') + 'tekstów: ' + rows.length.toLocaleString('pl') }),
    ]);
    if (!place.big) {
      head.dataset.id = place.id;
      // Oznaczenie całości: to samo „Gotowe” co przy pojedynczym tekście, tylko dla wszystkich naraz.
      const { whole: noun, ready } = place.kind;
      const mark = el('button', { className: 'group-done' });
      // Checklista: każdy tekst grupy jako pole do odhaczenia.
      const list = el('div', { className: 'checklist' });
      const ordered = [...rows].sort(byPlace);
      const items = ordered.map((row) => {
        const item = el('button', { type: 'button', title: valueOf(row).pl });
        item.onclick = () => {
          if (statuses[row.key] === 'done') delete statuses[row.key]; else statuses[row.key] = 'done';
          persist();
          const y = scrollY;
          renderPage();
          scrollTo(0, y);
        };
        list.append(item);
        return { row, item };
      });
      head.showDone = () => {
        for (const { row, item } of items) {
          const checked = statuses[row.key] === 'done', edited = !!edits[row.key];
          item.textContent = (checked ? '☑ ' : '☐ ') + placeOf(row.key).label + (edited ? ' ✏' : '');
          item.classList.toggle('checked', checked);
        }
        const done = rows.filter((row) => statuses[row.key] === 'done').length, all = done === rows.length;
        mark.textContent = all ? '✓ ' + noun + ' ' + ready : noun + ' ' + ready + '? (' + done + ' z ' + rows.length + ')';
        mark.title = all ? 'Kliknij, żeby zdjąć oznaczenie' : 'Oznacz wszystkie teksty jako gotowe';
        head.classList.toggle('complete', all);
      };
      mark.onclick = () => {
        const all = rows.every((row) => statuses[row.key] === 'done');
        for (const row of rows) if (all) delete statuses[row.key]; else statuses[row.key] = 'done';
        persist();
        const y = scrollY;
        renderPage();
        scrollTo(0, y);
      };
      head.showDone();
      const noteId = current + '|' + place.id;
      const area = el('textarea', { value: notes[noteId] || '', lang: 'pl', spellcheck: true,
        placeholder: 'np. poprawione kroki 1–3, dziennik do sprawdzenia w grze' });
      const box = el('label', { className: 'group-note', hidden: !notes[noteId] }, [
        el('span', { textContent: '📝 Moja notatka (widzisz ją tylko Ty, nie jest wysyłana)' }), area,
      ]);
      const noteButton = el('button', { textContent: '📝 Notatka' });
      noteButton.onclick = () => {
        box.hidden = !box.hidden;
        if (!box.hidden) area.focus();
      };
      area.oninput = () => {
        if (area.value.trim()) notes[noteId] = area.value; else delete notes[noteId];
        noteButton.classList.toggle('has-note', !!notes[noteId]);
        persist();
      };
      noteButton.classList.toggle('has-note', !!notes[noteId]);
      head.append(noteButton, mark);
      {
        // Najpierw czytanie całości, potem poprawki: dopóki podgląd nie był otwarty, przycisk jest dużym „krokiem 1”.
        const preview = el('button', { type: 'button', className: 'first-read' });
        const show = () => {
          const read = !!seen[noteId];
          const { preview: name, read: ask } = place.kind;
          preview.classList.toggle('read', read);
          preview.replaceChildren(
            el('b', { textContent: read ? name : 'Krok 1: ' + ask }),
            el('span', { textContent: read ? '✓ przeczytane, otwórz ponownie' : 'Dopiero potem poprawiaj. W całości dużo łatwiej wyłapać błędy.' }),
          );
        };
        preview.onclick = () => {
          seen[noteId] = 1;
          persist();
          show();
          openPreview(place, ordered);
        };
        show();
        const names = place.kind.speakers(rows);
        head.append(preview, ...(names.length ? [castBar(place.kind.castLabel, names)] : []), list);
      }
      head.append(box);
    }
    if (place.search && shown < rows.length) {
      const all = el('button', { textContent: place.kind.showAll });
      all.onclick = () => {
        filter = 'all'; season = ''; gender = ''; klass = ''; page = 0; query = place.search;
        $('#search').value = query;
        $('#gender').value = ''; $('#gender').classList.remove('on');
        for (const other of $('#filters').children) other.classList.toggle('on', other.dataset.filter === 'all');
        applyFilters();
        scrollTo(0, 0);
      };
      head.append(all);
    }
    return head;
  }

  // Jedna postać z przyciskami płci. Zmiana dotyczy wszystkich jej kwestii.
  class CastChip {
    constructor(name, onChange) {
      this.name = name;
      this.onChange = onChange;
      this.node = el('span');
      this.draw();
    }
    draw() {
      const { name } = this, now = cast.genderOf(name);
      this.node.className = 'cast-chip ' + now.kind + (cast.isMine(name) ? ' mine' : '');
      this.node.title = cast.isMine(name) ? 'Twoja zmiana, jeszcze niewysłana' : '';
      const buttons = cast.has(name) ? Gender.all.map((gender) => {
        const button = el('button', { type: 'button', textContent: gender.sign, className: gender === now ? 'on' : '',
                                      title: gender === now ? 'Teraz: ' + gender.label : 'Ustaw: ' + gender.label });
        button.setAttribute('aria-pressed', String(gender === now));
        button.onclick = () => {
          const target = gender === now ? Gender.of('') : gender;
          if (target === now) return;
          cast.set(name, target);
          this.draw();
          this.onChange();
        };
        return button;
      }) : [el('small', { textContent: 'nie ma na liście', title: 'Tej postaci nie ma jeszcze na wspólnej liście' })];
      this.node.replaceChildren(el('span', { className: 'cast-name', textContent: name }), ...buttons);
    }
  }
  function castBar(label, names, onChange = castChanged) {
    return el('div', { className: 'cast-bar' }, [el('span', { className: 'cast-label', textContent: label + ':' }),
      ...names.map((name) => new CastChip(name, onChange).node)]);
  }
  // Po zmianie płci odświeża się wszystko, co ją pokazuje: lista, filtry, liczniki i otwarty panel.
  function castChanged() {
    persist();
    updateCounters();
    castPanel.draw();
    if (!snapshot || !current || atHome()) return;
    if (gender) { applyFilters(); return; }
    const y = scrollY;
    renderPage();
    scrollTo(0, y);
  }
  async function showCharacterLines(name) {
    castPanel.dialog.close();
    history.pushState(null, '', '#dialogi-cutscenki');
    await openCategory('dialogi-cutscenki');
    klass = name;
    page = 0;
    applyFilters();
    scrollTo(0, 0);
  }

  // Okno „Postacie”: wszystkie postacie z liczbą kwestii i płcią do ustawienia jednym kliknięciem.
  class CastPanel {
    constructor() {
      this.dialog = $('#cast');
      this.counts = new Map();
      this.filtered = '';
      $('#cast-search').oninput = () => this.draw();
      $('#cast-mode').onchange = () => this.draw();
      $('#cast-close').onclick = () => this.dialog.close();
      $('#cast-send').onclick = () => { this.dialog.close(); openSendDialog(); };
    }
    async open() {
      this.dialog.showModal();
      $('#cast-list').replaceChildren(el('p', { textContent: 'Liczę kwestie…' }));
      try {
        const rows = (await loadCategory('dialogi-cutscenki')).rows;
        this.counts = new Map();
        for (const row of rows) {
          const name = speakerOf(row);
          if (name !== NOBODY) this.counts.set(name, (this.counts.get(name) || 0) + 1);
        }
      } catch { /* bez liczników lista nadal działa */ }
      this.draw();
    }
    draw() {
      if (!this.dialog.open) return;
      const needle = $('#cast-search').value.trim().toLocaleLowerCase('pl'), mode = $('#cast-mode').value;
      const list = $('#cast-list'), top = list.scrollTop;
      const names = cast.names().filter((name) => {
        const entry = cast.roster.characters.get(name);
        if (needle && ![name, ...entry.aliases].some((word) => word.toLocaleLowerCase('pl').includes(needle))) return false;
        if (mode === 'unknown') return !cast.genderOf(name).id;
        return mode === 'mine' ? cast.isMine(name) : true;
      }).sort((a, b) => (this.counts.get(b) || 0) - (this.counts.get(a) || 0) || collator.compare(a, b));
      list.replaceChildren(...names.map((name) => {
        const aliases = cast.roster.characters.get(name).aliases, lines = this.counts.get(name) || 0;
        const show = el('button', { type: 'button', className: 'cast-lines', textContent: lines.toLocaleString('pl') + ' kwestii', disabled: !lines,
                                    title: 'Pokaż kwestie tej postaci w Dialogach' });
        show.onclick = () => showCharacterLines(name);
        return el('div', { className: 'cast-row' }, [
          el('div', { className: 'cast-who' }, [el('b', { textContent: name }), ...(aliases.length ? [el('small', { textContent: 'też: ' + aliases.join(', ') })] : [])]),
          show, new CastChip(name, castChanged).node,
        ]);
      }));
      list.scrollTop = top;
      if (!names.length) list.replaceChildren(el('p', { textContent: 'Nie ma takich postaci.' }));
      const pending = cast.pending().length;
      $('#cast-count').textContent = 'Postaci: ' + names.length + ' z ' + cast.names().length;
      $('#cast-send').disabled = !pending;
      $('#cast-send').textContent = pending ? 'Wyślij płeć postaci (' + pending + ')' : 'Wyślij płeć postaci';
    }
  }
  const castPanel = new CastPanel();

  // Skille można zawęzić do jednej klasy postaci.
  let klass = '';
  // Tworzony tutaj, a nie w index.html: przeglądarka może mieć w pamięci starszy HTML.
  if (!$('#classes')) $('#message').before(el('div', { id: 'classes', hidden: true }));
  const CLASS_EXTRA = { efekty: '✨ Buffy i debuffy', npc: '👹 Potwory i NPC', inne: 'Inne' };
  function classOf(key) {
    const match = /^SkillString_STR_SKILL_PC_([A-Z]+)_/.exec(key);
    if (match && CLASSES[match[1]]) return match[1];
    if (key.startsWith('SkillAbnormalString_')) return 'efekty';
    if (key.startsWith('SkillString_SkillString_NPC_')) return 'npc';
    return 'inne';
  }
  // Dialogi zawęża się tak samo, ale do postaci, która mówi.
  const NOBODY = '?';
  function speakerOf(row) {
    const name = readNotes(row.uw).name;
    if (name) return cast.canonical(name);
    const match = /^CutsceneSubtitle_[A-Z]+\d+_(.+?)_\d+_cv_text$/.exec(row.key);
    return match ? cast.canonical(match[1].replace(/_\d+$/, '')) : NOBODY;
  }
  // Pasek zawężania pod kategorią. Kategoria ma swój obiekt filtra, a reszta programu pyta go
  // tylko o keyOf() i render(); kategoria bez filtra dostaje NoFilter, który niczego nie pokazuje.
  class NoFilter {
    shown = false;
    keyOf() { return ''; }
    render() {}
  }
  class RowFilter extends NoFilter {
    shown = true;
    count(rows) {
      const counts = new Map();
      for (const row of rows) { const id = this.keyOf(row); counts.set(id, (counts.get(id) || 0) + 1); }
      return counts;
    }
    pick(id) { klass = id; page = 0; applyFilters(); }
    chip(id, text) {
      const button = el('button', { textContent: text, className: id === klass ? 'on' : '' });
      button.onclick = () => this.pick(id);
      return button;
    }
    label(name, count) { return name + ' (' + count.toLocaleString('pl') + ')'; }
  }
  // Skille: klasa postaci, a dla reszty efekty, NPC i inne.
  class ClassFilter extends RowFilter {
    keyOf(row) { return classOf(row.key); }
    options() {
      return [...Object.entries(CLASSES).map(([id, name]) => [id, id === 'COMMON' ? 'Wspólne' : '⚔ ' + name]), ...Object.entries(CLASS_EXTRA)];
    }
    render(box, rows) {
      const counts = this.count(rows);
      box.replaceChildren(this.chip('', 'Wszystkie klasy'),
        ...this.options().filter(([id]) => counts.has(id)).map(([id, name]) => this.chip(id, this.label(name, counts.get(id)))));
    }
  }
  // Dialogi: postać, która mówi. Najczęstsze jako przyciski, resztę w liście.
  class SpeakerFilter extends RowFilter {
    top = 12;
    keyOf(row) { return speakerOf(row); }
    render(box, rows) {
      const counts = this.count(rows);
      const named = [...counts].filter(([name]) => name !== NOBODY).sort((a, b) => b[1] - a[1]);
      const top = named.slice(0, this.top), rest = named.slice(this.top).sort((a, b) => a[0].localeCompare(b[0], 'pl'));
      const nodes = [this.chip('', 'Wszystkie postacie'), ...top.map(([name, count]) => this.chip(name, '💬 ' + this.label(name, count)))];
      if (rest.length) {
        const select = el('select', { className: rest.some(([name]) => name === klass) ? 'on' : '' }, [
          el('option', { value: '', textContent: 'Więcej postaci (' + rest.length + ')…' }),
          ...rest.map(([name, count]) => el('option', { value: name, textContent: this.label(name, count), selected: name === klass })),
        ]);
        select.onchange = () => this.pick(select.value);
        nodes.push(select);
      }
      if (counts.has(NOBODY)) nodes.push(this.chip(NOBODY, this.label('Nie wiadomo, kto mówi', counts.get(NOBODY))));
      box.replaceChildren(...nodes);
    }
  }
  const NO_FILTER = new NoFilter();
  const FILTERS = { 'skille': new ClassFilter(), 'dialogi-cutscenki': new SpeakerFilter() };
  const filterOf = (slug) => FILTERS[slug] || NO_FILTER;
  const inClass = (row) => !klass || filterOf(current).keyOf(row) === klass;
  function renderClasses() {
    const box = $('#classes'), rowFilter = filterOf(current);
    box.hidden = !rowFilter.shown;
    if (box.hidden) { klass = ''; return; }
    rowFilter.render(box, loaded.get(current).rows);
  }

  // Przeskakiwanie po całych questach (cutscenkach, skillach): pasek na dole i Alt+strzałki.
  let jumpList = [], pinned = null;
  const jumpCount = el('span', { className: 'jump-count' });
  const jumpPrev = el('button', { type: 'button', title: 'Alt + strzałka w górę' });
  const jumpNext = el('button', { type: 'button', title: 'Alt + strzałka w dół' });
  const jumpBar = el('div', { id: 'jump', hidden: true }, [jumpPrev, jumpCount, jumpNext]);
  document.body.append(jumpBar);
  const top = () => $('header').offsetHeight + 8;
  function jumpIndex() {
    if (pinned && Math.abs(scrollY - pinned.y) < 4) return jumpList.findIndex((item) => item.id === pinned.id);
    const heads = [...document.querySelectorAll('#rows .group[data-id]')];
    let id = null;
    for (const head of heads) if (head.getBoundingClientRect().top <= top() + 40) id = head.dataset.id;
    if (id) return jumpList.findIndex((item) => item.id === id);
    const first = jumpList.findIndex((item) => item.page >= page);
    return (first < 0 ? jumpList.length : first) - 1;
  }
  function updateJump() {
    jumpBar.hidden = !jumpList.length;
    if (jumpBar.hidden) return;
    const index = jumpIndex();
    jumpCount.textContent = Math.max(index + 1, 1).toLocaleString('pl') + ' z ' + jumpList.length.toLocaleString('pl');
    const near = (step) => (jumpList[index + step] || jumpList[Math.max(index, 0)]).kind.jump;
    jumpPrev.textContent = '◀ ' + near(-1)[0];
    jumpNext.textContent = near(1)[1] + ' ▶';
    jumpPrev.disabled = index <= 0;
    jumpNext.disabled = index >= jumpList.length - 1;
  }
  function jump(step) {
    const target = jumpList[jumpIndex() + step];
    if (!target) return;
    if (target.page !== page) { page = target.page; renderPage(); }
    const head = [...document.querySelectorAll('#rows .group[data-id]')].find((node) => node.dataset.id === target.id);
    if (!head) return;
    scrollTo(0, head.getBoundingClientRect().top + scrollY - top());
    pinned = { id: target.id, y: scrollY };
    updateJump();
  }
  function buildJump() {
    jumpList = [];
    pinned = null;
    const seen = new Set();
    pageList.forEach((rows, index) => {
      for (const row of rows) {
        const place = placeOf(row.key);
        if (place && !place.big && !seen.has(place.id)) { seen.add(place.id); jumpList.push({ id: place.id, kind: place.kind, page: index }); }
      }
    });
  }
  jumpPrev.onclick = () => jump(-1);
  jumpNext.onclick = () => jump(1);
  addEventListener('scroll', () => { if (!jumpBar.hidden) updateJump(); }, { passive: true });
  addEventListener('keydown', (event) => {
    if (!event.altKey || jumpBar.hidden || document.querySelector('dialog[open]')) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    jump(event.key === 'ArrowDown' ? 1 : -1);
  });

  // Podgląd całości tak, jak czyta to gracz: rozmowa kwestia po kwestii albo okno questa.
  const previewDialog = el('dialog', { id: 'preview' });
  document.body.append(previewDialog);
  const clean = (text) => text.replace(/<\/?[^<>]*>/g, '')
    .replace(/\{pcname\}/gi, '⟨imię gracza⟩').replace(/\{[^{}]*\}|%[sd]/g, '⟨…⟩');
  function editFromPreview(row) {
    previewDialog.close();
    const find = () => [...document.querySelectorAll('#rows .row')].find((card) => card.dataset.key === row.key);
    let card = find();
    if (!card) {
      filter = 'all'; season = ''; gender = ''; klass = ''; page = 0; query = row.key;
      $('#search').value = query;
      $('#gender').value = ''; $('#gender').classList.remove('on');
      for (const button of document.querySelectorAll('#filters button')) button.classList.toggle('on', button.dataset.filter === 'all');
      applyFilters();
      card = find();
    }
    if (!card) return;
    card.scrollIntoView({ block: 'center' });
    card.querySelector('textarea.polish').focus({ preventScroll: true });
  }
  function openPreview(place, rows) {
    const scene = place.kind.conversation;
    let english = false, visible = scene ? 1 : rows.length, editing = null;
    // Edycja w okienku: jedno pole naraz, zapis idzie tą samą drogą co pisanie na liście.
    const dirty = () => editing && editing.value !== valueOf(editing.row).pl;
    const mayLeave = () => !dirty() || confirm('Masz niezapisaną zmianę w tym okienku. Porzucić ją?');
    const fit = (field) => { field.style.height = 'auto'; field.style.height = (field.scrollHeight + 4) + 'px'; };
    const redraw = () => {
      const y = content.scrollTop;
      previewDialog.classList.toggle('editing', !!editing);
      draw();
      const field = content.querySelector('.q-editor textarea');
      if (field) fit(field);
      content.scrollTop = y;
    };
    const startEdit = (row) => {
      if (!mayLeave()) return;
      editing = { row, value: valueOf(row).pl };
      redraw();
      const field = content.querySelector('.q-editor textarea');
      field.focus({ preventScroll: true });
      const box = field.closest('.q-line, .bubble');
      content.scrollTop += box.getBoundingClientRect().top - content.getBoundingClientRect().top - 8;
    };
    const save = () => {
      const { row, value } = editing;
      editing = null;
      const area = [...document.querySelectorAll('#rows .row')].find((card) => card.dataset.key === row.key)?.querySelector('textarea.polish');
      if (area) { area.value = value; area.dispatchEvent(new Event('input')); } else setValue(row, 'pl', value);
      showGroupsDone();
      redraw();
    };
    function editor(row) {
      const field = el('textarea', { value: editing.value, lang: 'pl', spellcheck: true });
      const problems = el('div', { className: 'q-errors' });
      const check = () => { problems.textContent = field.value === row.pl ? '' : Core.validate(row.key, row.en, field.value).join('\n'); };
      field.oninput = () => { editing.value = field.value; fit(field); check(); };
      field.onkeydown = (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); save(); }
      };
      check();
      return el('div', { className: 'q-editor' }, [
        el('div', { className: 'q-editor-pair' }, [
          el('div', {}, [el('small', { textContent: 'Angielski (oryginał)' }), highlighted(row.en)]),
          el('div', {}, [el('small', { textContent: 'Polski' }), field]),
        ]),
        problems,
        el('div', { className: 'q-editor-buttons' }, [
          button('💾 Zapisz', save, true),
          button('Anuluj', () => { editing = null; redraw(); }),
          button('Przejdź do tekstu ↗', () => { if (mayLeave()) { editing = null; editFromPreview(row); } }),
        ]),
      ]);
    }
    const content = el('div', { className: 'preview-content' });
    const textOf = (row) => clean(english ? row.en : valueOf(row).pl);
    const button = (text, action, primary) => {
      const node = el('button', { type: 'button', textContent: text, className: primary ? 'primary' : '' });
      node.onclick = action;
      return node;
    };
    const next = button('Dalej ▶', () => { visible = Math.min(rows.length, visible + 1); draw(); }, true);
    const all = button('Pokaż całą', () => { visible = rows.length; draw(); });
    const again = button('Od początku', () => { visible = 1; draw(); });
    const language = button('', () => { english = !english; draw(); });
    function draw() {
      language.textContent = english ? 'PL Pokaż po polsku' : 'EN Pokaż po angielsku';
      if (scene) {
        const speakers = [...new Set(rows.map(speakerOf))];
        content.replaceChildren(...rows.slice(0, visible).map((row) => {
          const who = speakerOf(row);
          const sex = genderOfRow(row), sign = ' ' + sex.sign + ' ' + (sex.id || 'płeć nieznana');
          return el('div', { className: 'bubble' + (speakers.indexOf(who) % 2 ? ' right' : '') }, [
            el('div', { className: 'bubble-head' }, [
              el('b', { textContent: who === NOBODY ? '???' : who }),
              el('small', { textContent: sign }),
              ...(editing?.row === row ? [] : [button('✏ Edytuj', () => startEdit(row))]),
            ]),
            editing?.row === row ? editor(row) : el('span', { textContent: textOf(row) }),
          ]);
        }));
        next.disabled = all.disabled = visible >= rows.length;
        content.scrollTop = content.scrollHeight;
      } else {
        content.replaceChildren(...rows.map((row) => {
          const place = placeOf(row.key), type = place.kind.lineClass(place);
          const nodes = [el('div', { className: 'q-head' }, [el('small', { textContent: place.label }), ...(editing?.row === row ? [] : [button('✏ Edytuj', () => startEdit(row))])])];
          nodes.push(editing?.row === row ? editor(row) : el('span', { textContent: place.kind.linePrefix(place) + textOf(row) }));
          return el('div', { className: 'q-line ' + type }, nodes);
        }));
      }
    }
    const names = place.kind.speakers(rows);
    const refresh = () => { const top = content.scrollTop; draw(); content.scrollTop = top; };
    previewDialog.replaceChildren(
      el('h2', { textContent: place.kind.previewTitle(place) }),
      ...(names.length ? [castBar(place.kind.castLabel, names, () => { castChanged(); refresh(); })] : []),
      content,
      el('div', { className: 'preview-buttons' }, [...(scene ? [again, all] : []), language,
        button('Zamknij', () => { if (mayLeave()) previewDialog.close(); }), ...(scene ? [next] : [])]),
    );
    previewDialog.oncancel = (event) => { if (!mayLeave()) event.preventDefault(); };
    previewDialog.classList.remove('editing');
    draw();
    previewDialog.showModal();
    content.scrollTop = 0;
    if (scene) next.focus();
  }

  function showGroupsDone() {
    for (const head of document.querySelectorAll('#rows .group')) head.showDone?.();
  }

  function applyFilters() {
    const data = loaded.get(current);
    if (!data) return;
    const needle = query.toLocaleLowerCase('pl');
    const tests = {
      all: () => true,
      changed: (row) => !!edits[row.key],
      review: (row) => statuses[row.key] === 'review',
      done: (row) => statuses[row.key] === 'done',
      error: (row) => errorsOf(row).length > 0,
      conflict: isConflict,
    };
    renderSeasonSelect();
    renderClasses();
    matches = data.rows.filter((row) => inClass(row) && tests[filter](row) && inSeason(row, season) && inGender(row, gender) && (!needle
      || row.key.toLocaleLowerCase('pl').includes(needle)
      || row.en.toLocaleLowerCase('pl').includes(needle)
      || valueOf(row).pl.toLocaleLowerCase('pl').includes(needle))).sort(byPlace);
    pageList = paginate(matches);
    buildJump();
    renderPage();
  }

  function renderPage() {
    const pages = pageList.length;
    page = Math.min(page, pages - 1);
    const nodes = [];
    let previous;
    for (const row of pageList[page]) {
      const place = placeOf(row.key);
      if (place && place.id !== previous) nodes.push(groupHeader(place));
      previous = place?.id;
      nodes.push(renderRow(row));
    }
    $('#rows').replaceChildren(...nodes);
    say(matches.length ? 'Teksty: ' + matches.length.toLocaleString('pl') : 'Nic tu nie ma przy tym filtrze i wyszukiwaniu.');
    $('#pager').hidden = pages < 2;
    $('#page').textContent = (page + 1) + ' z ' + pages;
    updateJump();
    $('#prev').disabled = page === 0;
    $('#next').disabled = page === pages - 1;
  }

  function highlighted(text) {
    const box = el('div', { className: 'english' });
    let at = 0;
    for (const match of text.matchAll(Core.tokens())) {
      box.append(text.slice(at, match.index), el('span', { className: 'token', textContent: match[0] }));
      at = match.index + match[0].length;
    }
    box.append(text.slice(at));
    return box;
  }

  function renderRow(row) {
    const card = el('div', { className: 'row' });
    card.dataset.key = row.key;
    const area = el('textarea', { className: 'polish', value: valueOf(row).pl, lang: 'pl', spellcheck: true });
    const errors = el('div', { className: 'errors' });
    const length = el('span', { className: 'length' });
    const review = el('button', { textContent: 'Do korekty', className: 'status-review' });
    const done = el('button', { textContent: 'Gotowe', className: 'status-done' });
    const revert = el('button', { textContent: 'Cofnij moją zmianę' });
    const waiting = el('span', { className: 'tag comment', textContent: '⏳ Wysłane, czeka na Kashello' });
    const metaButton = el('button', { textContent: 'Płeć i forma' });
    const choice = (options) => el('select', {}, options.map(([value, label]) => el('option', { value, textContent: label })));
    const who = choice([['', '—'], ['kobieta', '♀ kobieta'], ['mężczyzna', '♂ mężczyzna'], ['nie wiadomo', '? nie wiadomo']]);
    const form = choice([['', '—'], ['żeńska', 'żeńska (widziałam)'], ['męska', 'męska (widziałem)'], ['bez płci', 'bez płci (udało się)']]);
    const comment = el('input', { type: 'text', placeholder: 'np. sprawdzone w grze, screen w pull requeście' });
    const meta = el('div', { className: 'meta', hidden: true }, [
      el('label', {}, ['Kto mówi', who]),
      el('label', {}, ['Jak to pisać', form]),
      el('label', { className: 'grow' }, ['Komentarz (skąd to wiadomo)', comment]),
    ]);
    const tags = el('div', { className: 'tags' });
    function fillMeta() {
      const notes = readNotes(valueOf(row).uw);
      who.value = notes.who;
      form.value = notes.form;
      comment.value = notes.comment;
    }
    function showTags() {
      const notes = readNotes(valueOf(row).uw), found = [];
      const tag = (kind, text) => found.push(el('span', { className: 'tag ' + kind, textContent: text }));
      if (notes.name) {
        const speaker = cast.canonical(notes.name), sex = speakerGender(speaker, notes.known);
        tag(sex.kind, sex.sign + ' Mówi: ' + speaker + ' — ' + (sex.id || 'płeć nieznana') + (cast.isMine(speaker) ? ' (Twoja zmiana)' : ''));
      } else if (notes.auto) tag('comment', notes.auto);
      if (notes.who) {
        const own = Gender.of(notes.who) || Gender.of('');
        tag(own.kind, own.sign + ' Według tłumaczy: ' + notes.who);
      }
      if (notes.form) tag('form', 'Forma: ' + notes.form);
      if (notes.comment) tag('comment', '💬 ' + notes.comment);
      tags.replaceChildren(...found);
    }
    const conflict = el('div');
    const others = el('div');
    card.showTaken = () => {
      const mine = edits[row.key]?.sent?.pr;
      others.replaceChildren(...(taken[row.key] || []).filter((other) => other.pr !== mine).map((other) => el('div', { className: 'taken' }, [
        '⚠ ' + other.nick + ' już to poprawia' + (other.at ? ' · ' + when(other.at) : '') + ':',
        el('div', { className: 'theirs', textContent: other.pl }),
        el('a', { href: 'https://github.com/' + REPO + '/pull/' + Number(other.pr), target: '_blank', rel: 'noopener', textContent: 'Zobacz tę wysyłkę' }),
      ])));
    };
    card.showTaken();

    function refresh() {
      const value = valueOf(row), changed = !!edits[row.key], status = statuses[row.key];
      const found = changed || filter === 'error' ? errorsOf(row) : [];
      card.className = 'row' + (found.length ? ' error' : isConflict(row) ? ' conflict'
        : status ? ' ' + status : changed ? ' changed' : '');
      errors.textContent = found.join('\n');
      const have = [...value.pl].length, source = [...row.en].length;
      length.textContent = 'PL ' + have + ' / EN ' + source + ' znaków';
      length.classList.toggle('long', have > source * 1.4 + 10);
      review.classList.toggle('on', status === 'review');
      done.classList.toggle('on', status === 'done');
      revert.hidden = !changed;
      waiting.hidden = !isWaiting(edits[row.key]);
      const sentAt = when(edits[row.key]?.sent?.at);
      waiting.textContent = '⏳ Wysłane' + (sentAt ? ' ' + sentAt : '') + ', czeka na Kashello';
      showTags();
      conflict.replaceChildren();
      if (isConflict(row)) {
        const mine = el('button', { textContent: 'Zostaw moje' });
        const theirs = el('button', { textContent: 'Weź z GitHuba' });
        mine.onclick = () => {
          Object.assign(edits[row.key], { en: row.en, base: { pl: row.pl, uw: row.uw } });
          setValue(row, 'pl', edits[row.key].pl);
          refresh();
        };
        theirs.onclick = () => reset();
        conflict.append(el('div', { className: 'conflict-box' }, [
          edits[row.key].en !== row.en
            ? 'Od czasu Twojej poprawki zmienił się angielski oryginał. Sprawdź, czy poprawka nadal pasuje.'
            : 'Ten tekst zmienił się na GitHubie w trakcie Twojej poprawki. Teraz brzmi tak:',
          el('div', { className: 'theirs', textContent: row.pl }), mine, theirs,
        ]));
      }
    }

    function reset() {
      delete edits[row.key];
      if (statuses[row.key] === 'done') delete statuses[row.key];
      showGroupsDone();
      persist();
      updateCounters();
      area.value = row.pl;
      fillMeta();
      refresh();
    }
    function mark(status) {
      if (statuses[row.key] === status) delete statuses[row.key]; else statuses[row.key] = status;
      persist();
      refresh();
      showGroupsDone();
    }

    area.oninput = () => { setValue(row, 'pl', area.value); refresh(); };
    card.onkeydown = (event) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat) return;
      event.preventDefault();
      statuses[row.key] = 'done';
      persist();
      refresh();
      showGroupsDone();
      let next = card.nextElementSibling;
      while (next && !next.classList.contains('row')) next = next.nextElementSibling;
      if (!next && page + 1 < pageList.length) {
        page++;
        renderPage();
        next = $('#rows .row');
      }
      if (!next) { say('To był ostatni tekst na tej liście.'); return; }
      const field = next.querySelector('textarea');
      field.focus({ preventScroll: true });
      next.scrollIntoView({ block: 'center' });
    };
    meta.oninput = () => {
      const notes = { auto: readNotes(valueOf(row).uw).auto, who: who.value, form: form.value, comment: comment.value };
      setValue(row, 'uw', writeNotes(notes));
      refresh();
    };
    metaButton.onclick = () => { meta.hidden = !meta.hidden; };
    fillMeta();
    review.onclick = () => mark('review');
    done.onclick = () => mark('done');
    revert.onclick = reset;

    card.append(
      el('div', {}, [
        ...(placeOf(row.key) ? [el('span', { className: 'part', textContent: placeOf(row.key).label })] : []),
        el('span', { className: 'key', textContent: row.key }),
        ...(seasonOf.get(row.key) || []).map((tag) => el('span', {
          className: tag.typ === 'nowe' ? 'badge' : 'badge changed-english',
          textContent: tag.nazwa + (tag.typ === 'nowe' ? ' · nowy' : ' · zmieniony angielski'),
        }))]),
      el('div', { className: 'pair' }, [
        el('div', {}, [el('div', { className: 'label', textContent: 'Angielski (oryginał)' }), highlighted(row.en)]),
        el('div', {}, [el('div', { className: 'label', textContent: 'Polski' }), area]),
      ]),
      tags, others, meta, errors, conflict,
      el('div', { className: 'foot' }, [done, review, metaButton, revert, waiting, length]),
    );
    refresh();
    return card;
  }

  async function senderReady() {
    try {
      const response = await fetch(SENDER + '/status', { signal: AbortSignal.timeout(5000), cache: 'no-store' });
      return response.ok && (await response.json()).ok === true;
    } catch { return false; }
  }

  async function toJpeg(file) {
    const image = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = el('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  let addScreens = null;  // ustawiane, gdy widać formularz wysyłki; obsługuje Ctrl+V
  document.addEventListener('paste', (event) => {
    if (!addScreens || !$('#dialog').open) return;
    const images = [...(event.clipboardData?.files || [])].filter((file) => file.type.startsWith('image/'));
    if (!images.length) return;
    event.preventDefault();
    addScreens(images);
  });

  // Rodzaj wysyłki: własny adres u pośrednika, własne dane i własny sposób oznaczania „wysłane”.
  class Submission {
    constructor(items) { this.items = items; }
    get size() { return this.items.length; }
    unsent() { return this.items; }
    body(part) { return { items: part }; }
    markSent() {}
  }
  class TextSubmission extends Submission {
    endpoint = '/poprawki';
    perSend = PER_SEND;
    unsent() { return this.items.filter((change) => !isWaiting(edits[change.key])); }
    body(part) { return { changes: part }; }
    markSent(part, number) {
      for (const change of part) {
        const edit = edits[change.key];
        if (edit) edit.sent = { pr: number, at: Date.now(), pl: change.pl, uw: change.uw };
      }
    }
  }
  class CastSubmission extends Submission {
    endpoint = '/postacie';
    perSend = 200; // LIMITS.characters w edytor-serwer/server.js
    unsent() { return this.items.filter(({ name }) => cast.mine[name] && !cast.isWaiting(cast.mine[name])); }
    body(part) { return { postacie: part }; }
    markSent(part, number) { cast.markSent(part, number); }
  }

  function oneClickForm(submissions) {
    const total = submissions.reduce((sum, submission) => sum + submission.size, 0);
    const screens = [];
    let nickValue = '';
    try { nickValue = localStorage.getItem('aion2pl.nick') || ''; } catch { /* bez zapamiętanego nicku */ }
    const nick = el('input', { type: 'text', placeholder: 'Twój nick', maxLength: 40, value: nickValue });
    const trap = el('input', { type: 'text', name: 'strona', tabIndex: -1, autocomplete: 'off', hidden: true });
    const why = el('textarea', { rows: 3, maxLength: 2000, lang: 'pl', spellcheck: true,
      placeholder: 'np. w grze to przycisk, a nie nazwa miejsca / literówka / tak mówi ta postać w innych questach' });
    const thumbs = el('div', { className: 'thumbs' });
    const picker = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    const pick = el('button', { type: 'button', textContent: 'Wybierz plik' });
    const status = el('div', { className: 'warning', role: 'status' });
    const submit = el('button', { type: 'button', className: 'primary', textContent: 'Wyślij do Kashello (' + total + ')' });
    function draw() {
      thumbs.replaceChildren(...screens.map((data, index) => {
        const remove = el('button', { type: 'button', textContent: 'Usuń' });
        remove.onclick = () => { screens.splice(index, 1); draw(); };
        return el('figure', {}, [el('img', { src: data, alt: 'Screen ' + (index + 1) }), remove]);
      }));
    }
    addScreens = async (files) => {
      status.textContent = '';
      for (const file of files) {
        if (screens.length >= 3) { status.textContent = 'Można dołączyć najwyżej 3 screeny.'; break; }
        try { screens.push(await toJpeg(file)); } catch { status.textContent = 'Tego pliku nie da się wczytać jako obrazka.'; }
      }
      draw();
    };
    pick.onclick = () => picker.click();
    picker.onchange = () => { addScreens([...picker.files]); picker.value = ''; };
    const form = el('div', { className: 'oneclick' }, [
      nick, trap,
      el('label', { className: 'why' }, ['💬 Dlaczego ta poprawka? (nieobowiązkowe, ale pomaga Kashello zdecydować)', why]),
      el('div', { className: 'drop' }, [
        '📸 Masz screena z gry? Wklej go tutaj: Ctrl+V (nieobowiązkowe, najwyżej 3).', el('br'), pick, picker, thumbs,
      ]),
      submit, status,
    ]);
    submit.onclick = async () => {
      if (nick.value.trim().length < 2) { status.textContent = 'Wpisz nick.'; nick.focus(); return; }
      try { localStorage.setItem('aion2pl.nick', nick.value.trim()); } catch { /* trudno */ }
      submit.disabled = true;
      // Serwer przyjmuje najwyżej PER_SEND poprawek naraz, więc większa wysyłka idzie w kilku częściach,
      // każda jako osobny pull request. Po przerwie „Wyślij” wysyła tylko to, co jeszcze nie poszło.
      // Każdy rodzaj wysyłki idzie na swój adres, a duża wysyłka w kilku częściach, każda jako osobny pull request.
      const parts = submissions.flatMap((submission) => {
        const unsent = submission.unsent(), pieces = [];
        for (let at = 0; at < unsent.length; at += submission.perSend) pieces.push({ submission, part: unsent.slice(at, at + submission.perSend) });
        return pieces;
      });
      const links = [];
      try {
        for (const [index, { submission, part }] of parts.entries()) {
          status.textContent = parts.length > 1 ? 'Wysyłam część ' + (index + 1) + ' z ' + parts.length + '…' : 'Wysyłam…';
          const response = await fetch(SENDER + submission.endpoint, {
            method: 'POST', signal: AbortSignal.timeout(90000), headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nick: nick.value, why: why.value, strona: trap.value, ...submission.body(part),
                                   screens: index ? [] : screens.map((data) => data.split(',')[1]) }),
          });
          const answer = await response.json();
          if (!response.ok) throw new Error(answer.error || 'Nie udało się wysłać.');
          screens.length = 0; // screeny idą tylko z pierwszą częścią
          if (answer.number) {
            submission.markSent(part, answer.number);
            persist();
          }
          links.push(answer.url);
        }
        addScreens = null;
        form.replaceWith(el('div', { className: 'done-box' }, [
          el('p', { textContent: '✅ Wysłane, dzięki! Poprawki czekają, aż Kashello je przejrzy.' }),
          ...links.map((url, index) => el('a', { href: url, target: '_blank', rel: 'noopener',
            textContent: links.length > 1 ? 'Zobacz wysyłkę ' + (index + 1) + ' z ' + links.length : 'Zobacz swoją wysyłkę' })),
        ]));
      } catch (error) {
        submit.disabled = false;
        draw();
        const reason = error instanceof TypeError || error.name === 'TimeoutError'
          ? 'Brak odpowiedzi serwera. Spróbuj za chwilę albo użyj wysyłki ręcznej niżej.' : error.message;
        status.textContent = (links.length ? 'Wysłano ' + links.length + ' z ' + parts.length + ' części. Kliknij „Wyślij”, żeby dosłać resztę. ' : '') + reason;
      } finally {
        updateCounters();
        applyFilters();
        castPanel.draw();
        loadTaken();
      }
    };
    return form;
  }

  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function openSendDialog() {
    const body = $('#dialog-body');
    addScreens = null;
    body.replaceChildren(el('p', { textContent: 'Sprawdzam najnowszą wersję tekstów na GitHubie…' }));
    $('#dialog').showModal();
    try {
      await takeSnapshot();
      renderCategories();
      const problems = [], folders = new Map(), orphans = [];
      const slugs = new Set(Object.values(edits).map((edit) => edit.kat));
      for (const slug of slugs) await loadCategory(slug);
      // Po patchu klucz mógł trafić do innej kategorii, więc szukamy go we wszystkich wczytanych.
      const where = new Map();
      for (const [slug, data] of loaded) for (const row of data.rows) where.set(row.key, { slug, row });
      for (const [key, edit] of Object.entries(edits)) {
        const hit = where.get(key);
        if (!hit) { orphans.push(key); continue; }
        if (isWaiting(edit)) continue;
        const found = isConflict(hit.row)
          ? ['tekst zmienił się na GitHubie — wybierz „Zostaw moje” albo „Weź z GitHuba”']
          : Core.validate(key, hit.row.en, edit.pl);
        if (found.length) { problems.push(key + ': ' + found.join(' ')); continue; }
        const files = folders.get(hit.slug) || folders.set(hit.slug, new Map()).get(hit.slug);
        const changes = files.get(hit.row.path) || files.set(hit.row.path, new Map()).get(hit.row.path);
        changes.set(key, { pl: edit.pl, uw: edit.uw });
      }

      const castItems = cast.available ? cast.pending() : [];
      const parts = [];
      if (problems.length) {
        parts.push(el('p', { className: 'warning', textContent: 'Te poprawki nie wejdą do wysyłki, dopóki ich nie poprawisz (' + problems.length + '):' }));
        parts.push(el('ul', {}, problems.map((text) => el('li', { textContent: text }))));
      }
      if (orphans.length) {
        const drop = el('button', { textContent: 'Usuń te poprawki' });
        drop.onclick = () => {
          if (!confirm('Usunąć ' + orphans.length + ' poprawek do tekstów, których nie ma już w grze?')) return;
          for (const key of orphans) delete edits[key];
          persist();
          updateCounters();
          openSendDialogAgain();
        };
        parts.push(el('p', { className: 'warning', textContent: 'Tych tekstów nie ma już na GitHubie: ' + orphans.join(', ') }), drop);
      }
      if (!folders.size && !castItems.length) {
        parts.push(el('p', { textContent: 'Nie ma teraz żadnych poprawek gotowych do wysłania.' }));
      } else {
        parts.push(el('p', { textContent: 'Potrzebujesz darmowego konta GitHub. Każda kategoria to osobna wysyłka.' }));
        if (castItems.length || [...folders.values()].some((files) => [...files.values()].some((changes) => [...changes]
            .some(([key, change]) => readNotes(change.uw).who !== readNotes(where.get(key).row.uw).who))))
          parts.push(el('p', { className: 'warning', textContent: '📸 Oznaczasz płeć postaci: dołącz screena z gry, na którym widać tę postać.' }));
      }
      for (const [slug, files] of folders) {
        const list = el('div', { className: 'files' });
        let count = 0;
        for (const [path, changes] of files) {
          count += changes.size;
          const before = loaded.get(slug).texts.get(path);
          const after = Core.patch(before, changes);
          const broken = Core.checkLikePR(before, after);
          if (broken.length) throw new Error('Plik ' + path + ' nie przeszedłby kontroli (' + broken[0] + '). Niczego nie pobieraj i zgłoś ten błąd.');
          const name = path.split('/').pop();
          const button = el('button', { textContent: '⬇ ' + name });
          button.onclick = () => download(name, after);
          list.append(button);
        }
        const link = el('a', { href: 'https://github.com/' + REPO + '/upload/' + BRANCH + '/tlumaczenie/' + slug,
                               target: '_blank', rel: 'noopener', textContent: 'Otwórz stronę wysyłki na GitHubie' });
        parts.push(el('div', { className: 'folder' }, [
          el('h3', { textContent: CATEGORIES[slug] + ' — poprawione teksty: ' + count }),
          el('ol', {}, [
            el('li', {}, ['Pobierz ' + (files.size > 1 ? 'wszystkie pliki:' : 'plik:'), list,
              el('div', { className: 'warning', textContent: 'Nazwa musi zostać bez zmian. Jeśli przeglądarka dopisała „(1)”, usuń to z nazwy.' })]),
            el('li', {}, [link]),
            el('li', { textContent: 'Przeciągnij ' + (files.size > 1 ? 'pobrane pliki' : 'pobrany plik') + ' na tę stronę.' }),
            el('li', { textContent: 'Kliknij zielony przycisk „Propose changes”, a potem „Create pull request”.' }),
          ]),
        ]));
      }
      if (castItems.length) {
        const { text, bad } = Roster.apply(cast.text, new Map(castItems.map((item) => [item.name, { plec: item.plec, base: item.base }])));
        if (bad.length) throw new Error('Lista postaci zmieniła się na GitHubie. Odśwież stronę.');
        const download_ = el('button', { textContent: '⬇ postacie.csv' });
        download_.onclick = () => download('postacie.csv', text);
        parts.push(el('div', { className: 'folder' }, [
          el('h3', { textContent: 'Płeć postaci: ' + castItems.length }),
          el('ol', {}, [
            el('li', {}, ['Pobierz plik:', el('div', { className: 'files' }, [download_]),
              el('div', { className: 'warning', textContent: 'Nazwa musi zostać bez zmian.' })]),
            el('li', {}, [el('a', { href: 'https://github.com/' + REPO + '/upload/' + BRANCH + '/postacie', target: '_blank', rel: 'noopener',
                                    textContent: 'Otwórz stronę wysyłki na GitHubie' })]),
            el('li', { textContent: 'Przeciągnij pobrany plik na tę stronę i kliknij „Propose changes”, a potem „Create pull request”.' }),
          ]),
        ]));
      }
      if (folders.size || castItems.length) parts.push(el('p', { className: 'hint', textContent: 'Poprawki zostaną w „Moje zmiany”, dopóki nie zostaną przyjęte. Potem znikną stąd same.' }));
      if ((folders.size || castItems.length) && await senderReady()) {
        const submissions = [];
        if (folders.size) {
          const changes = [];
          for (const files of folders.values()) for (const keys of files.values()) for (const [key, change] of keys) {
            const { row, slug } = where.get(key);
            changes.push({ key, kat: slug, en: row.en, base: { pl: row.pl, uw: row.uw }, pl: change.pl, uw: change.uw });
          }
          submissions.push(new TextSubmission(changes));
        }
        if (castItems.length) submissions.push(new CastSubmission(castItems));
        const manual = parts.filter((node) => node.classList?.contains('folder'));
        const rest = parts.filter((node) => !manual.includes(node) && !node.textContent.startsWith('Potrzebujesz darmowego konta'));
        parts.splice(0, parts.length, ...rest, oneClickForm(submissions),
          el('details', {}, [el('summary', { textContent: 'Wolisz wysłać ręcznie, z własnego konta GitHub?' }), ...manual]));
      }
      body.replaceChildren(...parts);
      if (current && snapshot.files[current]) { await loadCategory(current); applyFilters(); }
    } catch (error) {
      body.replaceChildren(el('p', { className: 'warning', textContent: error.message }));
    }
  }
  function openSendDialogAgain() { $('#dialog').close(); openSendDialog(); }

  $('#send').onclick = openSendDialog;
  const share = $('#share');
  if (share) {
    try { share.open = localStorage.getItem('aion2pl.share') !== 'hidden'; } catch { /* zostaje rozwinięte */ }
    share.addEventListener('toggle', () => {
      try { localStorage.setItem('aion2pl.share', share.open ? 'open' : 'hidden'); } catch { /* trudno */ }
    });
  }
  // Instrukcję otwiera każdy element z data-guide; po pierwszym otwarciu zachęta na starcie się wycisza.
  const showGuideState = () => document.body.classList.toggle('guide-read', !!seen.instrukcja);
  function openGuide() {
    seen.instrukcja = 1;
    persist();
    showGuideState();
    $('#guide').showModal();
    $('#guide').scrollTop = 0;
  }
  for (const node of document.querySelectorAll('#help, [data-guide]')) node.onclick = openGuide;
  showGuideState();
  $('#gender').onchange = (event) => {
    gender = event.target.value;
    event.target.classList.toggle('on', !!gender);
    page = 0;
    applyFilters();
  };
  $('#season').onchange = (event) => { season = event.target.value; page = 0; applyFilters(); };
  $('#prev').onclick = () => { page--; renderPage(); scrollTo(0, 0); };
  $('#next').onclick = () => { page++; renderPage(); scrollTo(0, 0); };
  let searchTimer;
  $('#search').oninput = (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { query = event.target.value.trim(); page = 0; applyFilters(); }, 200);
  };
  $('#filters').onclick = (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    filter = button.dataset.filter;
    for (const other of $('#filters').children) other.classList.toggle('on', other === button);
    page = 0;
    applyFilters();
  };

  (async () => {
    say('Łączę się z GitHubem…');
    try {
      await takeSnapshot();
    } catch (error) {
      say(error.message === 'Failed to fetch' ? 'Brak połączenia z GitHubem. Sprawdź internet i odśwież stronę.' : error.message, true);
      return;
    }
    const wanted = location.hash.slice(1);
    if (snapshot.files[wanted]) await openCategory(wanted); else showHome();
    checkSent();
    loadTaken();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || $('#dialog').open) return;
      checkSent();
      loadTaken();
    });
  })();
})();
