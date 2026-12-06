# Teksty AION 2 do tłumaczenia na polski

Pliki są podzielone na foldery wg kategorii (np. `questy/`, `interfejs/`, `skille/`, `przedmioty/`, `komunikaty/`, `dialogi-cutscenki/`, `pozostale/`). W każdym folderze jest jeden lub więcej plików `AION2PL-*.csv` — każdy mały, żeby otwierał się jako tabela na GitHubie.

## Jak tłumaczyć

1. Wejdź do folderu z kategorią i otwórz wybrany plik `.csv` — wyświetli się jako tabela.
2. Kliknij ołówek (edycja), wpisz polski tekst w kolumnie **polski**. Nie zmieniaj kolumn **klucz** ani **angielski**.
3. Zachowaj znaczniki z oryginału, np. `{0}`, `<b>`, `%s`, i prawdziwe znaki nowej linii.
4. Na dole wybierz **Propose changes** → otwórz pull request.

Nie trzeba brać całego pliku naraz — można wypełnić część wierszy.

## Zasady tłumaczenia

- **Bezpłciowo wobec gracza.** Gracz może być kobietą lub mężczyzną, więc teksty zwracające się do gracza pisz neutralnie. Unikaj form typu „zrobiłeś/zrobiłaś" — użyj np. „udało ci się", „musisz", „twoim zadaniem jest".
- **Nazwy umiejętności (skille) zostaw po angielsku.** Tak samo inne nazwy własne, które w grze funkcjonują po angielsku — nie tłumacz ich.
- **Dialogi:** w kolumnie **uwagi** jest podpowiedź „Mówi: … (kobieta/mężczyzna)". Dobierz formę (rodzaj) wypowiedzi do płci mówiącej postaci.
