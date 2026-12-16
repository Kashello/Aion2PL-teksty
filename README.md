# Aion2PL-teksty

Teksty z gry **AION 2** do tłumaczenia na polski — część projektu **Aion2PL by Kashello**.

Tutaj każdy może pomóc w tłumaczeniu: baza gry jest podzielona na pliki CSV, które otwierają się
jako tabela i edytuje wprost w przeglądarce.

## 🖊️ Najwygodniej: edytor w przeglądarce

### 👉 [Otwórz edytor tłumaczenia](https://kashello.github.io/Aion2PL-teksty/)

Angielski i polski obok siebie, wyszukiwarka i kontrola znaczników, bez instalowania czegokolwiek.
Poprawiasz teksty, klikasz **Wyślij poprawki** i postępujesz według instrukcji na ekranie.
Do wysłania potrzebne jest darmowe konto GitHub.

## 📂 Gdzie są teksty

Wszystkie pliki do tłumaczenia leżą w folderze
**[`tlumaczenie/`](https://github.com/Kashello/Aion2PL-teksty/tree/main/tlumaczenie)**.

Każdy plik `AION2PL-baza-*.csv` to jedna część bazy (jest ich wiele, każdy mały, żeby dało się go
otworzyć i edytować na GitHubie). Weź jedną część, przetłumacz i odeślij.

## ✍️ Jak tłumaczyć

1. Wejdź do folderu [`tlumaczenie/`](https://github.com/Kashello/Aion2PL-teksty/tree/main/tlumaczenie)
   i otwórz wybrany plik `.csv` — wyświetli się jako tabela.
2. Kliknij ołówek (**Edit this file**) i wpisuj polski tekst w kolumnie **polski**.
   Nie zmieniaj kolumn **klucz** ani **angielski**.
3. Zachowaj znaczniki z oryginału, np. `{0}`, `<b>`, `%s`, oraz prawdziwe znaki nowej linii.
4. Na dole strony wybierz **Propose changes** → **Create pull request**.

Nie musisz brać całego pliku naraz — możesz wypełnić choćby kilka wierszy.

## ⚖️ Zasady tłumaczenia

- **Bezpłciowo wobec gracza.** W AION gracz może być kobietą albo mężczyzną, więc teksty zwracające
  się do gracza pisz neutralnie. Unikaj form typu „zrobiłeś/zrobiłaś" — użyj np. „udało ci się",
  „musisz", „twoim zadaniem jest".
- **Nazwy umiejętności (skille) zostaw po angielsku.** Podobnie inne nazwy własne, które w grze
  funkcjonują po angielsku — nie tłumacz ich.
- **Dialogi i cutscenki.** W kolumnie **uwagi** jest podpowiedź „Mówi: … (kobieta/mężczyzna)" —
  dobierz rodzaj wypowiedzi (np. „powiedziałem" vs „powiedziałam") do płci mówiącej postaci.

## 📝 Kolumny

| Kolumna | Opis |
| --- | --- |
| `klucz` | identyfikator tekstu w grze — **nie zmieniaj** |
| `angielski` | oryginał z gry — **nie zmieniaj** |
| `polski` | tutaj wpisz tłumaczenie |
| `uwagi` | podpowiedzi (np. kto mówi w dialogu i jakiej jest płci) oraz miejsce na komentarz |

## 🤝 Dołącz

- Pełny przewodnik: **[CONTRIBUTING.md](CONTRIBUTING.md)** (jak zacząć krok po kroku).
- Chcesz się pochwalić wkładem? Dopisz się do **[TLUMACZE.md](TLUMACZE.md)**.
- Co kto bierze i zgłaszanie błędów: zakładka **[Issues](../../issues)**.

## 🔗 Linki

- Repozytorium tekstów: <https://github.com/Kashello/Aion2PL-teksty>
- Folder z plikami: <https://github.com/Kashello/Aion2PL-teksty/tree/main/tlumaczenie>
- Launcher spolszczenia: <https://github.com/Kashello/Aion2PL-launcher>

---

Projekt społecznościowy, nieoficjalny, niezwiązany z NCSOFT.
