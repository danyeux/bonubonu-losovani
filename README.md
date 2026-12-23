# Losování Bonubonu

[English below](#the-bonubonu-draw)

Tenhle skript vybírá výherce losování v aplikaci Bonubonu. Je veřejný, abyste si výsledek mohli
spočítat sami.

Před losováním zveřejníme seznam účastníků pod anonymními kódy. V čase losování vydá veřejná služba
[drand](https://drand.love) náhodné číslo, které předem nezná nikdo, ani my. Skript ze seznamu
a z tohoto čísla vypočítá výherce. Stejný seznam a stejné číslo dají vždy stejný výsledek.

Přesný postup je v příloze pravidel losování, která najdete v aplikaci. **Kdyby se skript
a pravidla lišily, platí pravidla.**

## Vyzkoušejte si to

1. Nainstalujte si [Node.js](https://nodejs.org), verzi 22.3 nebo novější.
2. Na této stránce klikněte na **Code** → **Download ZIP** a soubor rozbalte.
3. Otevřete v rozbalené složce terminál a spusťte ukázku s vymyšleným seznamem:

```
node draw.mjs example/seznam.csv 34439812
```

`34439812` je číslo kola drand, tedy pořadové číslo náhodného čísla. Tohle vyšlo 1. 12. 2026 ve
12:00. Skript si ho stáhne z internetu a vypíše výherce. 5 000 Kč vyhrál kód `18bf8459`.

V ukázce jsme pak dva výherce vyřadili a jejich výhry dostali náhradníci. Jednoho náhradníka jsme
později vyřadili také:

```
node draw.mjs example/seznam.csv 34439812 --excluded example/vyrazeni.csv --replacement-round 34727812 --excluded-later example/vyrazeni-nahradnici.csv
```

Na konci výpisu uvidíte, že 5 000 Kč připadlo kódu `80ca7739`. Celý očekávaný výsledek je
v souboru `example/vysledek.json`.

## Jak ověřit losování v roce 2027

Soubory stáhněte z [bonubonu.app/losovani/jaro-2027](https://bonubonu.app/losovani/jaro-2027) do
složky se skriptem. **Neotvírejte je v Excelu a hlavně je z něj neukládejte.** Excel změní kódy
jako `12345678` nebo `1234e567` na čísla a výsledek pak nevyjde.

**Výherci, 1. 6. 2027 po 12:00:**

```
node draw.mjs seznam.csv 39680212
```

První řádek výpisu je otisk seznamu. Má být stejný jako otisk, který jsme zveřejnili před
losováním. Když je stejný, nikdo seznam od té doby nezměnil.

**Náhradníci, 11. 6. 2027 po 12:00:**

```
node draw.mjs seznam.csv 39680212 --excluded vyrazeni.csv --replacement-round 39968212
```

Když později vyřadíme i některého náhradníka, zveřejníme ještě `vyrazeni-nahradnici.csv`:

```
node draw.mjs seznam.csv 39680212 --excluded vyrazeni.csv --replacement-round 39968212 --excluded-later vyrazeni-nahradnici.csv
```

Dokud kolo nevyjde, skript napíše, kdy to bude. Kdybychom museli použít jiné kolo, oznámíme jeho
číslo předem. Pak ho napište místo našeho.

## Kontrola druhým programem

`check.py` počítá totéž, ale napsali jsme ho zvlášť, jen podle pravidel. Kdyby byla v jednom
z programů chyba, výsledky by se lišily. Potřebuje [Python](https://www.python.org) 3.9 nebo
novější. Na Windows pište `python` místo `python3`.

Sám nic nestahuje, náhodné číslo mu dáte vy. Pro losování v roce 2027 ho najdete v poli
`randomness` na těchto adresách:

- výherci: <https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/39680212>
- náhradníci: <https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/39968212>

Takhle vypadá kontrola výherců z ukázky. Oba programy uloží celý výsledek do souboru:

```
node draw.mjs example/seznam.csv 34439812 --json > draw.json
python3 check.py example/seznam.csv --randomness e679a18e180413e9a33a0fd8a4ac7cc4373f72155c9a0dd57ea0c8f51f202541 > check.json
```

A takhle i s náhradníky:

```
node draw.mjs example/seznam.csv 34439812 --excluded example/vyrazeni.csv --replacement-round 34727812 --excluded-later example/vyrazeni-nahradnici.csv --json > draw.json
python3 check.py example/seznam.csv --randomness e679a18e180413e9a33a0fd8a4ac7cc4373f72155c9a0dd57ea0c8f51f202541 --excluded example/vyrazeni.csv --replacement-randomness 34aa59c0a46c968d44f5ea82fb90103de27ec6a4e35606eff07ef8f42139c4e4 --excluded-later example/vyrazeni-nahradnici.csv > check.json
```

Na Macu a Linuxu soubory porovnáte příkazem, který u stejných souborů nevypíše nic. Na Windows je
porovnejte v libovolném editoru.

```
diff draw.json check.json
```

V roce 2027 použijte stejné příkazy, jen s ostrými soubory, koly a náhodnými čísly. Parametr
`--excluded-later` a jeho soubor vynechte, pokud jsme `vyrazeni-nahradnici.csv` nezveřejnili.

Příkaz `npm test` spustí testy obou programů a porovná je na 300 náhodných seznamech. Potřebuje
příkaz `python3`, takže funguje na Macu a Linuxu.

## Co je v souborech

`seznam.csv` má na každém řádku jednoho účastníka:

```
kod,listky,losovani
3fa94c1e,47,200+500
```

- `kod` je anonymní kód účastníka. Svůj uvidíte v aplikaci.
- `listky` je počet jeho lístků.
- `losovani` říká, o které výhry hraje. Tenhle účastník hraje o 200 Kč a 500 Kč.

`vyrazeni.csv` a `vyrazeni-nahradnici.csv` mají na prvním řádku `kod` a pod ním na každém řádku
jeden kód vyřazeného.

Soubory jsou v UTF-8 bez BOM, řádky končí znakem LF a účastníci jsou seřazení podle kódu. Když
v souboru něco nesedí, skript se zastaví a napíše, co je špatně. Nic sám neopravuje.

## Co skript nekontroluje

Každé číslo z drand má podpis, který dokazuje, že ho vydala opravdu tato síť. Skript ověří, že
číslo k podpisu patří, ale ne to, že je podpis pravý. Na to by potřeboval další knihovnu. Číslo si
můžete porovnat na jiném serveru: v adresách výše napište `drand.cloudflare.com` místo
`api.drand.sh`.

## Otázky a chyby

Pište na [support@bonubonu.app](mailto:support@bonubonu.app). Když najdeme chybu, opravíme ji tady
veřejně a oznámíme to v aplikaci.

---

# The Bonubonu draw

This script picks the winners of the draw in the Bonubonu app. It is public so that you can work out
the result yourself.

Before the draw we publish the list of participants under anonymous codes. At the time of the draw
the public service [drand](https://drand.love) releases a random number that nobody knows in
advance, not even us. The script computes the winners from the list and this number. The same list
and the same number always give the same result.

The exact procedure is in the annex of the draw's rules, which are in the app, in Czech. **If the
script and the rules differ, the rules decide.**

## Try it

1. Install [Node.js](https://nodejs.org), version 22.3 or newer.
2. On this page click **Code** → **Download ZIP** and unpack the file.
3. Open a terminal in the unpacked folder and run the example with an invented list:

```
node draw.mjs example/seznam.csv 34439812
```

`34439812` is the number of a drand round, that is, of one random number. This one came out on
1 December 2026 at 12:00 Prague time. The script downloads it and prints the winners, in Czech. The
code `18bf8459` won 5 000 Kč.

In the example we then excluded two winners, and replacements (náhradníci) got their prizes. Later
we excluded one of the replacements too:

```
node draw.mjs example/seznam.csv 34439812 --excluded example/vyrazeni.csv --replacement-round 34727812 --excluded-later example/vyrazeni-nahradnici.csv
```

At the end you will see that the 5 000 Kč went to the code `80ca7739`. The whole expected result is
in `example/vysledek.json`.

## How to check the draw in 2027

Download the files from
[bonubonu.app/losovani/jaro-2027](https://bonubonu.app/losovani/jaro-2027) into the folder with the
script. **Do not open them in Excel, and above all do not save them from it.** Excel turns codes
such as `12345678` or `1234e567` into numbers, and the result then comes out wrong.

**The winners, on 1 June 2027 after 12:00 Prague time:**

```
node draw.mjs seznam.csv 39680212
```

The first line printed is the fingerprint of the list. It should be the same as the one we published
before the draw. If it is, nobody has changed the list since.

**The replacements, on 11 June 2027 after 12:00 Prague time:**

```
node draw.mjs seznam.csv 39680212 --excluded vyrazeni.csv --replacement-round 39968212
```

If we later exclude a replacement too, we will also publish `vyrazeni-nahradnici.csv`:

```
node draw.mjs seznam.csv 39680212 --excluded vyrazeni.csv --replacement-round 39968212 --excluded-later vyrazeni-nahradnici.csv
```

Until a round is out, the script says when it will be. If we have to use another round, we will
announce its number in advance. Then write that one instead.

## Check it with the second program

`check.py` computes the same thing, but we wrote it separately, from the rules alone. If one of the
programs had a mistake, the results would differ. It needs [Python](https://www.python.org) 3.9 or
newer. On Windows write `python` instead of `python3`.

It downloads nothing: you give it the random number. For the draw in 2027 it is the field
`randomness` at these addresses:

- winners: <https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/39680212>
- replacements: <https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/39968212>

This checks the winners of the example. Both programs save the whole result to a file:

```
node draw.mjs example/seznam.csv 34439812 --json > draw.json
python3 check.py example/seznam.csv --randomness e679a18e180413e9a33a0fd8a4ac7cc4373f72155c9a0dd57ea0c8f51f202541 > check.json
```

And this includes the replacements:

```
node draw.mjs example/seznam.csv 34439812 --excluded example/vyrazeni.csv --replacement-round 34727812 --excluded-later example/vyrazeni-nahradnici.csv --json > draw.json
python3 check.py example/seznam.csv --randomness e679a18e180413e9a33a0fd8a4ac7cc4373f72155c9a0dd57ea0c8f51f202541 --excluded example/vyrazeni.csv --replacement-randomness 34aa59c0a46c968d44f5ea82fb90103de27ec6a4e35606eff07ef8f42139c4e4 --excluded-later example/vyrazeni-nahradnici.csv > check.json
```

On a Mac or Linux, compare the files with this command, which prints nothing when they are the same.
On Windows, compare them in any editor.

```
diff draw.json check.json
```

In 2027 use the same commands with the real files, rounds and random numbers. Leave out
`--excluded-later` and its file if we have not published `vyrazeni-nahradnici.csv`.

The command `npm test` runs the tests of both programs and compares them on 300 random lists. It
needs the command `python3`, so it works on a Mac and Linux.

## What is in the files

`seznam.csv` has one participant on each row:

```
kod,listky,losovani
3fa94c1e,47,200+500
```

- `kod` is the participant's anonymous code. You will see yours in the app.
- `listky` is the number of their tickets.
- `losovani` says which prizes they are in for. This one is in for 200 Kč and 500 Kč.

`vyrazeni.csv` (the excluded) and `vyrazeni-nahradnici.csv` (replacements excluded later) have `kod`
on the first row and then one code on each row.

The files are in UTF-8 without a BOM, their lines end with LF, and participants are sorted by code.
If anything in a file does not fit, the script stops and says what is wrong. It never repairs a file.

## What the script does not check

Every number from drand has a signature, which proves that this network really released it. The
script checks that the number belongs to the signature, but not that the signature is genuine. That
would need another library. You can compare the number on another server: in the addresses above
write `drand.cloudflare.com` instead of `api.drand.sh`.

## Questions and mistakes

Write to [support@bonubonu.app](mailto:support@bonubonu.app). If we find a mistake, we will fix it
here in public and announce it in the app.
