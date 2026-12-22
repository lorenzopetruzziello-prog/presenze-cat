/* Un foglio Google in miniatura con nomi inventati, per far girare il vero Codice.gs fuori da Google. */
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');
function lettera(c) { let s = ''; while (c > 0) { const r = (c - 1) % 26; s = String.fromCharCode(65 + r) + s; c = (c - 1 - r) / 26; } return s; }
function daA1(a) { const m = /^([A-Z]+)(\d+)$/.exec(a); let c = 0; for (const x of m[1]) c = c * 26 + x.charCodeAt(0) - 64; return [+m[2], c]; }
class Scheda {
  constructor(nome, celle) { this.nome = nome; this.c = celle; this.scritture = []; }
  getName() { return this.nome; } getMaxColumns() { return 40; } getLastRow() { return this.c.length; }
  metti(r, c, v) { this.c[r - 1][c - 1] = typeof v === 'string' ? v.replace(/^'/, '') : v; this.scritture.push(lettera(c) + r + '=' + v); }
  getRange(r, c, nr = 1, nc = 1) {
    const s = this, get = () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const v = (s.c[r - 1 + i] || [])[c - 1 + j]; return v == null ? '' : v; }));
    return { getValues: get, getDisplayValues: () => get().map(x => x.map(String)), getDisplayValue: () => String(get()[0][0]), getA1Notation: () => lettera(c) + r, setValue: v => s.metti(r, c, v) };
  }
  getRangeList(l) { return { setValue: v => l.forEach(a => { const [r, c] = daA1(a); this.metti(r, c, v); }) }; }
}
const NOMI = ['ALBERTI Chiara (RAG2)', 'BRUNI Marco (JUN1)', 'COSTA Elisa (RAG2)', '', 'DE SANTIS Paolo (ASS)', 'ESPOSITO Giulia (JUN2)', 'FERRI Luca (ASS)', 'GALLI Sofia (JUN2)', '', 'LOMBARDI Andrea (RAG1)', 'MARINI Anna (RAG2)', "D'ANGELO Nicolò (JUN2)", 'MORETTI Alessandro Leonardo (RAG3)', 'NERI Beatrice (ASS)', 'ORLANDO Pietro (JUN1)', 'PELLEGRINI Viola (RAG1)', 'RICCI Tommaso (ASS)', 'RICCI Camilla (RAG3)', 'SALA Emma (JUN1)', 'TESTA Davide (RAG2)', 'VILLA Irene (ASS)', 'VITALE Matteo (RAG3)', 'ZANETTI Francesco (ASS)', 'ZORZI Marta (JUN2)', 'ZUCCHI Ivan (ASS)'];
function creaScheda(nome, oggi, nomi = NOMI) {
  const testa = ['Sett.', 'Data', 'Giorno', 'Allenamento', ...nomi]; while (testa.length < 39) testa.push(''); testa.push('Note');
  const righe = [testa], T = ['', 'PRESENTE', 'ASSENTE', 'MALATTIA']; let seme = 7; const caso = () => (seme = seme * 16807 % 2147483647) / 2147483647;
  for (let d = new Date(Date.UTC(2026, 8, 14, 12)); d <= new Date(Date.UTC(2027, 7, 15, 12)); d = new Date(+d + 864e5)) {
    const r = Array(40).fill(''); r[1] = d; const iso = d.toISOString().slice(0, 10);
    if (iso < oggi && d.getUTCDay()) { r[3] = T[1]; nomi.forEach((n, i) => { if (n) { const x = caso(); r[4 + i] = i === 24 ? (x < .1 ? T[2] : '') : T[x < .95 - (i % 7) * .07 ? 1 : x < .96 ? 2 : 3]; } }); }
    righe.push(r);
  }
  righe.push(Array(40).fill(''), ['', 'PRESENZE', '', '', 12]);
  return new Scheda(nome, righe);
}
function crea(oggi, extra = []) {
  const schede = [creaScheda('CAT', oggi), ...extra, new Scheda('APPUNTI', [['x']])], prop = { FOGLIO: 'finto', PAROLA: 'parola-di-prova' };
  const ss = { getSheets: () => schede, getSheetByName: n => schede.find(s => s.nome === n) || null, getSpreadsheetTimeZone: () => 'Europe/Rome' };
  const ctx = vm.createContext({ Date, JSON,
    SpreadsheetApp: { openById: () => ss, flush() {} }, LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => prop[k] || null }) },
    Utilities: { sleep() {}, formatDate: d => d.toISOString().slice(0, 10), DigestAlgorithm: {}, Charset: {}, computeDigest: (_, t) => crypto.createHash('md5').update(t).digest(), base64Encode: b => b.toString('base64') },
    ContentService: { MimeType: {}, createTextOutput: t => ({ setMimeType: () => t }) } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Codice.gs'), 'utf8'), ctx);
  return { schede, prop, creaScheda, posta: o => ctx.doPost({ postData: { contents: typeof o === 'string' ? o : JSON.stringify(o) } }) };
}
module.exports = { crea, creaScheda };
