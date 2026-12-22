/**
 * Presenze CAT: collegamento tra il sito su GitHub e il foglio PRESENZE 26_27.
 *
 * È un progetto Apps Script separato: la web app già collegata al foglio
 * resta com'è e continua a funzionare. Le due app si parlano attraverso il foglio.
 *
 * Proprietà dello script (Impostazioni progetto > Proprietà script):
 *   FOGLIO   id del foglio Google
 *   PAROLA   facoltativa. Se manca il sito è ad accesso libero; se un giorno la si aggiunge,
 *            il sito la chiede da subito a tutti, senza toccare il codice.
 *
 * Struttura di ogni scheda il cui nome comincia con CAT:
 *   A Sett. | B Data | C Giorno | D Allenamento | E... atleti | colonna Note
 * Codici: 0 = vuoto, 1 = PRESENTE, 2 = ASSENTE, 3 = MALATTIA
 *
 * Si scrivono solo le caselle toccate, cercate per nome dell'atleta:
 * due telefoni che segnano atleti diversi non si cancellano a vicenda.
 */
var PRIMA_RIGA = 2;
var COL_DATA = 2;
var COL_ALLEN = 4;
var COL_PRIMO = 5;
var COL_MAX = 60;
var TESTI = { '0': '', '1': 'PRESENTE', '2': 'ASSENTE', '3': 'MALATTIA' };

function doGet() {
  return json_({ ok: true, messaggio: 'Presenze CAT: collegamento attivo' });
}

function doPost(e) {
  var req, testo = (e && e.postData && e.postData.contents) || '';
  if (testo.length > 20000) return errore_('dati', 'Richiesta troppo lunga');
  try { req = JSON.parse(testo); } catch (err) { req = null; }
  if (!req || typeof req !== 'object') return errore_('dati', 'Richiesta non leggibile');

  var prop = PropertiesService.getScriptProperties();
  var parola = prop.getProperty('PAROLA') || '';
  if (parola && String(req.parola || '') !== parola) {
    Utilities.sleep(1000);
    return errore_('parola', 'Parola d\'ordine sbagliata');
  }

  try {
    var ss = SpreadsheetApp.openById(prop.getProperty('FOGLIO'));
    if (req.azione === 'leggi') return json_(leggi_(ss, req));
    if (req.azione === 'salva') return json_(salva_(ss, req));
    return errore_('dati', 'Azione sconosciuta');
  } catch (err) {
    var msg = String((err && err.message) || err);
    // gli errori sui dati non si risolvono riprovando, gli altri (blocco occupato, servizio lento) sì
    return errore_(err && err.dati ? 'dati' : 'riprova', msg);
  }
}

// ---------- lettura ----------

function leggi_(ss, req) {
  var tz = ss.getSpreadsheetTimeZone();
  var schede = ss.getSheets().filter(valida_).map(function (sh) {
    var lay = disposizione_(sh);
    return {
      nome: sh.getName(),
      rosa: lay.atleti.map(function (a) { return a.nome; }),
      giorni: righe_(sh, lay.note || lay.ultima, tz).map(function (r) { return giorno_(r.d, r.v, lay); })
    };
  });
  var v = impronta_(JSON.stringify(schede));
  // se nulla è cambiato si risponde con due parole: i controlli periodici restano leggeri
  if (req.v && req.v === v) return { ok: true, v: v, uguale: true };
  return { ok: true, v: v, schede: schede };
}

function giorno_(d, riga, lay) {
  return {
    d: d,
    t: codice_(riga[COL_ALLEN - 1]) === '1' ? '1' : '0',
    s: lay.atleti.map(function (a) { return codice_(riga[a.col - 1]); }).join(''),
    n: lay.note ? String(riga[lay.note - 1] == null ? '' : riga[lay.note - 1]) : ''
  };
}

// ---------- scrittura ----------

/** req = { scheda, d, t?: '0'|'1', cambi?: { nome: codice }, n?: testo } */
function salva_(ss, req) {
  if (!req.scheda || !/^\d{4}-\d{2}-\d{2}$/.test(String(req.d || ''))) throw dati_('Dati mancanti');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = ss.getSheetByName(String(req.scheda));
    if (!sh || !valida_(sh)) throw dati_('Scheda "' + req.scheda + '" non trovata nel foglio');
    var lay = disposizione_(sh);
    var tz = ss.getSpreadsheetTimeZone();
    var trovate = righe_(sh, lay.note || lay.ultima, tz).filter(function (r) { return r.d === req.d; });
    if (!trovate.length) throw dati_('Data non presente nel foglio: ' + req.d);
    var riga = trovate[0].riga, val = trovate[0].v;

    var perTesto = {};
    var metti = function (col, codice) {
      if (!Object.prototype.hasOwnProperty.call(TESTI, codice)) throw dati_('Valore non valido: ' + codice);
      if (pulisci_(val[col - 1]).toUpperCase() === TESTI[codice]) return;
      val[col - 1] = TESTI[codice];
      (perTesto[codice] = perTesto[codice] || []).push(sh.getRange(riga, col).getA1Notation());
    };

    var cambi = {}, ignorati = [];
    Object.keys(req.cambi || {}).forEach(function (n) { cambi[pulisci_(n)] = String(req.cambi[n]); });
    if (req.t !== undefined) metti(COL_ALLEN, String(req.t));
    lay.atleti.forEach(function (a) {
      if (Object.prototype.hasOwnProperty.call(cambi, a.nome)) { metti(a.col, cambi[a.nome]); }
    });
    var nomi = lay.atleti.map(function (a) { return a.nome; });
    Object.keys(cambi).forEach(function (n) { if (nomi.indexOf(n) < 0) ignorati.push(n); });

    Object.keys(perTesto).forEach(function (c) { sh.getRangeList(perTesto[c]).setValue(TESTI[c]); });
    if (req.n !== undefined && lay.note) {
      var nota = String(req.n).slice(0, 2000);
      // una nota che comincia con = + - @ diventerebbe una formula: l'apostrofo la tiene testo
      if (String(val[lay.note - 1]) !== nota) sh.getRange(riga, lay.note).setValue(/^[=+\-@]/.test(nota) ? "'" + nota : nota);
      val[lay.note - 1] = nota;
    }
    SpreadsheetApp.flush();
    return { ok: true, scheda: sh.getName(), rosa: nomi, giorno: giorno_(req.d, val, lay), ignorati: ignorati };
  } finally {
    lock.releaseLock();
  }
}

// ---------- struttura del foglio ----------

function valida_(sh) {
  return /^CAT\b/i.test(sh.getName().trim()) &&
    pulisci_(sh.getRange(1, COL_ALLEN).getDisplayValue()).toLowerCase() === 'allenamento';
}

function disposizione_(sh) {
  var ultima = Math.min(COL_MAX, sh.getMaxColumns());
  var testa = sh.getRange(1, 1, 1, ultima).getDisplayValues()[0];
  var atleti = [], note = 0;
  for (var c = COL_PRIMO; c <= ultima; c++) {
    var t = pulisci_(testa[c - 1]);
    if (!t) continue;
    if (t.toUpperCase() === 'NOTE') { note = c; break; }
    if (/[A-Za-zÀ-ÿ]/.test(t)) atleti.push({ col: c, nome: t });
  }
  return { atleti: atleti, note: note, ultima: atleti.length ? atleti[atleti.length - 1].col : COL_ALLEN };
}

/** Solo le righe con una data vera in colonna B: i riepiloghi in fondo restano fuori. */
function righe_(sh, ultimaCol, tz) {
  var n = sh.getLastRow() - PRIMA_RIGA + 1;
  if (n <= 0) return [];
  var out = [];
  sh.getRange(PRIMA_RIGA, 1, n, ultimaCol).getValues().forEach(function (v, i) {
    var x = v[COL_DATA - 1];
    if (Object.prototype.toString.call(x) !== '[object Date]' || isNaN(x.getTime())) return;
    out.push({ riga: PRIMA_RIGA + i, d: Utilities.formatDate(x, tz, 'yyyy-MM-dd'), v: v });
  });
  return out;
}

function codice_(v) {
  var s = pulisci_(v).toUpperCase();
  return s === 'PRESENTE' ? '1' : s === 'ASSENTE' ? '2' : s === 'MALATTIA' ? '3' : '0';
}

function pulisci_(v) {
  return String(v == null ? '' : v).replace(/[\u00a0\u200b-\u200d\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---------- risposte ----------

function impronta_(testo) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, testo, Utilities.Charset.UTF_8));
}
function dati_(msg) { var e = new Error(msg); e.dati = true; return e; }
function errore_(codice, msg) { return json_({ ok: false, codice: codice, errore: msg }); }
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
