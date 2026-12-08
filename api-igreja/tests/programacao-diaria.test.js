const assert = require('node:assert/strict');
const test = require('node:test');
const { validarProgramacao, limitesDaProgramacao, sobreposicoes } = require('../services/programacao-diaria');

const dia = (data, inicio, termino, termina_no_dia_seguinte = false) =>
  ({ data, inicio, termino, termina_no_dia_seguinte });

test('edição preserva lacunas e a programação noturna mantém seu término no dia seguinte', () => {
  const restante = [dia('2026-12-31', '23:00', '01:00', true)];
  const limites = limitesDaProgramacao(restante);
  assert.deepEqual(limites, { inicio: '2026-12-31', fim: '2027-01-01', horario: '23:00', duracao: 120 });
  assert.throws(() => validarProgramacao(limites.inicio, limites.fim, restante), RangeError);
  assert.deepEqual(validarProgramacao(limites.inicio, limites.fim, restante, { permitirLacunas: true }), restante);
});

test('valida e ordena horários independentes na virada do ano', () => {
  const primeiro = dia('2026-12-31', '19:00', '22:00');
  const segundo = dia('2027-01-01', '09:00', '12:00');
  assert.deepEqual(validarProgramacao(primeiro.data, segundo.data, [segundo, primeiro]), [primeiro, segundo]);
});

test('rejeita data impossível, cobertura incompleta, repetição e intervalo invertido', () => {
  const primeiro = dia('2026-12-31', '19:00', '22:00');
  assert.throws(() => validarProgramacao('2026-02-30', primeiro.data, []), RangeError);
  assert.throws(() => validarProgramacao(primeiro.data, '2027-01-01', [primeiro]), RangeError);
  assert.throws(() => validarProgramacao(primeiro.data, '2027-01-01', [primeiro, primeiro]), RangeError);
  assert.throws(() => validarProgramacao('2027-01-01', primeiro.data, []), RangeError);
});

test('valida horários e exige indicação explícita para cruzar a meia-noite', () => {
  const primeiro = dia('2026-12-31', '23:00', '01:00', true);
  const segundo = dia('2027-01-01', '09:00', '12:00');
  assert.deepEqual(validarProgramacao(primeiro.data, segundo.data, [primeiro, segundo]), [primeiro, segundo]);
  assert.throws(() => validarProgramacao(primeiro.data, primeiro.data, [primeiro]), RangeError);
  assert.throws(() => validarProgramacao(primeiro.data, segundo.data, [{ ...primeiro, termina_no_dia_seguinte: false }, segundo]), RangeError);
  assert.throws(() => validarProgramacao(segundo.data, segundo.data, [{ ...segundo, termino: segundo.inicio }]), RangeError);
  assert.throws(() => validarProgramacao(segundo.data, segundo.data, [{ ...segundo, inicio: '25:00' }]), RangeError);
});

test('compara só os horários ocupados e preserva a compatibilidade com eventos legados', () => {
  const evento = { programacao: [
    dia('2026-12-11', '19:00', '22:00'),
    dia('2026-12-12', '18:00', '21:00'),
    dia('2026-12-13', '09:00', '12:00'),
  ] };
  const legado = { data_inicio: '2026-12-12', data_fim: '2026-12-12', duracao_minutos: 180 };
  assert.deepEqual(sobreposicoes(evento, { ...legado, horario: '10:00' }), []);
  assert.deepEqual(sobreposicoes(evento, { ...legado, horario: '21:00' }), []);
  assert.deepEqual(sobreposicoes(evento, { ...legado, horario: '19:00' }).map(p => p.duracao_minutos), [120]);
});

test('detecta conflito após meia-noite e em mais de um dia', () => {
  const evento = { programacao: [
    dia('2026-12-31', '23:00', '01:00', true),
    dia('2027-01-01', '09:00', '12:00'),
  ] };
  const outro = { programacao: [
    dia('2026-12-31', '23:30', '00:30', true),
    dia('2027-01-01', '09:00', '10:00'),
  ] };
  assert.deepEqual(sobreposicoes(evento, outro).map(p => p.duracao_minutos), [60, 60]);
  assert.deepEqual(sobreposicoes(evento, { programacao: [
    dia('2027-01-01', '00:30', '01:30'),
  ] }).map(p => p.duracao_minutos), [30]);
});
