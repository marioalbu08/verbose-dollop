# verbose-dollop

**Toate filmările unui eveniment, de pe toate telefoanele și camerele, puse automat pe aceeași linie de timp. După sunet.**

**Încearcă în browser: https://marioalbu08.github.io/verbose-dollop/**. Exemplul „filmează” un concert cu 6 aparate simulate și arată la final cât a greșit sincronizarea față de adevăr. Sau tragi filmările tale, câte un folder pentru fiecare aparat; ele nu pleacă de pe calculator.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/timeline-dark.svg">
  <img alt="Linia de timp a setului de test nevăzut: 110 clipuri de pe 6 aparate sincronizate după sunet, cu dublurile, pauza fără filmare și corecția ceasului fiecărui aparat" src="docs/timeline-light.svg">
</picture>

La o nuntă, un concert sau o filmare cu mai multe camere, fiecare aparat are ceasul lui greșit: camera nesetată e cu ore în urmă, camera de acțiune e pe alt fus orar, telefoanele diferă cu secunde. verbose-dollop ascultă sunetul clipurilor și află:

- **cât greșește ceasul fiecărui aparat**, chiar dacă sare în timpul serii;
- **locul fiecărui clip**, la câteva milisecunde;
- **dublurile**, inclusiv copia unei copii trimise mai departe pe WhatsApp;
- **golurile**, momentele în care n-a filmat nimeni.

Ce nu poate garanta, spune: un clip fără sunet comun cu restul e marcat ca atare, nu mutat greșit.

## În browser

- **Tragi folderele**, câte unul pentru fiecare telefon sau cameră. Pagina citește doar pista de sunet, direct din cutiile fișierului: MP4, MOV și M4A (AAC, MP3 și Opus prin WebCodecs, PCM direct) și WAV, cu ora din antetul BWF al recorderelor. Fișierele se citesc în paralel, pe mai multe nuclee, și nu pleacă de pe calculator.
- **Linia de timp:** un rând pentru fiecare aparat, pe ora adevărată, cu corecția fiecărui ceas, dublurile, golurile și clipurile pe care nu le poate garanta.
- **Clic pe un moment:** vezi ce filmau toate aparatele atunci și le redai împreună, fiecare de la locul lui.
- **Exportul pentru montaj:** un XML în formatul Final Cut Pro 7, pe care îl deschid Premiere Pro și DaVinci Resolve, cu o pistă pentru fiecare aparat. Programele de montaj țin locul la cadru, deci milisecundele rămân într-un tabel CSV. **Importul n-a fost încă încercat în Premiere sau Resolve**; structura fișierului e verificată doar cu OpenTimelineIO.

## Măsurat

Pe un set de test nevăzut, rulat o singură dată, cu codul înghețat: 44 de minute dintr-un concert real, 122 de clipuri, 158 de minute de filmare, 9 surse.

| | |
| --- | --- |
| Clipuri sincronizate | **110 din 112** (cele 2 ratate rămân pe ceas, nu sunt puse greșit) |
| Clipuri puse greșit | **0** |
| Eroarea | **7 ms** mediană, 25 ms maximă (un cadru video = 33 ms) |
| Dubluri | **7 din 7**, niciuna falsă, inclusiv copia unei copii |
| Telefonul care scrie ora la sfârșitul clipului | **recunoscut** |
| Timp | **1 minut** pentru 158 de minute de filmare, pe laptop |

Setul e făcut greu intenționat: oameni care vorbesc tare lângă telefon în 30 de clipuri, telefoane cu volum automat, un recorder care prinde doar 65% din seară. Pe setul final anterior (62 de clipuri) și pe trei seturi de reglaj: tot **0 puse greșit**, cu eroarea mediană între 5,5 și 7 ms. Detaliile sunt în `eval/results-*.json`.

**Aceleași cifre în browser.** Pagina citește și decodează singură fișierele, fără ffmpeg. Pe același set, în Chrome: **110 din 112, 0 puse greșit, 7,2 ms mediană, 25,1 ms maximă, dublurile 7 din 7**, ca în Node. Sunetul decodat de pagină se suprapune cu cel din ffmpeg la eșantion: decalaj 0 pe 25 de clipuri, diferența între −35 și −77 dB. Pe laptop: 19 s citirea și decodarea, 64 s analiza. Detaliile sunt în `eval/results-nou-browser.json`.

Același lucru pe 8 formate: AAC stereo și mono, PCM pe 16 și 24 de biți în MOV, MP3 și Opus în MP4, WAV cu antet BWF și MP3 simplu. Decalajul față de ffmpeg e 0 la toate, iar ora e citită exact, inclusiv din antetul BWF (`eval/results-formate.json`).

**Exemplul din pagină**, pe primele 20 de seturi: **548 din 561** de clipuri sincronizate, **0 puse greșit**, eroarea mediană între 0,7 și 11,4 ms de la un set la altul și cel mult 24,6 ms; dublurile 40 din 40, pauza fără filmare găsită de fiecare dată, drona pe care se aude doar vântul marcată „nesigur” de fiecare dată. Detaliile sunt în `eval/results-exemplu.json`.

**Un bug găsit de exemplu.** Un marș își cântă strofa de două ori. Un clip de 8,5 s de la începutul piesei, care nu se suprapunea 4 s cu niciun alt aparat la locul lui, se potrivea perfect, de la patru aparate deodată, cu repetiția de 14,85 s mai târziu, și era pus acolo. Acum locul cerut doar de sunet trebuie să se potrivească cu ceasul aparatului. Excepția e un ceas care a sărit: atunci și alt clip al aceluiași aparat e mutat cu aceeași diferență. Clipul de la început iese acum „nesigur”, nu pus greșit. Cu reparația, toate cele cinci seturi din `eval/` dau exact aceleași cifre ca înainte.

Codul a trecut printr-o recenzie independentă. A găsit 5 buguri, de la o buclă infinită pe un MP4 stricat la o evaluare care putea ascunde un grup pus greșit. Toate sunt reparate, fiecare cu testul lui. Cu bugul strofei repetate, sunt 14 teste.

## Cum

1. **Amprenta sunetului:** atacurile pe 9 benzi de frecvență, de 100 de ori pe secundă. Nu depinde de microfon sau de volum.
2. **Potrivirea:** corelația pe toate decalajele posibile (FFT), oricât de greșite ar fi ceasurile, apoi GCC-PHAT pe sunet, la 0,125 ms.
3. **Ceasurile:** toate potrivirile dintre două aparate trebuie să ceară aceeași corecție; ce nu se potrivește e aruncat. Pentru fiecare aparat încearcă și varianta „ora e scrisă la sfârșit”.
4. **Locul clipurilor:** cele mai mici pătrate pe toate potrivirile. Dacă ceasul unui aparat a sărit, clipul e pus doar după sunet, când două clipuri diferite îi cer același loc și alt clip al aceluiași aparat a sărit la fel.
5. **Dublurile:** aceeași undă pe tot clipul. Două aparate diferite nu ajung acolo, pentru că prind alt ecou.

Fără dependențe și fără build. Codul din `src/` rulează la fel în browser și în Node; pagina (`index.html`, `app/`) adaugă citirea fișierelor, linia de timp și exportul.

**Stadiul:** nucleul, măsurătorile și pagina din browser. Urmează o seară filmată de 2–3 telefoane reale și importul exportului în Premiere și Resolve.

## Rulare

Pagina, local (modulele JavaScript nu se încarcă din `file://`):

```
python -m http.server 8000              # apoi http://localhost:8000
```

Testele și măsurătorile, cu Node 20+ și ffmpeg (în PATH sau în variabila `FFMPEG`):

```
npm test                                # 14 teste rapide
node eval/make_dataset.mjs --set nou    # setul de test (concertul se descarcă întâi, vezi mai jos)
node eval/run_eval.mjs --set nou        # analiza, comparată cu adevărul
node eval/dump_pcm.mjs --set nou        # sunetul a 25 de clipuri, din ffmpeg, pentru comparația din browser
node eval/make_formats.mjs              # câte un fișier în fiecare format citit de pagină
```

În browser, cu pagina servită ca mai sus: `eval/browser.html?set=nou` (același set, citit de pagină), `eval/formate.html` (formatele) și `eval/exemplu.html?from=1&to=20` (exemplul, pe 20 de seturi).

<details>
<summary><b>Setul de test, exemplul și limitele</b></summary>

`eval/make_dataset.mjs` ia un concert real înregistrat din public și îl „filmează” cu aparate simulate:

- 3 telefoane, dintre care unul scrie ora la sfârșitul clipului;
- o cameră cu ceasul nesetat, decalat cu ore, cu derivă de până la 40 ppm;
- o cameră de acțiune pe alt fus orar;
- un recorder;
- o dronă care prinde doar vânt;
- 7 clipuri retrimise „pe WhatsApp”, recomprimate, dintre care unul trimis mai departe în alt grup.

Fiecare aparat stă în alt loc din sală, cu alt ecou, altă egalizare și altă distanță. Clipurile sunt MP4 adevărate, cu ora rotunjită la secundă, ca la aparatele reale. Fiecare set e făcut din alte piese.

Concertul nu e în repo: [Furthur, Penn's Peak, 29 iunie 2010](https://archive.org/details/furthur2010-06-29.zoomH2.banaszewski.108532.flac24), înregistrat de Jeremy Banaszewski și găzduit pe Live Music Archive.

```
mkdir -p eval/data/source && cd eval/data/source
for t in d1t01 d1t02 d1t03 d1t04 d1t06 d1t07 d1t08 d2t01 d2t04 d3t04 d3t05 d3t06; do
  curl -sL -o $t.mp3 https://archive.org/download/furthur2010-06-29.zoomH2.banaszewski.108532.flac24/furthur2010-06-29$t.mp3
done
```

**Exemplul din pagină** (`app/demo.js`) face același lucru în browser, cu Web Audio, pe un concert în domeniul public: United States Air Force Heritage of America Band, „The Stars and Stripes Forever” și „Lassus Trombone” (`demo/concert.mp3`, sursa în `demo/SURSA.md`). Aparatele: două telefoane, dintre care unul scrie ora la sfârșit, cu oameni care vorbesc tare lângă ele în unele clipuri, o cameră foto cu ceasul decalat cu ore, o cameră de acțiune pe alt fus orar, un recorder și o dronă. Două clipuri trimise „pe WhatsApp” sunt recomprimate cu Opus la 32 kb/s, fiindcă WebCodecs nu are peste tot un codor AAC.

**Limitele:**

- **Aparatele sunt simulate**, și în setul de test, și în exemplu. Următorul test e o seară filmată de 2–3 telefoane reale.
- **MP4 ține ora doar la secundă.** Bucățile serii despărțite de o pauză în care n-a filmat nimeni se leagă doar prin ceasuri, la 0,1–0,3 s. Pentru montaj nu contează, pentru că în pauză nu e nimic de aliniat.
- **Deriva în clipuri foarte lungi.** Un clip e mutat, nu întins. Între două înregistrări de câte o oră, la 20 ppm potrivirea fină cedează și rămâne doar cea grosieră, mai puțin precisă. Peste 100 ppm se pierde și aceea.
- **Sunetul ajunge mai târziu** la aparatele depărtate (3 ms pe metru), ca la orice sincronizare după sunet.
- **Două camere pe același sunet de la mixer** ies „dublură”, dar sunt puse tot la locul lor.
- **Muzica care se repetă identic** (o buclă, o strofă cântată la fel): un clip scurt care nu se suprapune cu niciun alt aparat la locul lui poate ieși „nesigur”, deși ceasul îl pune bine.
- **Edit list-ul MP4** e aplicat ca în ffmpeg doar pentru prima editare: preroll-ul codecului și o întârziere la început. Un fișier deja montat, cu mai multe editări, nu.
- **Browserele:** testat în Chrome pe Windows. Firefox, Safari și telefoanele n-au fost încercate. Formatele pe care WebCodecs nu le știe trec prin decodorul browserului, care citește tot fișierul în memorie.
- **Aparatul e folderul.** Fișierele fără folder sunt grupate după forma numelui (IMG_…, VID_…), deci două telefoane de același fel ar ieși un singur aparat.

</details>
