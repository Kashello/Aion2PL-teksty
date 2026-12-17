#!/usr/bin/env python3
"""Sprawdza, że w pull requeście nie zmieniono kolumn „klucz" i „angielski" w plikach CSV z tłumaczeniami.

Tłumacze wpisują tylko kolumnę „polski" (i opcjonalnie „uwagi"). Ten skrypt porównuje każdy zmieniony
plik `tlumaczenie/*.csv` z jego wersją z gałęzi bazowej i kończy błędem, jeśli zmieniono klucz albo oryginał.

Uruchamiany przez GitHub Actions (patrz .github/workflows/sprawdz-teksty.yml). Używa tylko biblioteki
standardowej. Porównanie wersji bazowej: `git show <base>:<ścieżka>`.
"""
import csv
import io
import os
import subprocess
import sys

HEADERS = ('klucz', 'angielski', 'polski', 'uwagi')
PREFIX = 'tlumaczenie/'


class RosterFile:
    """Wspólna lista postaci: wolno zmieniać tylko kolumnę „plec”, nazw, aliasów i wierszy nie."""
    PATH = 'postacie/postacie.csv'
    HEADERS = ('postac', 'plec', 'aliasy', 'uwagi')
    GENDERS = ('kobieta', 'mężczyzna', '')

    def __init__(self, base):
        self.base = base

    def changed(self):
        out = _run('git', 'diff', '--name-only', '--diff-filter=d', f'{self.base}...HEAD', '--', self.PATH)
        return out.returncode == 0 and bool(out.stdout.strip())

    def check(self):
        before = _run('git', 'show', f'{self.base}:{self.PATH}')
        if before.returncode != 0:
            return [f'{self.PATH}: nie można odczytać wersji bazowej.']
        old = list(csv.reader(io.StringIO(before.stdout.lstrip('\ufeff'))))
        new = list(csv.reader(io.StringIO(open(self.PATH, encoding='utf-8-sig').read())))
        errors = []
        if tuple(c.strip() for c in (new[0] if new else ())) != self.HEADERS:
            errors.append(f'{self.PATH}: nagłówek ma być dokładnie: {",".join(self.HEADERS)}')
        if len(old) != len(new):
            return errors + [f'{self.PATH}: zmieniono liczbę wierszy ({len(old)} → {len(new)}). Nie dodawaj ani nie usuwaj postaci.']
        for number, (a, b) in enumerate(zip(old[1:], new[1:]), start=2):
            if len(b) != len(self.HEADERS):
                errors.append(f'{self.PATH}, wiersz {number}: ma być {len(self.HEADERS)} kolumn.')
                continue
            for column in (0, 2, 3):
                if a[column] != b[column]:
                    errors.append(f'{self.PATH}, wiersz {number}: zmieniona kolumna „{self.HEADERS[column]}”. Zmieniaj tylko „plec”.')
            if b[1] not in self.GENDERS:
                errors.append(f'{self.PATH}, wiersz {number}: płeć „{b[1]}” jest niedozwolona. Dozwolone: kobieta, mężczyzna albo puste.')
        return errors


def _run(*args):
    return subprocess.run(args, capture_output=True, text=True)


def _rows(text):
    """Zwraca listę wierszy (bez nagłówka) jako (klucz, angielski) oraz sam nagłówek."""
    reader = csv.reader(io.StringIO(text))
    header = next(reader, None)
    rows = []
    for row in reader:
        if not row:
            continue
        key = row[0] if len(row) > 0 else ''
        english = row[1] if len(row) > 1 else ''
        rows.append((key, english))
    return header, rows


def changed_csv_files(base):
    out = _run('git', 'diff', '--name-only', '--diff-filter=d', f'{base}...HEAD', '--', f'{PREFIX}*.csv')
    if out.returncode != 0:
        print(out.stderr, file=sys.stderr)
        sys.exit(2)
    return [line for line in out.stdout.splitlines() if line.strip()]


def base_text(base, path):
    out = _run('git', 'show', f'{base}:{path}')
    return out.stdout if out.returncode == 0 else None


def check_file(base, path):
    """Zwraca listę komunikatów o błędach dla jednego pliku (pusta = OK)."""
    errors = []
    original = base_text(base, path)
    if original is None:
        return [f'{path}: to nowy plik. Nie dodawaj własnych plików — tłumacz istniejące.']
    base_header, base_rows = _rows(original)
    head_header, head_rows = _rows(open(path, encoding='utf-8-sig').read())

    want = list(HEADERS)
    if [c.strip() for c in (head_header or [])] != want:
        errors.append(f'{path}: nie zmieniaj nagłówka — ma być dokładnie: {",".join(want)}')

    base_map = {key: english for key, english in base_rows}
    if len(head_rows) != len(base_rows):
        errors.append(f'{path}: zmieniono liczbę wierszy ({len(base_rows)} → {len(head_rows)}). '
                      'Nie dodawaj ani nie usuwaj wierszy — wypełniaj tylko kolumnę „polski".')

    for number, (key, english) in enumerate(head_rows, start=2):  # +2: nagłówek to wiersz 1
        if key not in base_map:
            errors.append(f'{path}, wiersz {number}: zmieniony lub nowy klucz „{key[:60]}". '
                          'Kolumny „klucz" nie wolno zmieniać.')
            continue
        if english != base_map[key]:
            errors.append(f'{path}, wiersz {number}: zmieniona kolumna „angielski" przy kluczu „{key[:60]}". '
                          'Oryginału angielskiego nie wolno zmieniać.')
    return errors


def _exists(ref):
    return _run('git', 'rev-parse', '--verify', '--quiet', ref).returncode == 0


def resolve_base():
    """Znajduje ref gałęzi bazowej do porównania (działa i na GitHub Actions, i lokalnie)."""
    ref = os.environ.get('GITHUB_BASE_REF')
    if ref:
        _run('git', 'fetch', '--quiet', 'origin', ref)
    for candidate in ([f'origin/{ref}', ref] if ref else []) + ['origin/main', 'main']:
        if _exists(candidate):
            return candidate
    return 'HEAD~1'  # ostatnia deska ratunku przy teście lokalnym


def main():
    base = resolve_base()
    files = changed_csv_files(base)
    roster = RosterFile(base)
    roster_changed = roster.changed()
    if not files and not roster_changed:
        print('Brak zmian w plikach CSV z tłumaczeniami ani w liście postaci — nic do sprawdzenia.')
        return 0
    all_errors = []
    for path in files:
        all_errors += check_file(base, path)
    if roster_changed:
        all_errors += roster.check()
    if all_errors:
        print('❌ Znaleziono niedozwolone zmiany:\n')
        for message in all_errors:
            print('  • ' + message)
        print('\nW tłumaczeniach zmieniaj wyłącznie kolumnę „polski" (i ewentualnie „uwagi"), '
              'a na liście postaci wyłącznie kolumnę „plec". Reszta ma zostać bez zmian.')
        return 1
    print(f'✅ OK — sprawdzono {len(files)} plik(ów) z tłumaczeniami' + (' i listę postaci' if roster_changed else '') + '.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
