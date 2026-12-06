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
    # Pliki leżą w podfolderach kategorii (tlumaczenie/questy/…), więc bierzemy cały folder i filtrujemy .csv.
    out = _run('git', 'diff', '--name-only', '--diff-filter=d', f'{base}...HEAD', '--', PREFIX)
    if out.returncode != 0:
        print(out.stderr, file=sys.stderr)
        sys.exit(2)
    return [line for line in out.stdout.splitlines() if line.strip().lower().endswith('.csv')]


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
    if not files:
        print('Brak zmian w plikach CSV z tłumaczeniami — nic do sprawdzenia.')
        return 0
    all_errors = []
    for path in files:
        all_errors += check_file(base, path)
    if all_errors:
        print('❌ Znaleziono niedozwolone zmiany w kolumnach „klucz" lub „angielski":\n')
        for message in all_errors:
            print('  • ' + message)
        print('\nTłumacz wyłącznie kolumnę „polski" (i ewentualnie „uwagi"). '
              'Kolumny „klucz" i „angielski" zostaw bez zmian.')
        return 1
    print(f'✅ OK — sprawdzono {len(files)} plik(ów), kolumny „klucz" i „angielski" nietknięte.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
