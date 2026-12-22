# Zeppelin IT — Space Shooter

Joc 2D în browser: pilotezi o navă spațială și distrugi navele inamice care vin spre tine.
Te autentifici cu utilizator și parolă, iar progresul (niveluri deblocate, recorduri) se salvează în baza de date.

## Niveluri

| # | Nume | Obiectiv | Inamici |
|---|------|----------|---------|
| 1 | Patrula de frontieră | 15 nave distruse | recunoaștere (zbor drept) |
| 2 | Escadrila de interceptoare | 25 nave distruse | + zigzag, tunari care trag |
| 3 | Nava-amiral | 30 nave distruse, apoi boss | + kamikaze; boss cu două faze |
| 4 | Centura de asteroizi | 35 nave distruse | asteroizi de mărimi diferite printre nave |
| 5 | Roiul | 40 nave distruse | nave care se despart în două, tancuri blindate |
| 6 | Dreadnought | 40 nave distruse, apoi boss | toată flota; boss cu salve în inel |

Nivelurile se deblochează pe rând. Navele care trec de tine nu costă puncte, iar la final primești 500 de puncte pentru fiecare viață rămasă.

### Mod infinit

Disponibil din meniu de la început. Vin valuri de câte 20 de nave, tot mai dese și mai rapide, până pierzi toate viețile. Valul *n* aduce inamicii nivelului *n*, iar de la valul 6 vine toată flota. La fiecare al 5-lea val apare un boss (Nava-amiral și Dreadnought, pe rând), care de la valul 10 are tot mai multă viață.
Scorul devine credite pentru Hangar, cel mult 100.000 pe rundă. Recordul și valul maxim se salvează separat și nu intră în clasament. Configurația e în `ENDLESS` și `endlessWave()` din `public/js/levels.js`.

### Hangar (upgrade-uri)

Fiecare punct câștigat într-un nivel devine un credit. Din meniu, la **Hangar**, cumperi upgrade-uri pentru navă: Tun rapid, Motoare, Blindaj (vieți la start), Scut energetic (absoarbe lovituri), Proiectile grele (damage) și Amplificator (durata focului multiplicat).
Creditele cheltuite nu scad scorul din clasament, care se calculează din recordurile pe nivel. Prețurile și valorile sunt în `public/js/upgrades.js`.
Power-up-uri (cad din navele distruse):
- **III** (albastru): triplează gloanțele, 1 → 3 → 9 (plafon 9). Efectul durează 10 s și fiecare pastilă resetează timpul.
- **+** (verde): o viață în plus, maxim 5.
- **1** (roșu, negativ): te readuce la un singur glonț. Apare mai des cât timp ai focul multiplicat, așa că evită-l.

**Comenzi:** săgeți / WASD pentru mișcare, Space pentru foc, P / Esc pentru pauză, R pentru restart nivel, M pentru sunet. Butonul ⌂ din joc te întoarce la meniu. Pe telefon muți nava cu degetul, iar jocul umple tot ecranul.

**Setări → Mod de tragere:** pe **Automat**, nava trage singură cât timp ții degetul pe ecran. Pe **Manual**, apare butonul **FOC** în colțul din dreapta jos și tragi doar cât îl ții apăsat. Alegerea se păstrează în browser.

## Pornire

Ai nevoie de Node.js **22.13+** (`.node-version` îl alege automat cu fnm/nvm). Nu există dependențe npm.

```bash
cp .env.example .env    # apoi completează variabilele
npm start               # http://localhost:3000
npm run dev             # repornește la modificări
```

## Baza de date

Backend-ul se alege din `.env`:

- **Firebase** (Auth + Firestore): se folosește automat când variabilele `FIREBASE_*` sunt completate.
- **SQLite local** (`data/zeppelin.db`): se folosește când lipsește configurația Firebase sau când `DATA_BACKEND=sqlite`. E util pentru dezvoltare fără internet.

### Configurare Firebase

1. Firebase Console → creează proiectul → **Add app → Web**, apoi copiază valorile din `firebaseConfig` în `.env`.
2. **Authentication → Sign-in method → Email/Password → Enable**.
3. **Firestore Database → Create database** (de preferat o locație din UE, ex. `eur3`).
4. Publică regulile din `firestore.rules` (și ori de câte ori se schimbă numărul de niveluri sau de upgrade-uri): lipește-le în **Firestore → Rules**, sau rulează `firebase deploy --only firestore:rules --project <id>`.

Firebase cere email, așa că utilizatorul `pilot` devine intern `pilot@<project-id>.firebaseapp.com`. Jucătorul vede și folosește doar numele de utilizator.
Fiecare jucător are un document `players/{uid}`, iar regulile permit scrierea doar în documentul propriu și deblocarea nivelurilor câte unul.

Valorile `FIREBASE_*` sunt configurație publică de client (ajung oricum în browser). Securitatea vine din regulile Firestore, nu din ascunderea lor. Fișierul `.env` rămâne totuși în `.gitignore`.

## Deploy (Vercel)

Proiectul `zeppelin-it` din contul `cibuta562s-projects` servește `public/` ca site static, iar `/api/config` vine din `api/config.js`. Pe Vercel se folosește doar Firebase, pentru că SQLite nu are disc persistent acolo. Variabilele `FIREBASE_*` sunt setate în proiectul Vercel (Production).

```bash
vercel deploy --prod --scope cibuta562s-projects
```

## Structură

```
server/
  index.js        server HTTP: fișiere statice, /api/config, rutele SQLite
  api-sqlite.js   rutele REST pentru backend-ul local
  auth.js         parole (scrypt), sesiuni în cookie HttpOnly, rate limit la login
  db.js           schema și interogările SQLite (node:sqlite)
public/
  index.html, css/style.css
  js/main.js      ecrane: login, meniu, rezultate
  js/backend.js   aceeași interfață pentru SQLite și Firebase
  js/game.js      motorul jocului (canvas)
  js/levels.js    configurația nivelurilor, inamicilor și boss-ilor
  js/upgrades.js  upgrade-urile navei (prețuri, valori)
  js/audio.js     efecte sonore sintetizate (Web Audio)
firestore.rules   regulile de securitate Firestore
```

## Limitări

Scorul se calculează în browser, deci un jucător hotărât îl poate falsifica. Serverul și regulile Firestore limitează doar valorile: maxim 100.000 de puncte pe nivel, deblocarea nivelurilor câte unul și upgrade-uri cumpărate treptat. Prețul upgrade-urilor e verificat de server (SQLite), dar nu și de regulile Firestore. Pentru un clasament competitiv ar trebui validat scorul pe server, de exemplu printr-o Cloud Function.
