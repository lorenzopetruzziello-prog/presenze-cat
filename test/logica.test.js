const test = require('node:test'), assert = require('node:assert/strict');
const L = require('../logica.js'), { crea, creaScheda } = require('./foglio-finto.js');
const P = 'parola-di-prova', OGGI = '2026-12-22';
const chiedi = (f, o) => JSON.parse(f.posta({ parola: P, ...o }));

test('i nomi si dividono in cognome, nome e sigla', () => {
  assert.deepEqual(L.dividiNome('DI BITONTO Enrico (ASS)'), { cognome: 'Di Bitonto', nome: 'Enrico', sigla: 'ASS' });
  assert.deepEqual(L.dividiNome("D'ANGELO Nicolò"), { cognome: "D'Angelo", nome: 'Nicolò', sigla: '' });
  assert.equal(L.dividiNome('rossi mario').cognome, 'Rossi');
});
test('le date non slittano con l\'ora legale e oggi è quello di Roma', () => {
  assert.equal(L.piuGiorni('2027-03-28', 1), '2027-03-29'); assert.equal(L.piuGiorni('2026-10-25', -1), '2026-10-24');
  assert.equal(L.piuGiorni(OGGI, -41), '2026-11-11');
  assert.equal(L.oggiRoma(new Date('2026-12-21T23:30:00Z')), OGGI);
  assert.equal(L.dataLunga(OGGI), 'Martedì 22 dicembre');
});
test('percentuale: malattia un terzo, caselle vuote escluse, solo allenamenti svolti', () => {
  const g = (d, t, s) => ({ d, t, s, n: '' });
  const s = { nome: 'CAT', rosa: ['A', 'B'], giorni: [g('2026-12-01', '1', '10'), g('2026-12-02', '1', '30'), g('2026-12-03', '0', '20'), g('2026-12-04', '1', '20'), g('2026-10-01', '1', '22')] };
  const st = L.ultimeSettimane(s, OGGI);
  assert.equal(st.svolti.length, 3); assert.equal(st.righe[0].perc, 44); assert.equal(st.righe[1].perc, null);
  // stesso caso della vecchia app: 22 presenze, 6 assenze, 7 malattie = 70%
  const u = { rosa: ['A'], giorni: ['1'.repeat(22), '2'.repeat(6), '3'.repeat(7)].join('').split('').map((c, i) => g(L.piuGiorni('2026-11-11', i), '1', c)) };
  assert.equal(L.ultimeSettimane(u, OGGI).righe[0].perc, 70); assert.equal(L.sotto(70), false); assert.equal(L.sotto(69), true);
});
test('la coda tiene ciò che è cambiato mentre partiva l\'invio', () => {
  const c = {}; L.accoda(c, 'CAT', OGGI, { cambi: { A: '1', B: '2' }, t: '1' });
  const inviato = structuredClone(c['CAT|' + OGGI]);
  L.accoda(c, 'CAT', OGGI, { cambi: { B: '3' }, n: 'ciao' });
  L.spedito(c, inviato);
  assert.deepEqual(c['CAT|' + OGGI], { scheda: 'CAT', d: OGGI, cambi: { B: '3' }, n: 'ciao' });
  L.spedito(c, structuredClone(c['CAT|' + OGGI])); assert.deepEqual(c, {});
});

test('script: libero senza parola, chiuso se la si imposta', () => {
  const f = crea(OGGI);
  assert.equal(JSON.parse(f.posta({ azione: 'leggi' })).codice, 'parola'); assert.equal(JSON.parse(f.posta('boh')).codice, 'dati');
  f.prop.PAROLA = ''; assert.equal(JSON.parse(f.posta({ azione: 'leggi' })).ok, true); assert.equal(JSON.parse(f.posta('x'.repeat(20001))).codice, 'dati');
});
test('script: legge solo le schede CAT, salta colonne vuote e riepiloghi', () => {
  const f = crea(OGGI), r = chiedi(f, { azione: 'leggi' });
  assert.deepEqual(r.schede.map(s => s.nome), ['CAT']); assert.equal(r.schede[0].rosa.length, 23);
  assert.equal(r.schede[0].giorni.length, 336); assert.ok(r.schede[0].giorni.every(g => g.s.length === 23));
  assert.deepEqual(chiedi(f, { azione: 'leggi', v: r.v }), { ok: true, v: r.v, uguale: true });
});
test('script: scrive solo le caselle toccate, nella riga e nella colonna giuste', () => {
  const f = crea(OGGI), sh = f.schede[0], prima = JSON.stringify(sh.c);
  const r = chiedi(f, { azione: 'salva', scheda: 'CAT', d: OGGI, t: '1', cambi: { 'DE SANTIS Paolo (ASS)': '3', 'BRUNI Marco (JUN1)': '1' }, n: '=somma' });
  assert.deepEqual(sh.scritture.sort(), ["AN101='=somma", 'D101=PRESENTE', 'F101=PRESENTE', 'I101=MALATTIA']);
  assert.equal(r.giorno.s.slice(0, 5), '01030'); assert.equal(r.giorno.n, '=somma');
  sh.scritture.length = 0;
  chiedi(f, { azione: 'salva', scheda: 'CAT', d: OGGI, t: '1', cambi: { 'BRUNI Marco (JUN1)': '1' } }); assert.equal(sh.scritture.length, 0);
  chiedi(f, { azione: 'salva', scheda: 'CAT', d: OGGI, t: '0', cambi: { 'BRUNI Marco (JUN1)': '0', 'DE SANTIS Paolo (ASS)': '0' }, n: '' });
  assert.equal(JSON.stringify(sh.c), prima);
});
test('script: rifiuta date, schede e valori che non esistono senza scrivere niente', () => {
  const f = crea(OGGI), k = 'ALBERTI Chiara (RAG2)';
  for (const o of [{ scheda: 'CAT', d: '2030-01-01' }, { scheda: 'APPUNTI', d: OGGI }, { scheda: 'CAT', d: OGGI, cambi: { [k]: '9' } }, { scheda: 'CAT', d: OGGI, t: '1', cambi: { [k]: 'constructor' } }])
    assert.equal(chiedi(f, { azione: 'salva', ...o }).codice, 'dati');
  assert.equal(f.schede[0].scritture.length, 0);
  assert.deepEqual(chiedi(f, { azione: 'salva', scheda: 'CAT', d: OGGI, cambi: { 'TIZIO Caio': '1' } }).ignorati, ['TIZIO Caio']);
});
test('una nuova scheda CAT compare da sola', () => {
  const f = crea(OGGI, [creaScheda('CAT PALESTRA', OGGI)]);
  assert.deepEqual(chiedi(f, { azione: 'leggi' }).schede.map(s => s.nome), ['CAT', 'CAT PALESTRA']);
});

test('appello pronto: malati, abitudini, giorni senza allenamento e atleti mai segnati', () => {
  const giorni = []; for (let k = 28; k > 0; k--) { const d = L.piuGiorni(OGGI, -k), g = L.parti(d).giorno; if (g !== 'domenica') giorni.push({ d, t: '1', s: '1' + (k === 1 ? '3' : '1') + (g === 'martedì' ? '2' : '1') + '0' + '2', n: '' }); }
  const s = { nome: 'CAT', rosa: ['A', 'B', 'C', 'D', 'E'], giorni };
  assert.deepEqual(L.proposta(s, OGGI), { A: '1', B: '3', C: '2', D: '0', E: '2' });
  assert.equal(L.proposta(s, '2026-12-27'), null); assert.equal(L.proposta({ ...s, giorni: giorni.slice(0, 3) }, OGGI), null);
  assert.equal(L.conBozza('02000', s.rosa, { A: '1', B: '1' }), '12000');
});
