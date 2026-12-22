(function () {
  'use strict';
  var L = window.Logica, URL_FOGLIO = window.CONFIG.indirizzo;
  var OGNI = 20000, ATTESA_INVIO = 700, LIMITE = 30000;

  function $(id) { return document.getElementById(id); }
  function esc(t) { return String(t).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function plur(n, uno, tanti) { return n === 1 ? uno : tanti; }
  function icona(d) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'; }
  var ICO = { '1': icona('M5 12.5l4.6 4.6L19 7.4'), '2': icona('M6.5 6.5l11 11M17.5 6.5l-11 11'), '3': icona('M12 5v14M5 12h14') };
  var PAROLE = { '0': 'non segnato', '1': 'presente', '2': 'assente', '3': 'malato' };

  /* ---- memoria del dispositivo (può mancare, per esempio in navigazione privata) ---- */
  var memoria = {
    leggi: function (k) { try { return JSON.parse(localStorage.getItem('vivicat.' + k)); } catch (e) { return null; } },
    scrivi: function (k, v) { try { localStorage.setItem('vivicat.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    svuota: function () { try { ['parola', 'dati', 'coda', 'scheda'].forEach(function (k) { localStorage.removeItem('vivicat.' + k); }); } catch (e) {} }
  };

  var parola = memoria.leggi('parola') || '';
  var dati = memoria.leggi('dati');              // { v, schede } come arrivano dal foglio
  var coda = memoria.leggi('coda') || {};        // modifiche non ancora arrivate al foglio
  var nomeScheda = memoria.leggi('scheda');
  var oggi = L.oggiRoma(), giornoSel = oggi;
  var vistaCorrente = 'appello', filtro = 'tutti', barraSel = null, atletaAperto = null;
  var ultimoOk = null, errore = '', inviando = false, leggendo = false, generazione = 0;
  var tInvio = null, tGiro = null, prossimo = 0, ritardo = 0, scheda = null;

  /* ================= rete ================= */
  function chiama(corpo) {
    var ctrl = new AbortController(), t = setTimeout(function () { ctrl.abort(); }, LIMITE);
    // corpo di testo semplice: il browser non chiede permessi preliminari, che Apps Script non sa dare
    return fetch(URL_FOGLIO, { method: 'POST', body: JSON.stringify(Object.assign({ parola: parola }, corpo)), signal: ctrl.signal, redirect: 'follow' })
      .then(function (r) { return r.text(); })
      .then(function (testo) {
        var o;
        try { o = JSON.parse(testo); } catch (e) { throw { codice: 'rete', messaggio: 'Il foglio non risponde' }; }
        if (!o.ok) throw { codice: o.codice, messaggio: o.errore };
        return o;
      }, function () { throw { codice: 'rete', messaggio: navigator.onLine === false ? 'Sei senza rete' : 'Il foglio non risponde' }; })
      .finally(function () { clearTimeout(t); });
  }

  function leggi(aMano) {
    if (leggendo || inviando || !parola) return Promise.resolve();
    leggendo = true;
    var gen = generazione;
    stato();
    return chiama({ azione: 'leggi', v: dati ? dati.v : '' }).then(function (r) {
      ultimoOk = new Date(); errore = '';
      // se nel frattempo è partita una modifica questa fotografia può essere vecchia: si butta e si rilegge
      if (gen !== generazione) { prossimo = 1500; return; }
      if (!r.uguale) {
        dati = { v: r.v, schede: r.schede };
        memoria.scrivi('dati', dati);
        ridisegna();
      }
      if (aMano) messaggio('Dati aggiornati');
    }).catch(function (e) {
      errore = e.messaggio;
      if (e.codice === 'parola') return fuori('La parola d\'ordine è cambiata: scrivi quella nuova.');
      if (aMano) messaggio(e.messaggio);
      if (!dati) ridisegna();
    }).finally(function () { leggendo = false; stato(); });
  }

  function invia() {
    clearTimeout(tInvio);
    var k = Object.keys(coda)[0];
    if (!k || inviando || !parola) return;
    if (navigator.onLine === false) { stato(); return; }
    inviando = true; generazione++;
    var pacco = JSON.parse(JSON.stringify(coda[k]));
    stato();
    chiama(Object.assign({ azione: 'salva' }, pacco)).then(function (r) {
      ritardo = 0; errore = ''; ultimoOk = new Date();
      L.spedito(coda, pacco); salvaCoda();
      var s = trovaScheda(r.scheda);
      if (s && s.rosa.join('|') === r.rosa.join('|')) {
        s.giorni = s.giorni.map(function (g) { return g.d === r.giorno.d ? r.giorno : g; });
        memoria.scrivi('dati', dati);
      } else {
        riscarica();   // la rosa è cambiata nel foglio: si rilegge tutto
      }
      if (r.ignorati.length) messaggio('Non più nel foglio: ' + r.ignorati.join(', '));
      ridisegna();
    }).catch(function (e) {
      errore = e.messaggio;
      if (e.codice === 'parola') return fuori('La parola d\'ordine è cambiata: scrivi quella nuova. Le modifiche non inviate sono al sicuro.');
      if (e.codice === 'dati') {     // riprovare non servirebbe
        delete coda[k]; salvaCoda(); ritardo = 0; riscarica();
        messaggio('Non salvato: ' + e.messaggio); ridisegna();
      } else {
        ritardo = Math.min(ritardo ? ritardo * 2 : 3000, 60000);
      }
    }).finally(function () {
      inviando = false; generazione++;
      if (Object.keys(coda).length && parola) tInvio = setTimeout(invia, ritardo || 50);
      stato();
    });
  }

  function riscarica() { if (dati) dati.v = ''; programma(300); }

  function programma(ms) {
    clearTimeout(tGiro);
    tGiro = setTimeout(function () {
      if (document.hidden) return;   // si riparte quando la pagina torna visibile
      var p = Object.keys(coda).length ? (invia(), Promise.resolve()) : leggi();
      p.then(function () { var ms = prossimo || OGNI; prossimo = 0; programma(ms); });
    }, ms);
  }
  function risveglio() {
    if (document.hidden || !parola) return;
    var nuovo = L.oggiRoma();
    if (nuovo !== oggi) { if (giornoSel === oggi) giornoSel = nuovo; oggi = nuovo; ridisegna(); }
    ritardo = 0;
    invia();
    programma(Object.keys(coda).length ? 4000 : 0);
  }

  function salvaCoda() { memoria.scrivi('coda', coda); }
  function modifica(mod) {
    L.accoda(coda, scheda.nome, giornoSel, mod);
    salvaCoda(); generazione++; ritardo = 0;
    clearTimeout(tInvio);
    tInvio = setTimeout(invia, ATTESA_INVIO);
    stato();
  }

  function stato() {
    var n = Object.keys(coda).length, s = 'ok', t;
    if (inviando) { s = 'attesa'; t = 'Salvo'; }
    else if (n) { s = 'coda'; t = navigator.onLine === false ? 'Senza rete, da inviare' : ritardo ? 'Riprovo a salvare' : 'Da salvare'; }
    else if (leggendo && !ultimoOk) { s = 'attesa'; t = 'Collegamento'; }
    else if (errore) { s = 'errore'; t = 'Non aggiornato, riprova'; }
    else if (ultimoOk) t = 'Aggiornato ' + ('0' + ultimoOk.getHours()).slice(-2) + ':' + ('0' + ultimoOk.getMinutes()).slice(-2);
    else { s = 'attesa'; t = 'Collegamento'; }
    $('stato').dataset.s = s;
    if ($('statoTesto').textContent !== t) $('statoTesto').textContent = t;
    $('stato').title = errore || 'Rileggi il foglio adesso';
  }

  /* ================= disegno ================= */
  function trovaScheda(nome) { return dati && dati.schede.filter(function (s) { return s.nome === nome; })[0]; }
  function giornoDi(iso) { return scheda.giorni.filter(function (g) { return g.d === iso; })[0]; }

  function ridisegna() {
    if ($('app').hidden) return;
    var grezza = dati && (trovaScheda(nomeScheda) || dati.schede[0]);
    scheda = grezza ? L.vista(grezza, coda) : null;
    if (grezza) nomeScheda = grezza.nome;
    categorie();
    if (vistaCorrente === 'appello') appello();
    if (vistaCorrente === 'grafico') grafico();
    if (vistaCorrente === 'classifica') classifica();
    if ($('atleta').open && atletaAperto) schedaAtleta(atletaAperto);
    stato();
  }

  function categorie() {
    var c = $('categorie'), nomi = dati ? dati.schede.map(function (s) { return s.nome; }) : [];
    c.hidden = nomi.length < 2;
    c.innerHTML = nomi.map(function (n) { return '<button data-n="' + esc(n) + '" aria-pressed="' + (n === nomeScheda) + '">' + esc(n) + '</button>'; }).join('');
  }

  function conteggi(c) {
    return [['p', plur(c.p, 'presente', 'presenti'), 'var(--presente)'], ['a', plur(c.a, 'assente', 'assenti'), 'var(--assente)'],
      ['m', plur(c.m, 'malato', 'malati'), 'var(--malato)'], ['v', 'da segnare', '']].map(function (x) {
      return '<div' + (x[2] ? ' style="--c:' + x[2] + '"' : '') + '><dt>' + x[1] + '</dt><dd>' + c[x[0]] + '</dd></div>';
    }).join('');
  }
  function corda(classi) {
    var box = $('corda'), figli = box.children;
    if (figli.length !== classi.length) { box.innerHTML = classi.map(function (c) { return '<span class="' + c + '"></span>'; }).join(''); return; }
    classi.forEach(function (c, i) {
      var f = figli[i];
      if (f.classList.contains(c)) return;
      var tocco = vistaCorrente === 'appello' && /^s\d/.test(f.className);
      f.className = c;
      if (tocco) { void f.offsetWidth; f.className = c + ' tocco'; }
    });
  }

  /* ---- appello ---- */
  var firmaLista = '', firmaGiorni = '';
  function appello() {
    var p = L.parti(giornoSel);
    $('titolo').textContent = L.dataLunga(giornoSel) + (p.anno !== +oggi.slice(0, 4) ? ' ' + p.anno : '');
    $('tornaOggi').hidden = giornoSel === oggi || !scheda || !giornoDi(oggi);
    $('data').value = giornoSel;
    if (!scheda) {
      firmaLista = '';
      $('lista').className = 'lista vuota' + (errore || dati ? '' : ' attesa');
      $('lista').innerHTML = dati ? '<li class="vuoto"><span><strong>Nessuna categoria</strong>Nel foglio serve una scheda il cui nome comincia con CAT, con la parola Allenamento nella cella D1.</span></li>'
        : errore ? '<li class="vuoto"><span><strong>' + esc(errore) + '</strong>Tocca lo stato in alto a destra per riprovare.</span></li>' : '<li></li>'.repeat(8);
      blocca(true); $('conteggi').innerHTML = ''; corda([]);
      return;
    }
    $('data').min = scheda.giorni.length ? scheda.giorni[0].d : '';
    $('data').max = scheda.giorni.length ? scheda.giorni[scheda.giorni.length - 1].d : '';
    striscia();
    var g = giornoDi(giornoSel);
    blocca(!g);
    if (!g || !scheda.rosa.length) {
      firmaLista = '';
      $('lista').className = 'lista vuota';
      $('lista').innerHTML = '<li class="vuoto"><span>' + (!g ? '<strong>Questa data non è nel foglio</strong>Scegli un altro giorno dalla striscia o dal calendario.'
        : '<strong>Nessun atleta</strong>Nella riga 1 della scheda non ci sono nomi.') + '</span></li>';
      $('conteggi').innerHTML = ''; corda([]);
      return;
    }
    var st = L.ultimeSettimane(scheda, oggi), firma = scheda.nome + '\n' + scheda.rosa.join('\n');
    if (firma !== firmaLista) {
      firmaLista = firma;
      $('lista').className = 'lista';
      $('lista').innerHTML = scheda.rosa.map(function (nome, i) {
        var n = L.dividiNome(nome);
        return '<li data-i="' + i + '"><button class="chi" aria-label="Apri la scheda di ' + esc(nome) + '"><strong>' + esc(n.cognome) + '</strong><small>' +
          esc(n.nome) + (n.sigla ? ', ' + esc(n.sigla) : '') + '</small><small class="q"></small></button>' +
          '<div class="segni" role="group" aria-label="' + esc(nome) + '">' +
          [['1', 'Pres', 'Presente'], ['2', 'Ass', 'Assente'], ['3', 'Mal', 'Malato']].map(function (b) {
            return '<button data-v="' + b[0] + '" aria-label="' + b[2] + '">' + ICO[b[0]] + b[1] + '</button>';
          }).join('') + '</div></li>';
      }).join('');
    }
    var meta = Math.ceil(scheda.rosa.length / 2);
    $('lista').style.setProperty('--righe', meta);
    Array.prototype.forEach.call($('lista').children, function (li, i) {
      var c = g.s.charAt(i), pc = st.righe[i].perc, q = li.querySelector('.q');
      li.className = 's' + c + (i === meta ? ' cima' : '');
      li.querySelectorAll('.segni button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.v === c); });
      q.textContent = pc === null ? 'ancora nessun dato' : pc + '%';
      q.classList.toggle('sotto', L.sotto(pc));
    });
    $('conteggi').innerHTML = conteggi(L.conta(g.s, scheda.rosa.length));
    corda(g.s.split('').map(function (c) { return 's' + c; }));
    // mentre si scrive la nota non la si cambia sotto le dita
    if (document.activeElement !== $('nota') && $('nota').value !== g.n) $('nota').value = g.n;
  }
  function blocca(si) { $('tutti').disabled = $('azzera').disabled = si; $('riquadroNota').hidden = si; }

  function striscia() {
    var firma = scheda.nome + oggi + scheda.giorni.map(function (g) { return g.d + g.t; }).join(), box = $('giorni');
    if (firma !== firmaGiorni) {
      var x = box.scrollLeft, prima = !firmaGiorni, mese = '';
      firmaGiorni = firma;
      box.innerHTML = scheda.giorni.map(function (g) {
        var p = L.parti(g.d), h = '';
        if (p.mese !== mese) { mese = p.mese; h = '<span class="mese">' + L.maiusc(p.mese) + '</span>'; }
        return h + '<button data-d="' + g.d + '" class="' + (g.t === '1' ? 'fatto ' : '') + (g.d === oggi ? 'oggi' : '') + '" aria-label="' +
          L.dataLunga(g.d) + (g.t === '1' ? ', allenamento svolto' : '') + '">' + (g.d === oggi ? 'oggi' : p.giorno.slice(0, 3)) + '<b>' + p.n + '</b></button>';
      }).join('');
      box.scrollLeft = x;
      if (prima) box.dataset.sel = '';
    }
    box.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.d === giornoSel); });
    if (box.dataset.sel !== giornoSel) { centra(box, box.querySelector('[aria-pressed="true"]')); box.dataset.sel = giornoSel; }
  }
  function centra(box, b) { if (b) box.scrollLeft = b.offsetLeft - box.clientWidth / 2 + b.offsetWidth / 2; }

  function vaiGiorno(iso) {
    if (!iso || iso === giornoSel) return;
    $('nota').blur();
    giornoSel = iso;
    ridisegna();
    window.scrollTo(0, 0);
  }

  function segna(i, v) {
    var g = giornoDi(giornoSel);
    if (!g) return;
    var nuovo = g.s.charAt(i) === v ? '0' : v, cambi = {};
    cambi[scheda.rosa[i]] = nuovo;
    var s = g.s.split(''); s[i] = nuovo;
    // il primo segno dice che l'allenamento c'è stato; se si toglie l'ultimo, non risulta più svolto
    modifica({ cambi: cambi, t: /[123]/.test(s.join('')) ? '1' : '0' });
    if (navigator.vibrate) try { navigator.vibrate(8); } catch (e) {}
    ridisegna();
  }

  /* ---- grafico: presenti a ogni allenamento ---- */
  function grafico() {
    var box = $('grafico'), tot = scheda ? scheda.rosa.length : 0;
    var svolti = scheda ? scheda.giorni.filter(function (g) { return g.t === '1' && g.d <= oggi; }) : [];
    testaVista('Presenti a ogni allenamento', svolti.length ? 'Tocca una colonna per vedere la giornata.' : '');
    if (!svolti.length) {
      box.innerHTML = '<div class="vuoto" style="flex:1"><strong>' + (scheda ? 'Ancora nessun allenamento segnato' : errore ? esc(errore) : 'Carico la stagione') + '</strong></div>';
      $('dettaglio').innerHTML = '';
      return;
    }
    if (!svolti.some(function (g) { return g.d === barraSel; })) barraSel = svolti[svolti.length - 1].d;
    var vecchio = box.querySelector('.scorri'), x = vecchio ? vecchio.scrollLeft : null;
    var passo = tot <= 10 ? 2 : tot <= 25 ? 5 : 10, max = Math.ceil(Math.max(tot, 1) / passo) * passo, asse = '', righe = '', mese = '';
    for (var k = 0; k <= max; k += passo) {
      asse += '<span style="bottom:' + k / max * 100 + '%">' + k + '</span>';
      righe += '<i class="riga" style="top:' + (220 - k / max * 220) + 'px"></i>';
    }
    box.innerHTML = '<div class="asse" aria-hidden="true">' + asse + '</div><div class="scorri" tabindex="-1"><div class="barre">' + righe + svolti.map(function (g) {
      var p = L.parti(g.d), c = L.conta(g.s, tot), h = c.p / max * 220, m = '';
      if (p.mese !== mese) { m = '<span class="mese">' + L.maiusc(p.mese) + '</span>'; }
      var nuovo = m && mese; mese = p.mese;
      return '<button data-d="' + g.d + '"' + (nuovo ? ' class="nuovoMese"' : '') + ' aria-pressed="' + (g.d === barraSel) + '" aria-label="' + L.dataLunga(g.d) + ': ' + c.p + ' ' + plur(c.p, 'presente', 'presenti') + ' su ' + tot + '">' +
        '<span class="area"><i style="height:' + h + 'px"></i></span><span class="val" style="top:' + (220 - h - 34) + 'px">' + c.p + '</span>' +
        '<span class="et">' + p.giorno.slice(0, 3) + '<b>' + p.n + '</b></span>' + m + '</button>';
    }).join('') + '</div></div>';
    var sc = box.querySelector('.scorri');
    sc.scrollLeft = x === null ? sc.scrollWidth : x;
    var g = giornoDi(barraSel);
    $('dettaglio').innerHTML = '<h2>' + L.dataLunga(g.d) + '</h2><dl class="conteggi">' + conteggi(L.conta(g.s, tot)) + '</dl><button data-d="' + g.d + '">Apri la giornata</button>';
  }

  /* ---- classifica ---- */
  function testaVista(t, sotto) { $('titoloVista').innerHTML = '<h1>' + t + '</h1>' + (sotto ? '<p>' + sotto + '</p>' : ''); }
  function classifica() {
    if (!scheda) { testaVista('Classifica', ''); $('rango').innerHTML = '<li class="vuoto"><strong>' + (errore ? esc(errore) : 'Carico la stagione') + '</strong></li>'; corda([]); return; }
    var st = L.ultimeSettimane(scheda, oggi), righe = L.classifica(scheda, st), noti = righe.filter(function (r) { return r.perc !== null; });
    var ok = noti.filter(function (r) { return !L.sotto(r.perc); }).length, n = st.svolti.length;
    testaVista(ok + ' ' + plur(ok, 'atleta', 'atleti') + ' su ' + righe.length + ' al 70% o più',
      'Ultime 6 settimane, dal ' + L.dataBreve(st.dal) + ' al ' + L.dataBreve(st.al) + ': ' + n + ' ' + plur(n, 'allenamento', 'allenamenti') + '.');
    corda(righe.map(function (r) { return r.perc === null ? 's0' : L.sotto(r.perc) ? 'sotto' : 'sopra'; }));
    var visti = righe.map(function (r, i) { r.pos = i + 1; return r; }).filter(function (r) {
      return filtro === 'tutti' || (r.perc !== null && L.sotto(r.perc) === (filtro === 'sotto'));
    });
    $('rango').innerHTML = visti.map(function (r) {
      var x = L.dividiNome(r.nome), k = L.sotto(r.perc) ? ' sotto' : '';
      return '<li><button data-n="' + esc(r.nome) + '"><span class="pos">' + r.pos + '</span><span class="chi"><strong>' + esc(x.cognome) + '</strong><small>' + esc(x.nome) + (x.sigla ? ', ' + esc(x.sigla) : '') +
        '</small></span><span class="perc' + k + '">' + (r.perc === null ? 'n.d.' : r.perc + '%') + '</span><span class="pista' + k + '"><i style="width:' + (r.perc || 0) + '%"></i></span><span class="dati">' +
        r.pres + ' ' + plur(r.pres, 'presenza', 'presenze') + ', ' + r.ass + ' ' + plur(r.ass, 'assenza', 'assenze') + ', ' + r.mal + ' di malattia' + (r.vuoti ? ', ' + r.vuoti + ' non ' + plur(r.vuoti, 'segnato', 'segnati') : '') + '</span></button></li>';
    }).join('') || '<li class="vuoto" style="justify-content:center">Nessun atleta in questo gruppo.</li>';
  }

  /* ---- scheda dell'atleta ---- */
  function schedaAtleta(nome) {
    var i = scheda ? scheda.rosa.indexOf(nome) : -1, d = $('atleta');
    if (i < 0) { if (d.open) d.close(); return; }
    atletaAperto = nome;
    var n = L.dividiNome(nome), st = L.ultimeSettimane(scheda, oggi), r = st.righe[i], k = L.sotto(r.perc) ? ' sotto' : '';
    var tutta = L.statistiche(scheda, '0000-00-00', oggi), segnati = r.pres + r.ass + r.mal, y = d.scrollTop;
    d.innerHTML = '<header><h2 id="atletaNome">' + esc(n.cognome) + '<small>' + esc(n.nome) + (n.sigla ? ', ' + esc(n.sigla) : '') + '</small></h2>' +
      '<button class="chiudi" aria-label="Chiudi">' + ICO['2'] + '</button></header>' +
      '<div class="grande"><span class="perc' + k + '">' + (r.perc === null ? 'n.d.' : r.perc + '%') + '</span><span>ultime 6 settimane<br>' + segnati + ' ' + plur(segnati, 'allenamento segnato', 'allenamenti segnati') + '</span></div>' +
      '<div class="pista' + k + '"><i style="width:' + (r.perc || 0) + '%"></i></div>' +
      '<dl class="quattro">' + [[r.pres, 'presenze', 'var(--presente)'], [r.ass, 'assenze', 'var(--assente)'], [r.mal, 'malattia', 'var(--malato)'], [r.vuoti, 'non segnati', 'var(--vuoto)']].map(function (x) {
        return '<div style="--c:' + x[2] + '"><dt>' + x[1] + '</dt><dd>' + x[0] + '</dd></div>'; }).join('') + '</dl>' +
      '<h3>Allenamenti dal ' + L.dataBreve(st.dal) + ' al ' + L.dataBreve(st.al) + '</h3><ul class="sedute">' + st.svolti.map(function (g) {
        var c = g.s.charAt(i), p = L.parti(g.d);
        return '<li class="s' + c + '" aria-label="' + L.dataLunga(g.d) + ': ' + PAROLE[c] + '"><i>' + (ICO[c] || '') + '</i>' + p.giorno.slice(0, 3) + ' ' + p.n + '</li>';
      }).join('') + '</ul><p class="stagione"><span>Da inizio stagione, ' + tutta.svolti.length + ' ' + plur(tutta.svolti.length, 'allenamento', 'allenamenti') + '</span><b>' +
      (tutta.righe[i].perc === null ? 'n.d.' : tutta.righe[i].perc + '%') + '</b></p>';
    if (!d.open) { d.showModal(); d.scrollTop = 0; } else d.scrollTop = y;
  }

  /* ================= finestre e messaggi ================= */
  var tMsg;
  function messaggio(t) {
    var m = $('messaggio');
    m.textContent = t; m.classList.add('su');
    clearTimeout(tMsg); tMsg = setTimeout(function () { m.classList.remove('su'); }, 3200);
  }
  var seSi = null;
  function conferma(titolo, testo, azione, fai) {
    $('confermaTitolo').textContent = titolo; $('confermaTesto').textContent = testo; $('confermaSi').textContent = azione;
    seSi = fai;
    $('conferma').showModal();
  }
  $('confermaNo').onclick = function () { $('conferma').close(); };
  $('confermaSi').onclick = function () { var f = seSi; $('conferma').close(); if (f) f(); };
  $('conferma').addEventListener('close', function () { seSi = null; });
  [$('conferma'), $('atleta')].forEach(function (d) { d.addEventListener('click', function (e) { if (e.target === d) d.close(); }); });
  $('atleta').addEventListener('click', function (e) { if (e.target.closest('.chiudi')) this.close(); });
  $('atleta').addEventListener('close', function () { atletaAperto = null; });

  /* ================= comandi ================= */
  $('lista').addEventListener('click', function (e) {
    var b = e.target.closest('.segni button'), li = e.target.closest('li[data-i]');
    if (b) segna(+li.dataset.i, b.dataset.v);
    else if (e.target.closest('.chi')) schedaAtleta(scheda.rosa[+li.dataset.i]);
  });
  $('tutti').onclick = function () {
    var g = giornoDi(giornoSel), cambi = {}, n = 0;
    scheda.rosa.forEach(function (nome, i) { if (g.s.charAt(i) === '0') { cambi[nome] = '1'; n++; } });
    if (!n) return messaggio('Sono già tutti segnati');
    modifica({ cambi: cambi, t: '1' });
    ridisegna();
    messaggio(n + ' ' + plur(n, 'segnato presente', 'segnati presenti'));
  };
  $('azzera').onclick = function () {
    var g = giornoDi(giornoSel);
    if (!/[123]/.test(g.s) && g.t === '0') return messaggio('La giornata è già vuota');
    var iso = giornoSel, nome = scheda.nome;
    conferma('Azzerare la giornata?', 'Si tolgono tutti i segni di ' + L.dataLunga(iso).toLowerCase() + ' e l\'allenamento risulta non svolto. La nota resta.', 'Azzera', function () {
      if (iso !== giornoSel || !scheda || nome !== scheda.nome) return;
      var cambi = {};
      scheda.rosa.forEach(function (n) { cambi[n] = '0'; });
      modifica({ cambi: cambi, t: '0' });
      ridisegna();
    });
  };
  $('nota').addEventListener('input', function () { modifica({ n: this.value }); });
  $('nota').addEventListener('blur', function () { ridisegna(); });
  $('giorni').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) vaiGiorno(b.dataset.d); });
  $('data').addEventListener('change', function () { vaiGiorno(this.value); });
  $('data').addEventListener('click', function () { try { this.showPicker(); } catch (e) {} });
  $('tornaOggi').onclick = function () { vaiGiorno(oggi); };
  $('categorie').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b || b.dataset.n === nomeScheda) return;
    $('nota').blur();
    nomeScheda = b.dataset.n; memoria.scrivi('scheda', nomeScheda); barraSel = null;
    ridisegna();
  });
  document.querySelector('.schede').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) vai(b.dataset.vai); });
  function vai(v) {
    if (v === vistaCorrente) { window.scrollTo(0, 0); return; }
    vistaCorrente = v;
    document.querySelectorAll('.schede button').forEach(function (b) { if (b.dataset.vai === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    ['appello', 'grafico', 'classifica'].forEach(function (x) { $('v-' + x).hidden = x !== v; });
    var a = v === 'appello';
    $('dataRiga').hidden = $('giorni').hidden = $('conteggi').hidden = !a;
    $('titoloVista').hidden = a;
    $('bordo').classList.toggle('liscio', v === 'grafico');
    $('corda').hidden = v === 'grafico';
    $('corda').innerHTML = '';
    if (a) $('giorni').dataset.sel = '';
    if (v === 'grafico') $('grafico').innerHTML = '';
    ridisegna();
    window.scrollTo(0, 0);
  }
  $('grafico').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) { barraSel = b.dataset.d; grafico(); var f = $('grafico').querySelector('[data-d="' + barraSel + '"]'); f.focus({ preventScroll: true }); } });
  $('dettaglio').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) { giornoSel = b.dataset.d; vai('appello'); } });
  $('filtri').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    filtro = b.dataset.f;
    this.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
    classifica();
  });
  $('rango').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) schedaAtleta(b.dataset.n); });
  $('stato').onclick = function () { ritardo = 0; if (Object.keys(coda).length) invia(); else leggi(true); };

  /* ================= accesso ================= */
  function fuori(motivo) {
    parola = ''; memoria.scrivi('parola', '');
    clearTimeout(tGiro); clearTimeout(tInvio);
    [$('atleta'), $('conferma')].forEach(function (d) { if (d.open) d.close(); });
    $('app').hidden = true; $('accesso').hidden = false;
    $('erroreAccesso').textContent = motivo || '';
    $('parola').value = '';
  }
  function dentro() {
    $('accesso').hidden = true; $('app').hidden = false;
    ridisegna();
    invia();
    programma(0);
  }
  $('formAccesso').addEventListener('submit', function (e) {
    e.preventDefault();
    var b = $('entra');
    if (b.disabled) return;
    parola = $('parola').value.trim();
    b.disabled = true; b.textContent = 'Controllo'; $('erroreAccesso').textContent = '';
    chiama({ azione: 'leggi' }).then(function (r) {
      memoria.scrivi('parola', parola);
      dati = { v: r.v, schede: r.schede }; memoria.scrivi('dati', dati);
      ultimoOk = new Date(); errore = '';
      $('parola').value = '';
      dentro();
    }).catch(function (x) {
      parola = '';
      $('erroreAccesso').textContent = x.messaggio + (x.codice === 'rete' ? '. Riprova tra poco.' : '');
      $('parola').select();
    }).finally(function () { b.disabled = false; b.textContent = 'Entra'; });
  });
  $('esci').onclick = function () {
    var n = Object.keys(coda).length;
    conferma('Uscire da questo dispositivo?', n ? 'Ci sono modifiche non ancora arrivate al foglio: uscendo si perdono.' : 'Per rientrare servirà la parola d\'ordine. Il foglio non cambia.', 'Esci', function () {
      memoria.svuota(); dati = null; coda = {}; scheda = null; firmaLista = firmaGiorni = ''; giornoSel = oggi;
      vai('appello'); fuori('');
    });
  };

  document.addEventListener('visibilitychange', risveglio);
  window.addEventListener('online', risveglio);
  window.addEventListener('offline', stato);
  window.addEventListener('pageshow', function (e) { if (e.persisted) risveglio(); });
  window.addEventListener('storage', function (e) { if (e.key === 'vivicat.coda') { coda = memoria.leggi('coda') || {}; ridisegna(); } });
  window.addEventListener('beforeunload', function (e) { if (Object.keys(coda).length && !salvaRiuscita()) { e.preventDefault(); e.returnValue = ''; } });
  function salvaRiuscita() { return memoria.scrivi('coda', coda); }

  $('cordaAccesso').innerHTML = '<span></span>'.repeat(25);
  if (parola) dentro(); else fuori('');
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
})();
