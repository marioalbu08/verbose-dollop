# Sursa exemplului

`concert.mp3` (6 min 35 s, mono, 16 kHz, 32 kb/s) e lipit din două înregistrări ale **United States Air Force Heritage of America Band** (Concert Band), cu 3 secunde de liniște între ele:

1. „The Stars and Stripes Forever” (John Philip Sousa), https://commons.wikimedia.org/wiki/File:The_Stars_and_Stripes_Forever_-_Concert_Band_-_United_States_Air_Force_Heritage_of_America_Band.mp3
2. „Lassus Trombone” (Henry Fillmore), https://commons.wikimedia.org/wiki/File:Lassus_Trombone_-_Concert_Band_-_United_States_Air_Force_Heritage_of_America_Band.mp3

Ambele sunt în **domeniul public**: sunt înregistrări făcute de United States Air Force, adică lucrări ale guvernului SUA, publicate pe https://www.music.af.mil/Multimedia/Music/Public-Domain-Music/.

Comanda cu care a fost făcut fișierul:

```
ffmpeg -i stars.mp3 -i lassus.mp3 -f lavfi -t 3 -i anullsrc=r=44100:cl=stereo \
  -filter_complex "[0:a][2:a][1:a]concat=n=3:v=0:a=1,pan=mono|c0=0.5*c0+0.5*c1,aresample=16000[a]" \
  -map "[a]" -map_metadata -1 -c:a libmp3lame -b:a 32k -ar 16000 -ac 1 concert.mp3
```

Pagina „filmează” concertul cu aparate simulate (`app/demo.js`): fiecare aparat are ceasul lui greșit, altă distanță față de scenă, alt ecou, altă egalizare și alt zgomot.
