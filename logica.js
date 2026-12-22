/* Calcoli puri: nessun accesso alla pagina né alla rete, così si possono provare da soli. */
(function (radice) {
  'use strict';

  var REGOLE = { soglia: 70, pesoMalattia: 1 / 3, finestra: 42 };

  var MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  var GIORNI = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];

  /* ---- date: sempre stringhe aaaa-mm-gg, con i conti in UTC per non inciampare nell'ora legale ---- */
  function aData(iso) { var p = iso.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
  function piuGiorni(iso, n) { var d = aData(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function oggiRoma(adesso) {
    var p = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(adesso || new Date()).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day;
  }
  function parti(iso) {
    var d = aData(iso);
    return { giorno: GIORNI[d.getUTCDay()], n: d.getUTCDate(), mese: MESI[d.getUTCMonth()], anno: d.getUTCFullYear() };
  }
  function maiusc(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
  function dataLunga(iso) { var p = parti(iso); return maiusc(p.giorno) + ' ' + p.n + ' ' + p.mese; }
  function dataBreve(iso) { var p = parti(iso); return p.n + ' ' + p.mese.slice(0, 3); }

  /* "DI BITONTO Enrico (ASS)" -> cognome, nome, sigla */
  function dividiNome(testo) {
    var m = /^(.*?)\s*(?:\(([^()]*)\))?$/.exec(String(testo).trim());
    var parole = m[1].split(' ').filter(Boolean), i = 0;
    while (i < parole.length && parole[i] === parole[i].toUpperCase()) i++;
    if (!i) i = 1;
    var cognome = parole.slice(0, i).join(' ').toLowerCase().replace(/(^|[\s'’-])(\S)/g, function (_, a, b) { return a + b.toUpperCase(); });
    return { cognome: cognome, nome: parole.slice(i).join(' '), sigla: (m[2] || '').trim() };
  }

  /* conta gli allenamenti svolti tra dal e al (compresi); le caselle vuote non contano */
  function statistiche(scheda, dal, al) {
    var righe = scheda.rosa.map(function () { return { pres: 0, ass: 0, mal: 0, vuoti: 0, perc: null }; });
    var svolti = scheda.giorni.filter(function (g) { return g.t === '1' && g.d >= dal && g.d <= al; });
    svolti.forEach(function (g) {
      righe.forEach(function (r, i) {
        var c = g.s.charAt(i);
        if (c === '1') r.pres++; else if (c === '2') r.ass++; else if (c === '3') r.mal++; else r.vuoti++;
      });
    });
    righe.forEach(function (r) {
      var den = r.pres + r.ass + r.mal;
      if (den) r.perc = Math.round((r.pres + r.mal * REGOLE.pesoMalattia) / den * 100);
    });
    return { dal: dal, al: al, svolti: svolti, righe: righe };
  }
  function ultimeSettimane(scheda, oggi) { return statistiche(scheda, piuGiorni(oggi, -(REGOLE.finestra - 1)), oggi); }
  function sotto(perc) { return perc !== null && perc < REGOLE.soglia; }

  function classifica(scheda, st) {
    return scheda.rosa.map(function (nome, i) { return Object.assign({ i: i, nome: nome }, st.righe[i]); })
      .sort(function (a, b) { return (b.perc === null ? -1 : b.perc) - (a.perc === null ? -1 : a.perc) || a.i - b.i; });
  }

  function conta(s, totale) {
    var c = { p: 0, a: 0, m: 0, v: 0 };
    for (var i = 0; i < totale; i++) c[{ 1: 'p', 2: 'a', 3: 'm' }[s.charAt(i)] || 'v']++;
    return c;
  }

  /* ---- appello già pronto ----
     Chi era malato resta malato; per gli altri decide l'abitudine recente, dando peso doppio allo stesso giorno
     della settimana; chi non viene segnato da 10 allenamenti resta vuoto. È solo una proposta: va confermata. */
  function proposta(scheda, iso) {
    var prima = scheda.giorni.filter(function (g) { return g.t === '1' && g.d < iso; }), giorno = parti(iso).giorno;
    var stesso = prima.filter(function (g) { return parti(g.d).giorno === giorno; });
    if (prima.length < 5 || !stesso.length || stesso[stesso.length - 1].d < piuGiorni(iso, -28)) return null;
    var out = {};
    scheda.rosa.forEach(function (nome, i) {
      function segni(gg, n) { return gg.map(function (g) { return g.s.charAt(i); }).filter(function (c) { return c === '1' || c === '2'; }).slice(-n); }
      function pres(l) { return l.filter(function (c) { return c === '1'; }).length; }
      var u = segni(prima, 6), s = segni(stesso, 4);
      if (prima.slice(-10).every(function (g) { return g.s.charAt(i) === '0'; }) && prima.length >= 10) out[nome] = '0';
      else if (prima[prima.length - 1].s.charAt(i) === '3') out[nome] = '3';
      else out[nome] = (pres(s) * 2 + pres(u) + 1) / (s.length * 2 + u.length + 1) >= 0.5 ? '1' : '2';
    });
    return out;
  }
  /* i segni già nel foglio vincono sempre: la bozza riempie solo le caselle vuote */
  function conBozza(s, rosa, segni) {
    return rosa.map(function (n, i) { var c = s.charAt(i); return c !== '0' ? c : (segni[n] || '0'); }).join('');
  }

  /* ---- coda delle modifiche non ancora arrivate al foglio ----
     coda = { "scheda|data": { scheda, d, t?, cambi: {nome: codice}, n? } } */
  function chiave(scheda, d) { return scheda + '|' + d; }
  function accoda(coda, scheda, d, mod) {
    var k = chiave(scheda, d), x = coda[k] || (coda[k] = { scheda: scheda, d: d, cambi: {} });
    Object.keys(mod.cambi || {}).forEach(function (n) { x.cambi[n] = mod.cambi[n]; });
    if (mod.t !== undefined) x.t = mod.t;
    if (mod.n !== undefined) x.n = mod.n;
    return coda;
  }
  /* toglie dalla coda solo ciò che è stato spedito e nel frattempo non è cambiato di nuovo */
  function spedito(coda, inviato) {
    var k = chiave(inviato.scheda, inviato.d), x = coda[k];
    if (!x) return coda;
    Object.keys(inviato.cambi).forEach(function (n) { if (x.cambi[n] === inviato.cambi[n]) delete x.cambi[n]; });
    if (x.t === inviato.t) delete x.t;
    if (x.n === inviato.n) delete x.n;
    if (!Object.keys(x.cambi).length && x.t === undefined && x.n === undefined) delete coda[k];
    return coda;
  }
  function conModifica(giorno, rosa, mod) {
    if (!mod) return giorno;
    var s = rosa.map(function (n, i) {
      return Object.prototype.hasOwnProperty.call(mod.cambi, n) ? mod.cambi[n] : (giorno.s.charAt(i) || '0');
    }).join('');
    return { d: giorno.d, t: mod.t !== undefined ? mod.t : giorno.t, s: s, n: mod.n !== undefined ? mod.n : giorno.n };
  }
  /* quello che si vede = foglio + modifiche ancora in viaggio */
  function vista(scheda, coda) {
    return {
      nome: scheda.nome, rosa: scheda.rosa,
      giorni: scheda.giorni.map(function (g) { return conModifica(g, scheda.rosa, coda[chiave(scheda.nome, g.d)]); })
    };
  }

  var api = {
    REGOLE: REGOLE, piuGiorni: piuGiorni, oggiRoma: oggiRoma, parti: parti, maiusc: maiusc, dataLunga: dataLunga, dataBreve: dataBreve,
    dividiNome: dividiNome, statistiche: statistiche, ultimeSettimane: ultimeSettimane, sotto: sotto, classifica: classifica,
    conta: conta, chiave: chiave, proposta: proposta, conBozza: conBozza, accoda: accoda, spedito: spedito, vista: vista
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else radice.Logica = api;
})(typeof self !== 'undefined' ? self : this);
