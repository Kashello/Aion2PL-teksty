# Jak pomóc w tłumaczeniu AION 2

Dzięki, że chcesz pomóc! Nie trzeba niczego instalować — wszystko robi się w przeglądarce na GitHubie.
Nie trzeba też brać całego pliku: nawet kilka przetłumaczonych wierszy się liczy.

## Krok po kroku

1. **Wybierz kawałek.** Wejdź do folderu [`tlumaczenie/`](tlumaczenie/) i otwórz folder kategorii
   (`questy/`, `interfejs/`, `skille/`, `przedmioty/`, `komunikaty/`, `dialogi-cutscenki/`, `pozostale/`),
   a w nim dowolny plik `.csv`. Wyświetli się jako tabela.
2. **Włącz edycję.** Kliknij ołówek (**Edit this file**) w prawym górnym rogu. GitHub poprosi o zalogowanie
   i sam zrobi Ci kopię (fork) — zgódź się.
3. **Tłumacz.** Wpisuj polski tekst **tylko w kolumnie `polski`**. Kolumn `klucz` i `angielski` **nie ruszaj**.
4. **Zapisz jako propozycję.** Na dole strony wybierz **Propose changes**, potem **Create pull request**.
5. **Dopisz się** do [TLUMACZE.md](TLUMACZE.md) (możesz w tym samym pull requeście) — niech Twój wkład będzie widoczny.

Po wysłaniu automatyczny test sprawdzi, czy nie ruszono kolumn `klucz`/`angielski`. Jeśli coś jest nie tak,
dostaniesz komunikat po polsku — popraw i gotowe.

## Zasady tłumaczenia

- **Bezpłciowo wobec gracza.** W AION gracz może być kobietą albo mężczyzną — teksty do gracza pisz neutralnie.
  Zamiast „zrobiłeś/zrobiłaś" użyj np. „udało ci się", „musisz", „twoim zadaniem jest".
- **Nazwy umiejętności (skille) zostaw po angielsku.** Podobnie inne nazwy własne, które w grze są po angielsku.
- **Dialogi i cutscenki.** W kolumnie `uwagi` bywa podpowiedź „Mówi: … (kobieta/mężczyzna)" — dobierz rodzaj
  wypowiedzi (np. „powiedziałem" vs „powiedziałam") do płci mówiącej postaci.
- **Zachowaj znaczniki** z oryginału: `{0}`, `<b>`, `%s`, znaki nowej linii itp. — przenieś je bez zmian.

## Częste pytania

- **Dwie osoby wzięły ten sam plik?** Nic nie szkodzi — każda robi swój pull request, scalimy oba.
  Dla pewności można w [Issues](../../issues) napisać, co się bierze.
- **Nie znam się na gicie.** Nie musisz — wszystko powyżej robi się klikaniem w przeglądarce.
- **Znalazłeś błąd w już przetłumaczonym tekście?** Popraw kolumnę `polski` albo zgłoś przez Issue.

Projekt jest społecznościowy i nieoficjalny, niezwiązany z NCSOFT.
