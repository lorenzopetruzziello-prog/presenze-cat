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
    scrivi: function (k, v) { try { localStorage.setItem('vivicat.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };

  var parola = memoria.leggi('parola') || '';    // serve solo se un giorno si imposta PAROLA nello script
  var dati = memoria.leggi('dati');              // { v, schede } come arrivano dal foglio
  var coda = memoria.leggi('coda') || {};        // modifiche non ancora arrivate al foglio
  var bozza = memoria.leggi('bozza');            // appello pronto non ancora confermato: { scheda, d, segni, visti }
  var scartata = memoria.leggi('scartata');      // "scheda|data" in cui l'appello pronto è stato chiuso
  var nomeScheda = memoria.leggi('scheda');
  var oggi = L.oggiRoma(), giornoSel = oggi;
  var vistaCorrente = 'appello', filtro = 'tutti', barraSel = null, atletaAperto = null;
  var ultimoOk = null, errore = '', chiuso = false, inviando = false, leggendo = false, generazione = 0;
  var tInvio = null, tGiro = null, prossimo = 0, ritardo = 0, scheda = null;

  /* ================= rete ================= */
  function chiama(corpo) {
    if (!/^https:/.test(URL_FOGLIO)) return Promise.reject({ codice: 'rete', messaggio: 'Il sito non è ancora collegato al foglio' });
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
    if (leggendo || inviando || chiuso) return Promise.resolve();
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
      if (e.codice === 'parola') return fuori(parola ? 'La parola d\'ordine è cambiata: scrivi quella nuova.' : '');
      if (aMano) messaggio(e.messaggio);
      if (!dati) ridisegna();
    }).finally(function () { leggendo = false; stato(); });
  }

  function invia() {
    clearTimeout(tInvio);
    var k = Object.keys(coda)[0];
    if (!k || inviando || chiuso) return;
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
      } else riscarica();   // la rosa è cambiata nel foglio: si rilegge tutto
      if (r.ignorati.length) messaggio('Non più nel foglio: ' + r.ignorati.join(', '));
      ridisegna();
    }).catch(function (e) {
      errore = e.messaggio;
      if (e.codice === 'parola') return fuori('Serve la parola d\'ordine. Le modifiche non inviate sono al sicuro.');
      if (e.codice === 'dati') {     // riprovare non servirebbe
        delete coda[k]; salvaCoda(); ritardo = 0; riscarica();
        messaggio('Non salvato: ' + e.messaggio); ridisegna();
      } else ritardo = Math.min(ritardo ? ritardo * 2 : 3000, 60000);
    }).finally(function () {
      inviando = false; generazione++;
      if (Object.keys(coda).length && !chiuso) tInvio = setTimeout(invia, ritardo || 50);
      stato();
    });
  }

  function riscarica() { if (dati) dati.v = ''; programma(300); }
  function programma(ms) {
    clearTimeout(tGiro);
    tGiro = setTimeout(function () {
      if (document.hidden || chiuso) return;   // si riparte quando la pagina torna visibile
      var p = Object.keys(coda).length ? (invia(), Promise.resolve()) : leggi();
      p.then(function () { var ms = prossimo || OGNI; prossimo = 0; programma(ms); });
    }, ms);
  }
  function risveglio() {
    if (document.hidden || chiuso) return;
    var nuovo = L.oggiRoma();
    if (nuovo !== oggi) { if (giornoSel === oggi) giornoSel = nuovo; oggi = nuovo; ridisegna(); }
    ritardo = 0;
    invia();
    programma(Object.keys(coda).length ? 4000 : 0);
  }

  function salvaCoda() { return memoria.scrivi('coda', coda); }
  function modifica(mod, nome, iso) {
    L.accoda(coda, nome || scheda.nome, iso || giornoSel, mod);
    salvaCoda(); generazione++; ritardo = 0;
    clearTimeout(tInvio);
    tInvio = setTimeout(invia, ATTESA_INVIO);
    stato();
  }

  function stato() {
    var n = Object.keys(coda).length, s = 'ok', t;
    if (inviando) { s = 'attesa'; t = 'Salvo'; }
    else if (n) { s = 'coda'; t = navigator.onLine === false ? 'Senza rete, da inviare' : ritardo ? 'Riprovo a salvare' : 'Da salvare'; }
    else if (errore && !leggendo) { s = 'errore'; t = navigator.onLine === false ? 'Senza rete' : 'Non aggiornato, riprova'; }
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
    if (chiuso) return;
    var grezza = dati && (trovaScheda(nomeScheda) || dati.schede[0]);
    scheda = grezza ? L.vista(grezza, coda) : null;
    if (grezza) nomeScheda = grezza.nome;
    categorie();
    ({ appello: appello, grafico: grafico, classifica: classifica })[vistaCorrente]();
    if ($('atleta').open && atletaAperto) schedaAtleta(atletaAperto);
    stato();
  }

  function categorie() {
    var c = $('categorie'), nomi = dati ? dati.schede.map(function (s) { return s.nome; }) : [];
    c.hidden = nomi.length < 2;
    var h = nomi.map(function (n) { return '<button data-n="' + esc(n) + '" aria-pressed="' + (n === nomeScheda) + '">' + esc(n) + '</button>'; }).join('');
    if (c.dataset.h !== h) { c.innerHTML = h; c.dataset.h = h; }
  }

  /* il pannello grande in alto; i segmenti si aggiornano sul posto così l'altezza si anima */
  function riepilogo(o) {
    var box = $('riepilogo'), firma = [o.titolo, o.testo, o.dl ? 1 : 0, o.classi.length, o.piede].join('|');
    box.hidden = false;
    if (box.dataset.f !== firma) {
      box.dataset.f = firma;
      box.innerHTML = (o.titolo ? '<h2>' + o.titolo + '</h2>' : '') + '<p class="num"><b></b><span>' + o.testo + '</span></p>' + (o.dl ? '<dl></dl>' : '<span></span>') +
        '<div class="segmenti" aria-hidden="true">' + '<i></i>'.repeat(o.classi.length) + '</div>' + (o.piede ? '<small>' + o.piede + '</small>' : '');
    }
    box.querySelector('.num b').textContent = o.n;
    if (o.dl) box.querySelector('dl').innerHTML = o.dl;
    var seg = box.querySelector('.segmenti').children;
    o.classi.forEach(function (c, i) { if (seg[i].className !== c) seg[i].className = c; });
  }
  function conteggi(c) {
    return '<div class="a"><dt>' + plur(c.a, 'assente', 'assenti') + '</dt><dd>' + c.a + '</dd></div><div class="m"><dt>' + plur(c.m, 'malato', 'malati') + '</dt><dd>' + c.m + '</dd></div><div><dt>da segnare</dt><dd>' + c.v + '</dd></div>';
  }
  function testoPresenti(n, tot) { return plur(n, 'presente', 'presenti') + '<br>su ' + tot; }

  /* ---- appello ---- */
  var firmaLista = '', firmaGiorni = '';
  function vuoto(titolo, testo, bottone) {
    firmaLista = '';
    $('lista').className = 'lista';
    $('lista').innerHTML = '<li class="vuoto"><strong>' + esc(titolo) + '</strong><span>' + esc(testo) + '</span>' + (bottone ? '<button class="tenue" data-riprova>Riprova</button>' : '') + '</li>';
    $('colonne').hidden = $('riepilogo').hidden = $('azioni').hidden = $('riquadroNota').hidden = $('proposta').hidden = true;
    document.body.classList.remove('conProposta'); $('mini').textContent = '';
  }
  function appello() {
    var p = L.parti(giornoSel);
    $('titolo').textContent = L.dataLunga(giornoSel) + (p.anno !== +oggi.slice(0, 4) ? ' ' + p.anno : '');
    $('tornaOggi').hidden = giornoSel === oggi || !scheda || !giornoDi(oggi);
    $('data').value = giornoSel;
    if (!scheda) {
      if (dati) return vuoto('Nessuna categoria', 'Nel foglio serve una scheda il cui nome comincia con CAT, con la parola Allenamento nella cella D1.');
      if (errore) return vuoto(errore, 'Le presenze compaiono appena il collegamento torna.', true);
      vuoto('', '');
      $('lista').className = 'lista attesa'; $('lista').innerHTML = '<li></li>'.repeat(8);
      $('lista').setAttribute('aria-label', 'Carico le presenze');
      return;
    }
    $('lista').removeAttribute('aria-label');
    if (scheda.giorni.length) { $('data').min = scheda.giorni[0].d; $('data').max = scheda.giorni[scheda.giorni.length - 1].d; }
    striscia();
    var g = giornoDi(giornoSel);
    if (!g) return vuoto('Questa data non è nel foglio', 'Scegli un altro giorno dalla striscia o dal calendario.');
    if (!scheda.rosa.length) return vuoto('Nessun atleta', 'Nella riga 1 della scheda non ci sono nomi.');

    preparaBozza(g);
    var b = bozzaQui(), s = b ? L.conBozza(g.s, scheda.rosa, b.segni) : g.s;
    var st = L.ultimeSettimane(scheda, oggi), firma = scheda.nome + '\n' + scheda.rosa.join('\n');
    if (firma !== firmaLista) {
      firmaLista = firma;
      $('lista').className = 'lista';
      $('lista').innerHTML = scheda.rosa.map(function (nome, i) {
        var n = L.dividiNome(nome);
        return '<li data-i="' + i + '"><button class="chi"><span class="anello"><svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19"/><circle class="q" cx="22" cy="22" r="19" pathLength="100"/></svg><span class="pc"></span></span>' +
          '<span class="nm"><strong>' + esc(n.cognome) + '</strong><small>' + esc(n.nome) + (n.sigla ? ', ' + esc(n.sigla) : '') + '</small></span></button>' +
          '<div class="segni" role="group" aria-label="' + esc(n.cognome + ' ' + n.nome) + '">' + ['1', '2', '3'].map(function (v) { return '<button data-v="' + v + '">' + ICO[v] + '</button>'; }).join('') + '</div></li>';
      }).join('');
    }
    Array.prototype.forEach.call($('lista').children, function (li, i) {
      var nome = scheda.rosa[i], c = s.charAt(i), pc = st.righe[i].perc, a = li.querySelector('.anello'), prop = proposto(g, b, nome, i), n = L.dividiNome(nome);
      li.querySelector('.chi').setAttribute('aria-label', n.cognome + ' ' + n.nome + ', ' + (pc === null ? 'ancora nessun dato' : pc + '% di presenze') + ', apri la scheda');
      li.querySelectorAll('.segni button').forEach(function (x) {
        var on = x.dataset.v === c;
        x.setAttribute('aria-pressed', on);
        x.setAttribute('aria-label', L.maiusc(PAROLE[x.dataset.v]) + (on && prop ? ', proposto' : ''));
        x.classList.toggle('bozza', on && prop);
      });
      a.classList.toggle('sotto', L.sotto(pc));
      a.querySelector('.pc').textContent = pc === null ? '-' : pc;
      a.querySelector('.q').style.strokeDasharray = pc ? pc + ' 100' : '0 200';
    });
    var c = L.conta(s, scheda.rosa.length);
    riepilogo({ n: c.p, testo: testoPresenti(c.p, scheda.rosa.length), dl: conteggi(c), classi: s.split('').map(function (x, i) { return 's' + x + (x !== '0' && proposto(g, b, scheda.rosa[i], i) ? ' bozza' : ''); }) });
    $('mini').innerHTML = L.dataBreve(giornoSel) + ', <b>' + c.p + '</b> su ' + scheda.rosa.length;
    var daConf = b ? scheda.rosa.filter(function (n, i) { return g.s.charAt(i) === '0' && (b.segni[n] || '0') !== '0'; }).length : 0;
    $('azioni').hidden = !!b; $('proposta').hidden = !b; $('riquadroNota').hidden = false; $('colonne').hidden = false;
    document.body.classList.toggle('conProposta', !!b);
    if (b) {
      $('propostaTesto').textContent = 'Appello pronto: controlla e tocca solo chi è diverso.';
      $('confermaAppello').textContent = 'Conferma ' + daConf; $('confermaAppello').disabled = !daConf;
    }
    // mentre si scrive la nota non la si cambia sotto le dita
    if (document.activeElement !== $('nota') && $('nota').value !== g.n) $('nota').value = g.n;
  }

  /* ---- appello pronto: una bozza sul telefono, nel foglio va solo dopo la conferma ---- */
  function bozzaQui() { return bozza && scheda && bozza.scheda === scheda.nome && bozza.d === giornoSel ? bozza : null; }
  function proposto(g, b, nome, i) { return !!b && g.s.charAt(i) === '0' && !b.visti[nome]; }
  function salvaBozza() { memoria.scrivi('bozza', bozza); }
  function preparaBozza(g) {
    var b = bozzaQui();
    if (b && !/0/.test(g.s)) { bozza = null; salvaBozza(); return; }      // nel frattempo hanno segnato tutti
    if (b || giornoSel !== oggi || g.t === '1' || /[123]/.test(g.s) || scartata === L.chiave(scheda.nome, oggi)) return;
    if (!ultimoOk) return;                                               // si propone solo su dati freschi
    var segni = L.proposta(scheda, oggi);
    if (segni) { bozza = { scheda: scheda.nome, d: oggi, segni: segni, visti: {} }; salvaBozza(); }
  }
  function chiudiBozza() { scartata = L.chiave(bozza.scheda, bozza.d); memoria.scrivi('scartata', scartata); bozza = null; salvaBozza(); }

  $('confermaAppello').onclick = function () {
    var g = giornoDi(giornoSel), b = bozzaQui(), cambi = {};
    if (!g || !b) return;
    scheda.rosa.forEach(function (n, i) { if (g.s.charAt(i) === '0' && (b.segni[n] || '0') !== '0') cambi[n] = b.segni[n]; });
    var copia = JSON.parse(JSON.stringify(b));
    chiudiBozza();
    conAnnulla('Appello confermato', cambi, '1', function () { bozza = copia; scartata = null; salvaBozza(); memoria.scrivi('scartata', null); });
    $('titolo').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  };
  $('scarta').onclick = function () {
    var copia = JSON.parse(JSON.stringify(bozza));
    chiudiBozza(); ridisegna(); $('tutti').focus({ preventScroll: true });
    messaggio('Proposta scartata', function () { bozza = copia; scartata = null; salvaBozza(); memoria.scrivi('scartata', null); ridisegna(); });
  };

  /* applica una modifica a più atleti e offre di tornare esattamente a prima */
  function conAnnulla(testo, cambi, t, dopo) {
    var g = giornoDi(giornoSel), nome = scheda.nome, iso = giornoSel, prima = {};
    scheda.rosa.forEach(function (n, i) { if (n in cambi) prima[n] = g.s.charAt(i); });
    var tPrima = g.t;
    modifica({ cambi: cambi, t: t });
    ridisegna();
    messaggio(testo, function () {
      modifica({ cambi: prima, t: tPrima }, nome, iso);
      if (dopo) dopo();
      ridisegna();
    });
  }

  function striscia() {
    var firma = scheda.nome + oggi + scheda.giorni.map(function (g) { return g.d + g.t; }).join(), box = $('giorni');
    if (firma !== firmaGiorni) {
      var x = box.scrollLeft, mese = '', dentro = box.contains(document.activeElement);
      firmaGiorni = firma;
      box.innerHTML = scheda.giorni.map(function (g) {
        var p = L.parti(g.d), h = '';
        if (p.mese !== mese) { mese = p.mese; h = '<span class="mese" aria-hidden="true">' + L.maiusc(p.mese) + '</span>'; }
        return h + '<button data-d="' + g.d + '" class="' + (g.t === '1' ? 'fatto ' : '') + (g.d === oggi ? 'oggi' : '') + '"><span class="voce">' + (g.d === oggi ? 'Oggi, ' : '') +
          L.dataLunga(g.d) + (g.t === '1' ? ', allenamento svolto' : '') + '</span><span class="vis" aria-hidden="true">' + (g.d === oggi ? 'oggi' : p.giorno.slice(0, 3)) + '<b>' + p.n + '</b></span></button>';
      }).join('');
      box.scrollLeft = x;
      if (dentro) setTimeout(function () { var b = box.querySelector('[aria-pressed="true"]'); if (b) b.focus({ preventScroll: true }); });
    }
    segnaScelto(box, giornoSel);
    if (box.dataset.sel !== giornoSel) { centra(box); box.dataset.sel = giornoSel; }
  }
  function segnaScelto(box, iso) {
    var trovato = false;
    box.querySelectorAll('button').forEach(function (b) { var on = b.dataset.d === iso; trovato = trovato || on; b.setAttribute('aria-pressed', on); b.tabIndex = on ? 0 : -1; });
    if (!trovato && box.querySelector('button')) box.querySelector('button').tabIndex = 0;
  }
  function centra(box) { var b = box.querySelector('[aria-pressed="true"]'); if (b) box.scrollLeft = b.offsetLeft - box.clientWidth / 2 + b.offsetWidth / 2; }
  /* un solo punto di tabulazione per la striscia e per il grafico, dentro ci si muove con le frecce */
  function frecce(box, scegli) {
    box.addEventListener('keydown', function (e) {
      var l = Array.prototype.slice.call(box.querySelectorAll('button')), i = l.indexOf(document.activeElement);
      if (i < 0) return;
      var j = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: l.length - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault();
      if (!l[j]) return;
      var d = l[j].dataset.d;
      scegli(d);
      var b = box.querySelector('[data-d="' + d + '"]'); if (b) b.focus({ preventScroll: true });
    });
  }

  function vaiGiorno(iso, fermo) {
    if (!iso || iso === giornoSel) return;
    $('nota').blur();
    giornoSel = iso;
    zitto();
    ridisegna();
    if (!fermo) window.scrollTo(0, 0);
  }

  function segna(i, v) {
    var g = giornoDi(giornoSel), nome = scheda.rosa[i], b = bozzaQui();
    if (!g) return;
    if (navigator.vibrate) try { navigator.vibrate(8); } catch (e) {}
    if (b && g.s.charAt(i) === '0') {
      if (b.visti[nome] && b.segni[nome] === v) b.segni[nome] = '0'; else b.segni[nome] = v;
      b.visti[nome] = 1;
      salvaBozza(); ridisegna();
      return;
    }
    var nuovo = g.s.charAt(i) === v ? '0' : v, cambi = {}, s = g.s.split('');
    cambi[nome] = nuovo; s[i] = nuovo;
    // il primo segno dice che l'allenamento c'è stato; se si toglie l'ultimo, non risulta più svolto
    modifica({ cambi: cambi, t: /[123]/.test(s.join('')) ? '1' : '0' });
    ridisegna();
  }

  /* ---- grafico: presenti a ogni allenamento ---- */
  function grafico() {
    var box = $('grafico'), tot = scheda ? scheda.rosa.length : 0;
    var svolti = scheda ? scheda.giorni.filter(function (g) { return g.t === '1' && g.d <= oggi; }) : [];
    $('titolo').textContent = 'Presenti a ogni allenamento';
    $('apriGiornata').hidden = !svolti.length;
    if (!svolti.length) {
      $('riepilogo').hidden = true;
      box.innerHTML = '<div class="vuoto" style="flex:1;padding:40px 0;text-align:center"><strong>' + (scheda ? 'Ancora nessun allenamento segnato' : errore ? esc(errore) : 'Carico la stagione') + '</strong></div>';
      return;
    }
    if (!svolti.some(function (g) { return g.d === barraSel; })) barraSel = svolti[svolti.length - 1].d;
    var firma = oggi + tot + svolti.map(function (g) { return g.d + g.s; }).join();
    if (box.dataset.f !== firma || !box.querySelector('.scorri')) {
      box.dataset.f = firma;
      var vecchio = box.querySelector('.scorri'), x = vecchio ? vecchio.scrollLeft : null, fuoco = box.contains(document.activeElement);
      var passo = tot <= 10 ? 2 : tot <= 25 ? 5 : 10, max = Math.ceil(Math.max(tot, 1) / passo) * passo, asse = '', righe = '', mese = '';
      for (var k = 0; k <= max; k += passo) {
        asse += '<span style="bottom:' + k / max * 100 + '%">' + k + '</span>';
        righe += '<i class="riga" style="top:' + (220 - k / max * 220) + 'px"></i>';
      }
      box.innerHTML = '<div class="asse" aria-hidden="true">' + asse + '</div><div class="scorri" tabindex="-1"><div class="barre" role="group" aria-label="Presenti per allenamento: usa le frecce per spostarti">' + righe + svolti.map(function (g) {
        var p = L.parti(g.d), c = L.conta(g.s, tot), h = c.p / max * 220, primo = p.mese !== mese, stacco = primo && mese;
        mese = p.mese;
        return '<button data-d="' + g.d + '"' + (stacco ? ' class="nuovoMese"' : '') + '><span class="voce">' + L.dataLunga(g.d) + ': ' + c.p + ' ' + plur(c.p, 'presente', 'presenti') + ' su ' + tot + '</span><span class="vis" aria-hidden="true">' +
          '<span class="area"><i style="height:' + h + 'px"></i></span><span class="val" style="top:' + (220 - h - 25) + 'px">' + c.p + '</span><span class="et">' + p.giorno.slice(0, 3) + '<b>' + p.n + '</b></span>' +
          (primo ? '<span class="mese">' + L.maiusc(p.mese) + '</span>' : '') + '</span></button>';
      }).join('') + '</div></div>';
      var sc = box.querySelector('.scorri');
      sc.scrollLeft = x === null ? sc.scrollWidth : x;
      segnaScelto(box, barraSel);
      if (fuoco) box.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
    }
    segnaScelto(box, barraSel);
    var g = giornoDi(barraSel), c = L.conta(g.s, tot);
    riepilogo({ titolo: L.dataLunga(g.d), n: c.p, testo: testoPresenti(c.p, tot), dl: conteggi(c), classi: g.s.split('').map(function (x) { return 's' + x; }) });
  }
  function scegliBarra(iso) {
    barraSel = iso; grafico();
    var sc = $('grafico').querySelector('.scorri'), b = sc.querySelector('[aria-pressed="true"]');
    if (b.offsetLeft < sc.scrollLeft || b.offsetLeft + b.offsetWidth > sc.scrollLeft + sc.clientWidth) centra(sc);
  }

  /* ---- classifica ---- */
  function classifica() {
    $('titolo').textContent = 'Classifica';
    if (!scheda) { $('riepilogo').hidden = true; $('rango').innerHTML = '<li class="vuoto"><strong>' + (errore ? esc(errore) : 'Carico la stagione') + '</strong></li>'; return; }
    var st = L.ultimeSettimane(scheda, oggi), righe = L.classifica(scheda, st), n = st.svolti.length;
    var ok = righe.filter(function (r) { return r.perc !== null && !L.sotto(r.perc); }).length;
    riepilogo({ n: ok, testo: plur(ok, 'atleta', 'atleti') + ' su ' + righe.length + '<br>al 70% o più', piede: 'Ultime 6 settimane, dal ' + L.dataBreve(st.dal) + ' al ' + L.dataBreve(st.al) + ': ' + n + ' ' + plur(n, 'allenamento', 'allenamenti'),
      classi: righe.map(function (r) { return r.perc === null ? 's0' : L.sotto(r.perc) ? 'sotto' : 'sopra'; }) });
    var visti = righe.map(function (r, i) { r.pos = i + 1; return r; }).filter(function (r) { return filtro === 'tutti' || (r.perc !== null && L.sotto(r.perc) === (filtro === 'sotto')); });
    var h = visti.map(function (r) {
      var x = L.dividiNome(r.nome), k = L.sotto(r.perc) ? ' sotto' : '';
      return '<li><button data-n="' + esc(r.nome) + '"><span class="pos">' + r.pos + '</span><span class="nm"><strong>' + esc(x.cognome) + '</strong><small>' + esc(x.nome) + (x.sigla ? ', ' + esc(x.sigla) : '') + '</small><small>' +
        r.pres + ' pres, ' + r.ass + ' ass, ' + r.mal + ' mal' + (r.vuoti ? ', ' + r.vuoti + ' non ' + plur(r.vuoti, 'segnato', 'segnati') : '') + '</small><span class="pista' + k + '"><i style="width:' + (r.perc || 0) + '%"></i></span></span>' + perc(r.perc) + '</button></li>';
    }).join('') || '<li class="vuoto"><strong>Nessuno</strong><span>Nessun atleta in questo gruppo.</span></li>';
    if ($('rango').dataset.h !== h) { $('rango').innerHTML = h; $('rango').dataset.h = h; }
  }
  function perc(p) { return '<span class="perc' + (L.sotto(p) ? ' sotto' : '') + '">' + (p === null ? 'n.d.' : p + '<small>%</small>') + '</span>'; }

  /* ---- scheda dell'atleta ---- */
  function schedaAtleta(nome) {
    var i = scheda ? scheda.rosa.indexOf(nome) : -1, d = $('atleta');
    if (i < 0) { if (d.open) d.close(); return; }
    atletaAperto = nome;
    var n = L.dividiNome(nome), st = L.ultimeSettimane(scheda, oggi), r = st.righe[i];
    var tutta = L.statistiche(scheda, '0000-00-00', oggi), segnati = r.pres + r.ass + r.mal, y = d.scrollTop, nt = tutta.svolti.length;
    var h = '<header><h2 id="atletaNome">' + esc(n.cognome) + '<small>' + esc(n.nome) + (n.sigla ? ', ' + esc(n.sigla) : '') + '</small></h2><button class="chiudi" aria-label="Chiudi">' + ICO['2'] + '</button></header>' +
      '<div class="grande">' + perc(r.perc) + '<span>ultime 6 settimane<br>' + segnati + ' ' + plur(segnati, 'allenamento segnato', 'allenamenti segnati') + '</span></div>' +
      '<div class="pista' + (L.sotto(r.perc) ? ' sotto' : '') + '"><i style="width:' + (r.perc || 0) + '%"></i></div><dl class="quattro">' +
      [[r.pres, 'presenze', 'var(--presente)'], [r.ass, 'assenze', 'var(--assente)'], [r.mal, 'malattia', 'var(--malato)'], [r.vuoti, 'non segnati', 'var(--testo)']].map(function (x) {
        return '<div style="--c:' + x[2] + '"><dt>' + x[1] + '</dt><dd>' + x[0] + '</dd></div>'; }).join('') + '</dl>' +
      '<h3>Allenamenti dal ' + L.dataBreve(st.dal) + ' al ' + L.dataBreve(st.al) + '</h3><ul class="sedute">' + st.svolti.map(function (g) {
        var c = g.s.charAt(i), p = L.parti(g.d);
        return '<li class="s' + c + '"><i role="img" aria-label="' + PAROLE[c] + '">' + (ICO[c] || '') + '</i>' + p.giorno.slice(0, 3) + ' ' + p.n + '</li>';
      }).join('') + '</ul><p class="stagione"><span>Da inizio stagione, ' + nt + ' ' + plur(nt, 'allenamento', 'allenamenti') + '</span><b>' + (tutta.righe[i].perc === null ? 'n.d.' : tutta.righe[i].perc + '%') + '</b></p>';
    if (d.open && d.dataset.h === h) return;
    d.innerHTML = h; d.dataset.h = h;
    if (!d.open) { d.showModal(); d.scrollTop = 0; } else { d.scrollTop = y; d.querySelector('.chiudi').focus({ preventScroll: true }); }
  }
  $('atleta').addEventListener('click', function (e) { if (e.target === this || e.target.closest('.chiudi')) this.close(); });
  $('atleta').addEventListener('close', function () { atletaAperto = null; });

  /* ---- messaggi, con Annulla quando serve ---- */
  var tMsg, disfa = null, scade = 0;
  function messaggio(t, annulla) {
    disfa = annulla || null;
    $('messaggioTesto').textContent = t; $('annulla').hidden = !annulla;
    $('messaggio').classList.add('su');
    scade = annulla ? 10000 : 3500;
    clearTimeout(tMsg); tMsg = setTimeout(zitto, scade);
  }
  function zitto() { clearTimeout(tMsg); $('messaggio').classList.remove('su'); disfa = null; }
  $('annulla').onclick = function () { var f = disfa; zitto(); if (f) { f(); messaggio('Annullato'); } };
  ['pointerenter', 'focusin'].forEach(function (e) { $('messaggio').addEventListener(e, function () { clearTimeout(tMsg); }); });
  ['pointerleave', 'focusout'].forEach(function (e) { $('messaggio').addEventListener(e, function () { clearTimeout(tMsg); tMsg = setTimeout(zitto, 4000); }); });

  /* ================= comandi ================= */
  $('lista').addEventListener('click', function (e) {
    var b = e.target.closest('.segni button'), li = e.target.closest('li[data-i]');
    if (e.target.closest('[data-riprova]')) { errore = ''; ridisegna(); leggi(); }
    else if (b) segna(+li.dataset.i, b.dataset.v);
    else if (e.target.closest('.chi')) schedaAtleta(scheda.rosa[+li.dataset.i]);
  });
  $('tutti').onclick = function () {
    var g = giornoDi(giornoSel), cambi = {}, n = 0;
    scheda.rosa.forEach(function (nome, i) { if (g.s.charAt(i) === '0') { cambi[nome] = '1'; n++; } });
    if (!n) return messaggio('Sono già tutti segnati');
    conAnnulla(n + ' ' + plur(n, 'segnato presente', 'segnati presenti'), cambi, '1');
  };
  $('azzera').onclick = function () {
    var g = giornoDi(giornoSel), cambi = {};
    if (!/[123]/.test(g.s) && g.t === '0') return messaggio('La giornata è già vuota');
    if (giornoSel === oggi) { scartata = L.chiave(scheda.nome, oggi); memoria.scrivi('scartata', scartata); }
    scheda.rosa.forEach(function (n) { cambi[n] = '0'; });
    conAnnulla('Giornata azzerata', cambi, '0');
  };
  $('nota').addEventListener('input', function () { modifica({ n: this.value }); });
  $('nota').addEventListener('blur', function () { setTimeout(ridisegna); });
  $('giorni').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) vaiGiorno(b.dataset.d); });
  frecce($('giorni'), function (d) { vaiGiorno(d, true); });
  $('data').addEventListener('change', function () { vaiGiorno(this.value); });
  $('data').addEventListener('click', function () { try { this.showPicker(); } catch (e) {} });
  $('tornaOggi').onclick = function () { vaiGiorno(oggi); $('titolo').focus({ preventScroll: true }); };
  $('categorie').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b || b.dataset.n === nomeScheda) return;
    $('nota').blur(); zitto();
    nomeScheda = b.dataset.n; memoria.scrivi('scheda', nomeScheda); barraSel = null;
    ridisegna();
  });
  document.querySelector('.schede').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) vai(b.dataset.vai); });
  function vai(v) {
    if (v === vistaCorrente) { window.scrollTo(0, 0); return; }
    vistaCorrente = v; zitto();
    document.querySelectorAll('.schede button').forEach(function (b) { if (b.dataset.vai === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    ['appello', 'grafico', 'classifica'].forEach(function (x) { $('v-' + x).hidden = x !== v; });
    var a = v === 'appello';
    $('giorni').hidden = $('calendario').hidden = !a;
    $('tornaOggi').hidden = $('azioni').hidden = $('proposta').hidden = true;
    $('apriGiornata').hidden = true;
    document.body.classList.remove('conProposta');
    $('mini').textContent = '';
    $('corpo').dataset.v = v;
    // l'ordine nella pagina segue quello che si vede, anche per chi usa la tastiera
    if (v === 'grafico') { $('corpo').appendChild($('lato')); $('grafico').innerHTML = ''; } else $('corpo').insertBefore($('lato'), $('contenuto'));
    if (a) $('giorni').dataset.sel = '';
    ridisegna();
    window.scrollTo(0, 0);
  }
  $('grafico').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) scegliBarra(b.dataset.d); });
  frecce($('grafico'), scegliBarra);
  $('apriGiornata').onclick = function () { giornoSel = barraSel; vai('appello'); $('titolo').focus({ preventScroll: true }); };
  $('filtri').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    filtro = b.dataset.f;
    this.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
    classifica();
  });
  $('rango').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) schedaAtleta(b.dataset.n); });
  $('stato').onclick = function () { ritardo = 0; if (Object.keys(coda).length) invia(); else leggi(true); };

  /* scorrendo, la barra in alto tiene il conto sotto gli occhi */
  if ('IntersectionObserver' in window) new IntersectionObserver(function (v) {
    $('barra').classList.toggle('stretta', !v[0].isIntersecting && vistaCorrente === 'appello' && !!$('mini').textContent);
  }, { rootMargin: '-60px 0px 0px 0px' }).observe($('riepilogo'));

  /* ================= accesso (solo se nello script c'è una parola d'ordine) ================= */
  function fuori(motivo) {
    parola = ''; memoria.scrivi('parola', ''); chiuso = true;
    clearTimeout(tGiro); clearTimeout(tInvio);
    if ($('atleta').open) $('atleta').close();
    $('app').hidden = true; $('accesso').hidden = false;
    $('erroreAccesso').textContent = motivo || '';
    $('parola').value = ''; $('parola').focus();
  }
  $('accesso').addEventListener('submit', function (e) {
    e.preventDefault();
    var b = $('entra');
    if (b.disabled) return;
    parola = $('parola').value.trim();
    b.disabled = true; b.textContent = 'Controllo'; $('erroreAccesso').textContent = '';
    chiama({ azione: 'leggi' }).then(function (r) {
      memoria.scrivi('parola', parola);
      dati = { v: r.v, schede: r.schede }; memoria.scrivi('dati', dati);
      ultimoOk = new Date(); errore = ''; chiuso = false;
      $('accesso').hidden = true; $('app').hidden = false;
      ridisegna(); invia(); programma(OGNI);
    }).catch(function (x) {
      parola = '';
      $('erroreAccesso').textContent = x.messaggio + (x.codice === 'rete' ? '. Riprova tra poco.' : '');
      $('parola').select();
    }).finally(function () { b.disabled = false; b.textContent = 'Entra'; });
  });

  document.addEventListener('visibilitychange', risveglio);
  window.addEventListener('online', risveglio);
  window.addEventListener('offline', stato);
  window.addEventListener('pageshow', function (e) { if (e.persisted) risveglio(); });
  window.addEventListener('storage', function (e) { if (e.key === 'vivicat.coda') { coda = memoria.leggi('coda') || {}; ridisegna(); } });
  window.addEventListener('beforeunload', function (e) { if (Object.keys(coda).length && !salvaCoda()) { e.preventDefault(); e.returnValue = ''; } });

  if (bozza && bozza.d !== oggi) { bozza = null; salvaBozza(); }
  ridisegna();
  invia();
  programma(0);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
})();
