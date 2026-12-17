# Jak pomóc w tłumaczeniu AION 2

Dzięki, że chcesz pomóc! Nie trzeba niczego instalować. Nawet kilka poprawionych tekstów się liczy.

## Krok po kroku

1. **Otwórz [edytor tłumaczenia](https://kashello.github.io/Aion2PL-teksty/).**
2. **Wybierz kategorię** albo wyszukaj tekst po angielsku lub po polsku.
3. **Popraw polski tekst.** Poprawki zapisują się same w Twojej przeglądarce.
4. **Kliknij „Wyślij poprawki”** i wpisz nick. Konta nie trzeba.

Checklista questa, podgląd, symulacja rozmowy i notatki są opisane w edytorze, pod przyciskiem **📖 Instrukcja**.

## Zasady tłumaczenia

- **Bezpłciowo wobec gracza.** W AION gracz może być kobietą albo mężczyzną — teksty do gracza pisz neutralnie.
  Zamiast „zrobiłeś/zrobiłaś" użyj np. „udało ci się", „musisz", „twoim zadaniem jest".
- **Nazwy umiejętności (skille) zostaw po angielsku.** Podobnie inne nazwy własne, które w grze są po angielsku.
- **Dialogi i cutscenki.** Pod tekstem bywa podpowiedź „Mówi: … (kobieta/mężczyzna)" — dobierz rodzaj
  wypowiedzi (np. „powiedziałem" vs „powiedziałam") do płci mówiącej postaci.
  Płeć każdej postaci jest zapisana raz, w pliku [`postacie/postacie.csv`](postacie/postacie.csv) (kolumna `plec`: `kobieta`, `mężczyzna` albo puste), a wszystkie jej kwestie ją dziedziczą. W pull requeście zmieniaj tam wyłącznie kolumnę `plec`.
- **Zachowaj znaczniki** z oryginału: `{0}`, `<b>`, `%s`, znaki nowej linii itp. — przenieś je bez zmian.

## Częste pytania

- **Ktoś poprawił ten sam tekst?** Edytor pokaże, kto i kiedy. Możesz wysłać swoją wersję, przyjęta zostanie jedna.
- **Nie znam się na gicie.** Nie musisz, edytor prowadzi przez całą wysyłkę.
- **Widzę błąd, ale nie chcę go poprawiać.** Zgłoś go przez [Issues](../../issues).

Projekt jest społecznościowy i nieoficjalny, niezwiązany z NCSOFT.
