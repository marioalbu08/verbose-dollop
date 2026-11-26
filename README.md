# verbose-dollop

**Filmările de pe toate aparatele unui eveniment, puse pe aceeași linie de timp după sunet.**

La o nuntă, un concert, filmarea unui videoclip sau o conferință filmează mai multe telefoane și camere. Fiecare are ceasul lui greșit: camera n-a fost setată niciodată, camera de acțiune e pe alt fus orar, telefoanele diferă cu câteva secunde. Aceleași clipuri mai vin o dată pe WhatsApp, recomprimate. Nimeni nu știe ce moment n-a filmat nimeni. La montaj se pierd ore cu sincronizatul de mână.

verbose-dollop ascultă sunetul fiecărui clip și află:

- **cât greșește ceasul fiecărui aparat**, din toate clipurile care au prins același sunet;
- **locul fiecărui clip pe linia de timp**, la câteva milisecunde;
- **dublurile**: același clip, recomprimat sau tăiat la capete, păstrat o singură dată;
- **golurile**: momentele în care n-a filmat niciun aparat;
- **ce nu poate garanta**: un clip fără sunet comun cu restul rămâne la ora aparatului lui, marcat ca atare, nu mutat greșit.

**Stadiul de acum (26 noiembrie 2026):** nucleul și măsurătorile. Interfața în browser (cardurile copiate cu verificare, linia de timp, exportul pentru Premiere, Resolve și Final Cut) urmează.

## Cât de bine merge: măsurat

Pe un set de test cu adevărul știut la milisecundă (cum e făcut, mai jos). Setul final e făcut din alte piese decât cel de reglaj și a fost rulat o singură dată, cu codul înghețat.

| | Reglaj (3 variante) | **Final** |
| --- | --- | --- |
| Clipuri / minute filmate / aparate | 45–51 / ~60 / 8 | **62 / 89 / 8** |
| Clipuri sincronizate din cele care se puteau sincroniza | 38/38, 40/42, 36/36 | **52/53** |
| **Clipuri puse greșit** | **0** | **0** |
| Eroarea la locul unui clip sincronizat: mediană | 5,5–5,8 ms | **7,0 ms** |
| Eroarea: 90% din clipuri sub / maximă | 9,6–14,8 ms / 17,0 ms | **17,1 ms / 18,5 ms** |
| Dubluri găsite | 6/6, 0 false (toate trei) | **6/6, 0 false** |
| Pauza în care n-a filmat nimeni | găsită de fiecare dată | **găsită (89 s din 89 s)** |
| Timp, pe laptop | ~18 s | **26 s pentru 89 de minute** |

Un cadru video la 30 de cadre pe secundă durează 33 ms, deci toate clipurile sincronizate sunt la mai puțin de un cadru de locul lor. Clipurile care nu s-au putut sincroniza (unul în setul final, două în reglaj) nu sunt puse greșit: rămân la ora aparatului, marcate „după ceasul aparatului”. Drona, care prinde doar vânt, rămâne „nesigur”.

Ce mai e de spus direct:

- **Ora din fișiere are doar secunde întregi** (așa o ține MP4). De aceea ceasul unui aparat iese cu o precizie de 0,1–0,35 s, iar două bucăți ale serii despărțite de o pauză în care n-a filmat nimeni se leagă între ele doar prin ceasuri. Pentru montaj nu contează: în pauză nu e nimic de aliniat.
- **Sunetul vine mai târziu la aparatele mai depărtate** (3 ms pe metru). Sincronizarea după sunet aliniază sunetul, ca orice unealtă de acest fel. În set, aparatele stau la 1–12 m și asta e inclus în erori.
- **Setul e sintetic.** Concertul e real, aparatele sunt simulate. Următorul test: o seară filmată de 2–3 telefoane reale, cu ora adevărată luată de pe un ecran cu ceas.

## Cum funcționează

| Pas | Cum | Fișier |
| --- | --- | --- |
| Ora și durata din fișier | citim direct cutiile MP4/MOV (`mvhd`, plus data iPhone-ului cu fusul orar), fără să citim tot fișierul | `src/mp4meta.js` |
| Amprenta sunetului | energia pe 9 benzi, de 100 de ori pe secundă; păstrăm doar creșterile bruște (atacurile), care nu depind de microfon sau de volum | `src/features.js` |
| Potrivirea grosieră | corelația amprentelor pe **toate** decalajele posibile, prin FFT, deci merge oricât de greșite ar fi ceasurile; vârful trebuie să bată clar orice alt decalaj, inclusiv o bătaie de ritm alături | `src/match.js` |
| Potrivirea fină | GCC-PHAT pe sunet, în 4 ferestre, la 0,125 ms; ferestrele trebuie să fie de acord | `src/match.js` |
| Dublurile | aceeași undă (asemănare ≥ 0,95) pe aproape tot clipul mai scurt; două aparate diferite nu ajung acolo, fiindcă prind alt ecou | `src/pipeline.js` |
| Ceasurile | toate potrivirile dintre două aparate trebuie să ceară aceeași corecție; cele care nu se potrivesc cu grupul sunt aruncate; apoi cele mai mici pătrate pe tot graful de aparate | `src/solve.js` |
| Locul clipurilor | cele mai mici pătrate pe toate potrivirile fine, cu ceasul aparatului ca reper slab; o potrivire care nu se închide în bucle (peste 40 ms) e aruncată | `src/solve.js` |
| Ce e „sincronizat” | un clip legat prin sunet de un grup care nu se bate cap în cap cu alt grup; altfel rămâne pe ceas | `src/solve.js` |

Codul din `src/` e același pentru browser și pentru Node.

## Setul de test

`eval/make_dataset.mjs` ia un concert real, înregistrat din public, și îl „filmează” cu 8 aparate simulate:

- **3 telefoane:** ceas aproape corect, microfon cu compresie automată, clipuri scurte;
- **o cameră cu ceasul nesetat:** ore de diferență, derivă de până la 40 ppm;
- **o cameră de acțiune pe alt fus orar**, cu zgomot de vânt;
- **un recorder audio:** înregistrări lungi;
- **o dronă care prinde doar vânt;**
- **6 clipuri retrimise „pe WhatsApp”:** recomprimate la 32 kbps, tăiate la început, cu ora primirii.

Fiecare aparat stă în alt loc din sală: alt ecou, altă egalizare, altă distanță față de scenă. Clipurile sunt MP4 adevărate, cu ora scrisă în ele, rotunjită la secundă, ca la aparatele reale. Programul fiecărui aparat e aleator, cu o pauză de un minut și jumătate în care nu filmează nimeni.

Concertul nu e în repo. E [Furthur, Penn's Peak, 29 iunie 2010](https://archive.org/details/furthur2010-06-29.zoomH2.banaszewski.108532.flac24), înregistrat din public cu un Zoom H2 (Jeremy Banaszewski), din Live Music Archive. Piesele folosite se descarcă așa:

```
mkdir -p eval/data/source && cd eval/data/source
for t in d1t01 d1t02 d1t03 d1t04 d2t01 d3t04 d3t05 d3t06; do
  curl -sL -o $t.mp3 https://archive.org/download/furthur2010-06-29.zoomH2.banaszewski.108532.flac24/furthur2010-06-29$t.mp3
done
```

## Rulare

Cu Node 20 sau mai nou și ffmpeg (în PATH sau în variabila `FFMPEG`):

```
npm test                                         # testele rapide, fără fișiere
node eval/make_dataset.mjs --set reglaj          # setul de reglaj (sau --set final)
node eval/run_eval.mjs --set reglaj              # analiza și comparația cu adevărul
```

Rezultatele rulărilor de mai sus sunt în `eval/results-*.json`.
