# 🎾 Padel Americano

Let app til Americano-padel: opret arrangement → folk tilmelder sig med kaldenavn → tilfældige hold hver runde → live baner og stilling.

Ren HTML/JS (ingen build) + Firebase Auth + Firestore. Hostes på Netlify.

## Opsætning (ca. 10 min)

1. **Firebase** (nyt eller eksisterende projekt)
   - *Authentication → Sign-in method →* slå **Email/Password** til.
   - *Firestore Database →* opret databasen (production mode).
   - *Firestore → Rules →* indsæt indholdet af `firestore.rules`, og **skift `din@email.dk` til din egen e-mail**. Klik på Publish.
   - *Project settings → Your apps →* tilføj en Web-app og kopiér config-objektet.
2. **config.js**
   - Indsæt `firebaseConfig`.
   - Sæt `ADMIN_EMAILS` til samme e-mail som i rules.
3. **Netlify**: forbind GitHub-repoet (ingen build command, publish dir `.`), eller drag-and-drop mappen.
4. *Firebase → Authentication → Settings → Authorized domains:* tilføj dit `xxx.netlify.app`-domæne (bruges af "glemt kode"-mails).
5. Åbn appen, **opret en bruger med din admin-e-mail**, og så er "＋ Ny turnering" synlig.

## Sådan bruges den

- **Admin** opretter turneringen med mødested, dato, tid, baner (én pr. linje) og point pr. kamp. Del linket.
- **Spillere** klikker "Opret bruger & tilmeld mig" (kaldenavn + e-mail + kode). Det er det hele.
- **Start turnering / Næste runde**: makkere, modstandere og baner trækkes 100 % tilfældigt. Hvis der er flere spillere end pladser, sidder den over, der har siddet mindst over indtil nu.
- **Score**: tryk "Indtast score", vælg det ene holds point, og det andet hold får resten automatisk. Alle tilmeldte kan indtaste, og admin kan rette og nulstille.
- **Stilling** = summen af egne point i alle kampe (derefter sejre, så +/-).
- **Gæster** uden telefon kan tilføjes af admin.
- **Ny turnering**: "＋ Ny turnering" (husker sidste baner og sted) eller "♻️ Ny m. samme spillere".

## Point-anbefaling

| Point | Kamplængde | Runder på 2 timer (12 spillere/3 baner) |
|---|---|---|
| 16 | ~8 min | 11–12 |
| 21 | ~10–12 min | 9–10 |
| **24** (standard) | ~12–15 min | **7–8** |
| 32 | ~18–20 min | 5–6 |

24 er det klassiske valg: hver spiller server 6 gange, og det passer godt til en 2-timers booking.

## Filer

- `index.html`: layout og styling
- `app.js`: UI og Firebase
- `logic.js`: rundetrækning og stilling (ren logik)
- `config.js`: Firebase-config, admin-e-mail og standardværdier
- `firestore.rules`: sikkerhedsregler
