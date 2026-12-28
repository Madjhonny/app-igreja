const { test } = require('node:test');
const assert = require('node:assert/strict');
const { eventNotifications } = require('../services/event-notifications');
const { createPushNotifications } = require('../services/push-notifications');
const base = { titulo: 'Conferência de Carnaval', data_inicio: '2027-02-06', data_fim: '2027-02-06',
  horario: '19:00:00', duracao_minutos: 60, congregacao_id: 2, legenda: 'texto privado do push' };
const edit = changes => eventNotifications({ tipo: 'editado', before: base, after: { ...base, ...changes } });
test('criação e cancelamento incluem título, data e início', () => {
  const [created] = eventNotifications({ tipo: 'criado', after: base });
  assert.deepEqual(created, { ids: [2], title: 'Novo evento', body: 'Conferência de Carnaval: 06/02/2027, início às 19:00, término às 20:00.' });
  const [cancelled] = eventNotifications({ tipo: 'excluido', before: base });
  assert.equal(cancelled.title, 'Evento cancelado');
  assert.match(cancelled.body, /06\/02\/2027.*19:00.*cancelado/);
});
test('edição informa data, início e término anteriores e novos', () => {
  const [m] = edit({ data_inicio: '2027-02-07', data_fim: '2027-02-08', horario: '20:00' });
  assert.match(m.body, /Data: 06\/02\/2027 → 07\/02\/2027 a 08\/02\/2027/);
  assert.match(m.body, /Início: 19:00 → 20:00/);
  assert.match(m.body, /Término: 20:00 → 21:00/);
});
test('mudança de duração e término no dia seguinte', () => {
  assert.match(edit({ duracao_minutos: 360 })[0].body, /Término: 20:00 → 01:00 \(dia seguinte\)/);
});
test('título e descrição, sem conteúdo da descrição', () => {
  const [m] = edit({ titulo: 'Novo nome', legenda: 'outro texto' });
  assert.match(m.body, /Título: Conferência de Carnaval → Novo nome/);
  assert.match(m.body, /Descrição atualizada/);
  assert.doesNotMatch(m.body, /texto privado|outro texto/);
});
test('proteção administrativa ou edição sem diferença não avisa', () => {
  assert.deepEqual(edit({ protegido_master: true, horario: '19:00', congregacao_id: '2' }), []);
});
test('transferência avisa a congregação de origem e a de destino', () => {
  const messages = edit({ congregacao_id: 3, horario: '20:00' });
  assert.deepEqual(messages.map(m => m.ids), [[2], [3]]);
  assert.match(messages[0].body, /saiu desta agenda/);
  assert.match(messages[1].body, /20:00/);
});
test('programação de vários dias: horário específico, inclusão e remoção', () => {
  const day = (data, inicio, termino) => ({ data, inicio, termino });
  const before = { ...base, data_fim: '2027-02-09', programacao: [day('2027-02-06','19:00','20:00'), day('2027-02-07','18:00','19:00')] };
  const after = { ...before, programacao: [day('2027-02-06','20:00','21:00'), day('2027-02-08','17:00','18:00')] };
  const [m] = eventNotifications({ tipo: 'editado', before, after });
  assert.match(m.body, /06\/02\/2027: início 19:00 → 20:00, término 20:00 → 21:00/);
  assert.match(m.body, /07\/02\/2027: retirado/);
  assert.match(m.body, /08\/02\/2027: incluído 17:00–18:00/);
});
test('publicação em lote agrupa por congregação e limita tamanho', () => {
  const messages = eventNotifications({ tipo: 'publicados', eventos: [...Array.from({ length: 30 }, () => base), { ...base, congregacao_id: 3 }] });
  assert.equal(messages.length, 2);
  assert.equal(messages[0].title, 'Novos eventos');
  assert.match(messages[0].body, /30 eventos publicados/);
  assert.ok(Array.from(messages[0].body).length <= 450);
  assert.equal(messages[1].title, 'Novo evento');
});
test('fila registra o conteúdo e o escopo de cada alteração', async () => {
  const calls = [];
  const service = createPushNotifications({ pool: {}, accessToken: 'test' });
  await service.enqueueEvent({ query: async (...args) => calls.push(args) }, { tipo: 'editado', before: base, after: { ...base, horario: '20:00' } });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1].slice(0, 2), [[2], 'Evento atualizado']);
  assert.match(calls[0][1][2], /19:00 → 20:00/);
});
