# verbose-dollop

**Toate filmările unui eveniment, de pe toate telefoanele și camerele, puse automat pe aceeași linie de timp. După sunet.**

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

Codul a trecut printr-o recenzie independentă. A găsit 5 buguri, de la o buclă infinită pe un MP4 stricat la o evaluare care putea ascunde un grup pus greșit. Toate sunt reparate, fiecare cu testul lui (13 teste).

## Cum

1. **Amprenta sunetului:** atacurile pe 9 benzi de frecvență, de 100 de ori pe secundă. Nu depinde de microfon sau de volum.
2. **Potrivirea:** corelația pe toate decalajele posibile (FFT), oricât de greșite ar fi ceasurile, apoi GCC-PHAT pe sunet, la 0,125 ms.
3. **Ceasurile:** toate potrivirile dintre două aparate trebuie să ceară aceeași corecție; ce nu se potrivește e aruncat. Pentru fiecare aparat încearcă și varianta „ora e scrisă la sfârșit”.
4. **Locul clipurilor:** cele mai mici pătrate pe toate potrivirile. Dacă ceasul unui aparat a sărit, clipul e pus doar după sunet, când două clipuri diferite îi cer același loc.
5. **Dublurile:** aceeași undă pe tot clipul. Două aparate diferite nu ajung acolo, pentru că prind alt ecou.

Fără dependențe. Codul din `src/` rulează la fel în browser și în Node.

**Stadiul:** nucleul și măsurătorile. Urmează interfața în browser: tragi cardurile, vezi linia de timp, exporți pentru Premiere, Resolve sau Final Cut.

## Rulare

Cu Node 20+ și ffmpeg (în PATH sau în variabila `FFMPEG`):

```
npm test                                # 13 teste rapide
node eval/make_dataset.mjs --set nou    # setul de test (concertul se descarcă întâi, vezi mai jos)
node eval/run_eval.mjs --set nou        # analiza, comparată cu adevărul
```

<details>
<summary><b>Setul de test și limitele</b></summary>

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

**Limitele:**

- **Aparatele sunt simulate.** Următorul test e o seară filmată de 2–3 telefoane reale.
- **MP4 ține ora doar la secundă.** Bucățile serii despărțite de o pauză în care n-a filmat nimeni se leagă doar prin ceasuri, la 0,1–0,3 s. Pentru montaj nu contează, pentru că în pauză nu e nimic de aliniat.
- **Deriva în clipuri foarte lungi.** Un clip e mutat, nu întins. Între două înregistrări de câte o oră, la 20 ppm potrivirea fină cedează și rămâne doar cea grosieră, mai puțin precisă. Peste 100 ppm se pierde și aceea.
- **Sunetul ajunge mai târziu** la aparatele depărtate (3 ms pe metru), ca la orice sincronizare după sunet.
- **Două camere pe același sunet de la mixer** ies „dublură”, dar sunt puse tot la locul lor.
- **În browser**, decodorul poate ignora „edit list”-ul din MP4 (20–46 ms). Asta se verifică la interfață.

</details>
