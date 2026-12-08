import test from 'node:test';
import assert from 'node:assert/strict';
import { ajustarProgramacao, diasSemProgramacao, duracaoProgramada, trechosNoDia } from '../services/programacao-diaria.ts';
import { monthMarks, temProgramacaoNoMes } from '../services/agenda-month.ts';

const padrao = { inicio: '19:00', termino: '20:00', termina_no_dia_seguinte: false };

test('ampliar e reduzir em virada de ano preserva somente as alterações ainda no intervalo', () => {
  const alterado = { ...padrao, data: '2026-12-31', inicio: '17:00' };
  const ampliado = ajustarProgramacao('2026-12-31', '2027-01-02', [alterado], padrao);
  assert.deepEqual(ampliado, [alterado, { ...padrao, data: '2027-01-01' }, { ...padrao, data: '2027-01-02' }]);
  assert.deepEqual(ajustarProgramacao('2026-12-31', '2027-01-01', ampliado, padrao), ampliado.slice(0, 2));
});

test('dias excluídos permanecem fora da edição e das marcações da Agenda', () => {
  const dias = [{ ...padrao, data: '2026-12-10' }, { ...padrao, data: '2026-12-12' }];
  const ausentes = diasSemProgramacao('2026-12-10', '2026-12-12', dias);
  assert.deepEqual(ajustarProgramacao('2026-12-10', '2026-12-13', dias, padrao, ausentes), [
    ...dias, { ...padrao, data: '2026-12-13' },
  ]);
  const { marked, connected } = monthMarks(2026, 11, [{ programacao: dias }]);
  assert.deepEqual(marked.slice(10, 13), [true, false, true]);
  assert.equal(connected[12], false);
  assert.equal(temProgramacaoNoMes({ programacao: dias }, 2027, 0), false);
});

test('a virada da meia-noite ocupa só o trecho em cada data e preserva a ocorrência daquele dia', () => {
  const programacao = [
    { data: '2026-12-31', inicio: '23:30', termino: '00:50', termina_no_dia_seguinte: true },
    { ...padrao, data: '2027-01-01' },
  ];
  assert.equal(duracaoProgramada(programacao[0]), 80);
  assert.deepEqual(trechosNoDia(programacao, '2026-12-31'), [{ dataOrigem: '2026-12-31', horario: '23:30', duracao: 30 }]);
  assert.deepEqual(trechosNoDia(programacao, '2027-01-01'), [
    { dataOrigem: '2026-12-31', horario: '00:00', duracao: 50 },
    { dataOrigem: '2027-01-01', horario: '19:00', duracao: 60 },
  ]);
});
