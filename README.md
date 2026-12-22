# Presenze CAT Vivisport

Sito per l'appello della categoria. Legge e scrive direttamente nel foglio Google delle presenze,
lo stesso usato dalla web app precedente: il foglio è l'unica memoria e le due app si vedono attraverso di lui.

```
index.html, stile.css     la pagina
app.js                    schermate e sincronizzazione
logica.js                 percentuali, classifica, coda delle modifiche
config.js                 indirizzo del collegamento al foglio
sw.js                     apertura senza rete
apps-script/Codice.gs     lo script Google che legge e scrive il foglio (progetto separato dalla vecchia web app)
test/                     prove con un foglio finto e nomi inventati: node --test test/*.test.js
```

In questo repository **non ci sono nomi né presenze**: stanno solo nel foglio. Non aggiungere mai fogli esportati.

## Come si comporta

- Appello pronto: oggi l'app propone un segno per ogni atleta in base agli allenamenti recenti. I segni proposti sono
  tratteggiati e restano sul telefono: nel foglio vanno solo con Conferma, e si può annullare.
- Fuori dalla proposta ogni tocco si salva da solo e scrive solo quella casella. Senza rete resta sul telefono e parte appena torna.
- Il sito rilegge il foglio ogni 20 secondi e quando lo si riapre.
- La vecchia web app rilegge il foglio solo quando la si apre o si tocca "Aggiornato", e salva la giornata intera:
  se è rimasta aperta da prima, aggiornala prima di salvare, altrimenti riscrive quel giorno con ciò che ha a schermo.
- Percentuale: allenamenti svolti nelle ultime 6 settimane in cui l'atleta è segnato; un giorno di malattia vale un terzo.

## Accesso

Il sito è ad accesso libero: chi conosce l'indirizzo vede e modifica le presenze.
Per chiuderlo: Apps Script, progetto "Presenze CAT GitHub", Impostazioni progetto, Proprietà script, aggiungere `PAROLA`.
Vale subito e per tutti, senza toccare il codice; togliendola il sito torna libero.
Se invece si modifica `Codice.gs` serve una nuova versione da Gestisci deployment.
