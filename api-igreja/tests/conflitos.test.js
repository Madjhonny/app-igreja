const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const master = { id: 1, nivel_acesso: 'MASTER', status_conta: 'APROVADO', congregacao_id: null };
const admin = { id: 1, nivel_acesso: 'ADMIN', status_conta: 'APROVADO', congregacao_id: 10 };

const draft = (id, date = '2026-11-15', time = '19:30', marker = 'NORMAL') => ({
  id, titulo: 'Rascunho ' + id, data_inicio: date, data_fim: date,
  horario: time, duracao_minutos: 60, congregacao_id: 10, marcador: marker,
  legenda: null,
});
const published = (id, date = '2026-11-15', time = '19:30') => ({
  id, titulo: 'Publicado ' + id, data_inicio: date, data_fim: date,
  horario: time, duracao_minutos: 60, congregacao_id: 10,
});
const input = {
  titulo: 'Nova programação', data_inicio: '2026-11-15', data_fim: '2026-11-15',
  horario: '19:30', congregacao_id: 10,
};

function setup({ user = master, drafts = [], existing = [], failInsert = false, draftConflicts = [], failDraftUpdate = false, failProgramacao = false } = {}) {
  const routes = new Map();
  const queries = [];
  let committed = false;
  let rolledBack = false;
  let released = 0;
  let insertCount = 0;
  const app = { use() {}, listen() {}, disable() {}, set() {} };
  for (const method of ['get', 'post', 'put', 'delete']) {
    app[method] = (route, ...handlers) => routes.set(method + ' ' + route, handlers);
  }
  const express = Object.assign(() => app, { json: () => () => {} });

  const client = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql === 'BEGIN') return { rows: [], rowCount: 0 };
      if (sql === 'ROLLBACK') { rolledBack = true; return { rows: [], rowCount: 0 }; }
      if (sql === 'COMMIT') { committed = true; return { rows: [], rowCount: 0 }; }
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
      if (sql.includes('FROM gestao_datas_rascunho') && sql.includes('FOR UPDATE')) {
        return { rows: drafts, rowCount: drafts.length };
      }
      if (sql.includes('SELECT id, nome FROM congregacoes')) {
        return { rows: [{ id: 10, nome: 'Matriz' }], rowCount: 1 };
      }
      if (sql.includes('FROM gestao_datas_rascunho') && sql.includes('EXTRACT(EPOCH')) {
        return { rows: draftConflicts, rowCount: draftConflicts.length };
      }
      if (sql.includes('UPDATE gestao_datas_rascunho') && sql.includes('SET titulo')) {
        if (failDraftUpdate) throw Error('Falha simulada');
        const id = sql.includes('id = $10') ? params[9] : params[7];
        return { rows: [{ ...draft(Number(id)), titulo: params[0], horario: params[3], duracao_minutos: params[4], marcador: params[6] }], rowCount: 1 };
      }
      if (sql.includes('FROM eventos') && sql.includes('ANY($1::integer[])')) {
        return { rows: existing, rowCount: existing.length };
      }
      if (sql.includes('UNION ALL')) {
        return { rows: [...draftConflicts, ...existing] };
      }
      if (sql.includes('FROM eventos') && sql.includes('id <> $4')) {
        return { rows: existing, rowCount: existing.length };
      }
      if (sql.includes('FROM eventos WHERE id = $1 FOR UPDATE')) {
        return { rows: [published(Number(params[0]))], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO eventos')) {
        if (sql.includes('INSERT INTO eventos_programacao')) {
          if (failProgramacao) throw Error('Falha ao copiar programação');
          return { rows: [], rowCount: 1 };
        }
        if (failInsert) throw Error('Simulação de erro de banco');
        insertCount++;
        return { rows: [{ id: insertCount, ...input }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO gestao_datas_programacao') || sql.includes('DELETE FROM gestao_datas_programacao')) {
        if (failProgramacao) throw Error('Falha ao salvar programação');
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO gestao_datas_rascunho')) {
        return { rows: [draft(2)], rowCount: 1 };
      }
      if (sql.includes('UPDATE eventos')) {
        return { rows: [{ id: 2, ...input }], rowCount: 1 };
      }
      if (sql.includes('UPDATE gestao_datas_rascunho SET publicado')) {
        return { rows: [], rowCount: drafts.length };
      }
      throw new Error('Consulta inesperada: ' + sql);
    },
    release() { released++; },
  };
  const pool = {
    async connect() { return client; },
    async query(sql) {
      if (sql.includes('SELECT id, nivel_acesso, status_conta')) {
        return { rows: [user], rowCount: 1 };
      }
      throw new Error('Consulta externa inesperada: ' + sql);
    },
  };
  const mocks = {
    './services/programacao-diaria': require('../services/programacao-diaria'),
    './services/monitoring': require('../services/monitoring'),
    express,
    cors: () => () => {},
    pg: { Pool: function () { return pool; } },
    'express-rate-limit': { rateLimit: () => (_req, _res, next) => next() },
    bcryptjs: { compare: async () => true, genSalt: async () => '', hash: async () => '' },
    'node:crypto': crypto, dotenv: { config() {} },
    jsonwebtoken: { verify: () => ({ id: 1 }), sign: () => 'token' },
  };
  const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8')
    .replace(/iniciarServidor\(\);\s*$/, '');
  vm.runInNewContext(source, {
    require: name => {
      if (!(name in mocks)) throw new Error(name);
      return mocks[name];
    },
    process: { env: { JWT_SECRET: 'test-only' } },
    console: { error() {} },
    Buffer,
    RangeError,
  });

  return {
    queries,
    get inserts() { return insertCount; },
    get committed() { return committed; },
    get rolledBack() { return rolledBack; },
    get released() { return released; },
    async call(method, url, body = {}) {
      const req = { headers: { authorization: 'Bearer valid' }, body,
        params: { id: '2' }, query: {} };
      const res = {
        code: 200,
        status(code) { this.code = code; return this; },
        json(data) { this.data = data; return this; },
      };
      const handlers = routes.get(method + ' ' + url);
      assert.ok(handlers, 'Rota não encontrada: ' + method + ' ' + url);
      let index = 0;
      const next = async () => {
        if (index < handlers.length) await handlers[index++](req, res, next);
      };
      await next();
      return res;
    },
  };
}

test('publicação exige autorização do MASTER quando dois rascunhos se sobrepõem', async () => {
  const db = setup({ drafts: [draft(10), draft(11, '2026-11-15', '20:00')] });
  const res = await db.call('post', '/gestao-datas/publicar');
  assert.equal(res.code, 409);
  assert.equal(res.data.codigo, 'CONFIRMACAO_CONFLITOS_NECESSARIA');
  assert.equal(res.data.resumo.eventosEmConflito, 2);
  assert.equal(db.inserts, 0);
  assert.equal(db.committed, false);
  assert.equal(db.rolledBack, true);
  assert.equal(db.released, 1);
});

test('publicação detecta conflitos novos com eventos publicados', async () => {
  const db = setup({ drafts: [draft(10)], existing: [published(100)] });
  const res = await db.call('post', '/gestao-datas/publicar');
  assert.equal(res.code, 409);
  assert.equal(res.data.resumo.sobreposicoesEncontradas, 1);
  assert.equal(res.data.conflitos[0].origem, 'AGENDA PUBLICADA');
  assert.equal(res.data.conflitos[0].data_inicio, '2026-11-15');
  assert.equal(res.data.conflitos[0].horario, '19:30');
  assert.equal(res.data.conflitos[0].evento_conflitante_data_inicio, '2026-11-15');
  assert.equal(res.data.conflitos[0].evento_conflitante_horario, '19:30');
  assert.equal(db.inserts, 0);
});

test('avisos manuais REVISAR e CONFLITO também exigem confirmação', async () => {
  for (const marker of ['REVISAR', 'CONFLITO']) {
    const db = setup({ drafts: [draft(10, '2026-11-15', '19:30', marker)] });
    const res = await db.call('post', '/gestao-datas/publicar');
    assert.equal(res.code, 409);
    assert.equal(res.data.resumo[marker === 'REVISAR' ? 'revisar' : 'marcadosConflito'], 1);
  }
});

test('MASTER pode confirmar excepcionalmente e publicação registra somente IDs bloqueados', async () => {
  const db = setup({ drafts: [draft(10), draft(11, '2026-11-15', '20:00')] });
  const res = await db.call('post', '/gestao-datas/publicar', { confirmar_conflitos: true });
  assert.equal(res.code, 200);
  assert.equal(res.data.quantidadePublicada, 2);
  assert.equal(res.data.confirmacaoExcepcional, true);
  assert.equal(db.inserts, 2);
  assert.equal(db.committed, true);
  assert.equal(db.released, 1);
  const update = db.queries.find(x => x.sql.includes('UPDATE gestao_datas_rascunho SET publicado'));
  assert.ok(update);
  assert.match(update.sql, /id = ANY\(\$2::integer\[\]\)/);
  assert.equal(update.params[1].join(','), '10,11');
});

test('publicação sem conflito não exige confirmação excepcional', async () => {
  const db = setup({ drafts: [draft(10), draft(11, '2026-11-15', '20:30')] });
  const res = await db.call('post', '/gestao-datas/publicar');
  assert.equal(res.code, 200);
  assert.equal(db.inserts, 2);
  assert.equal(db.committed, true);
});

test('publicação nunca copia observações internas dos rascunhos para a agenda', async () => {
  for (const marker of ['NORMAL', 'REVISAR', 'CONFLITO']) {
    const observacao = 'Anotação privada do MASTER';
    const db = setup({ drafts: [{ ...draft(10, '2026-11-15', '19:30', marker), legenda: observacao }] });
    const res = await db.call('post', '/gestao-datas/publicar', { confirmar_conflitos: marker !== 'NORMAL' });
    assert.equal(res.code, 200);
    assert.equal(db.committed, true);
    const insert = db.queries.find(x => x.sql.includes('INSERT INTO eventos'));
    assert.ok(insert);
    assert.equal(insert.params[7], null);
    assert.ok(!insert.params.includes(observacao));
    assert.ok(!JSON.stringify(res.data).includes(observacao));
  }
});

test('não publica nada quando não existem rascunhos pendentes', async () => {
  const db = setup();
  const res = await db.call('post', '/gestao-datas/publicar');
  assert.equal(res.code, 400);
  assert.equal(db.inserts, 0);
  assert.equal(db.rolledBack, true);
});

test('falha no INSERT reverte toda a publicação em lote', async () => {
  const db = setup({ drafts: [draft(10)], failInsert: true });
  const res = await db.call('post', '/gestao-datas/publicar');
  assert.equal(res.code, 500);
  assert.equal(db.rolledBack, true);
  assert.equal(db.committed, false);
  assert.equal(db.released, 1);
});

test('criação direta bloqueia evento conflitante para ADMIN mesmo com confirmação', async () => {
  const db = setup({ user: admin, existing: [published(12)] });
  const res = await db.call('post', '/eventos', { ...input, confirmar_conflito: true });
  assert.equal(res.code, 409);
  assert.equal(res.data.codigo, 'CONFLITO_AGENDA');
  assert.equal(res.data.podeConfirmar, false);
  assert.equal(db.inserts, 0);
});

test('criação direta do MASTER exige confirmação de conflito', async () => {
  const db = setup({ existing: [published(12)] });
  const res = await db.call('post', '/eventos', input);
  assert.equal(res.code, 409);
  assert.equal(res.data.podeConfirmar, true);
  assert.equal(db.inserts, 0);
});

test('MASTER pode confirmar criação de evento direto conflitante', async () => {
  const db = setup({ existing: [published(12)] });
  const res = await db.call('post', '/eventos', { ...input, confirmar_conflito: true });
  assert.equal(res.code, 201);
  assert.equal(db.committed, true);
  assert.equal(db.inserts, 1);
});

test('edição direta não trata o próprio evento como conflito', async () => {
  const db = setup();
  const res = await db.call('put', '/eventos/:id', input);
  assert.equal(res.code, 200);
  const query = db.queries.find(x => x.sql.includes('id <> $4'));
  assert.equal(query.params[3], 2);
  assert.equal(db.committed, true);
});

test('edição direta rejeita sobreposição com outro evento', async () => {
  const db = setup({ existing: [published(12)] });
  const res = await db.call('put', '/eventos/:id', input);
  assert.equal(res.code, 409);
  assert.equal(db.committed, false);
  assert.equal(db.rolledBack, true);
});

const programacao = [
  { data: '2026-11-15', inicio: '19:00', termino: '21:00', termina_no_dia_seguinte: false },
  { data: '2026-11-16', inicio: '08:00', termino: '10:00', termina_no_dia_seguinte: false },
];
const periodoInput = { ...input, data_fim: '2026-11-16', programacao };

test('cria um rascunho com a programação diária e reverte se a gravação dos dias falhar', async () => {
  for (const failProgramacao of [false, true]) {
    const db = setup({ failProgramacao });
    const res = await db.call('post', '/gestao-datas', periodoInput);
    assert.equal(res.code, failProgramacao ? 500 : 201);
    assert.equal(db.committed, !failProgramacao);
    assert.equal(db.rolledBack, failProgramacao);
    const gravacao = db.queries.find(q => q.sql.includes('INSERT INTO gestao_datas_programacao'));
    assert.deepEqual(JSON.parse(gravacao.params[1]), programacao);
  }
});

test('rejeita programação incompleta antes de gravar qualquer rascunho', async () => {
  const db = setup();
  const res = await db.call('post', '/gestao-datas', { ...periodoInput, programacao: programacao.slice(0, 1) });
  assert.equal(res.code, 400);
  assert.equal(db.queries.length, 0);
});

test('cliente legado não sobrescreve o intervalo de um rascunho com programação', async () => {
  const db = setup({ drafts: [{ ...draft(2), programacao }] });
  const res = await db.call('put', '/gestao-datas/:id', { ...input, duracao_minutos: 60, marcador: 'NORMAL' });
  assert.equal(res.code, 409);
  assert.equal(db.rolledBack, true);
  assert.equal(db.committed, false);
});

test('edição substitui a programação inteira do mesmo rascunho na transação', async () => {
  const db = setup({ drafts: [draft(2)] });
  const res = await db.call('put', '/gestao-datas/:id', periodoInput);
  assert.equal(res.code, 200);
  assert.equal(res.data.evento.id, 2);
  const remover = db.queries.findIndex(q => q.sql.includes('DELETE FROM gestao_datas_programacao'));
  const gravar = db.queries.findIndex(q => q.sql.includes('INSERT INTO gestao_datas_programacao'));
  assert.ok(remover >= 0 && gravar > remover);
  assert.equal(db.queries.at(-1).sql, 'COMMIT');
});

test('publica um único evento e copia os dias ao novo ID antes de marcar o rascunho', async () => {
  for (const failProgramacao of [false, true]) {
    const db = setup({ drafts: [{ ...draft(2), data_fim: '2026-11-16', programacao }], failProgramacao });
    const res = await db.call('post', '/gestao-datas/publicar');
    assert.equal(res.code, failProgramacao ? 500 : 200);
    assert.equal(db.inserts, 1);
    assert.equal(db.committed, !failProgramacao);
    assert.equal(db.rolledBack, failProgramacao);
    const gravacao = db.queries.find(q => q.sql.includes('INSERT INTO eventos_programacao'));
    assert.equal(gravacao.params[0], 1);
    assert.deepEqual(JSON.parse(gravacao.params[1]), programacao);
  }
});

test('publicação compara o horário do dia e não o horário de referência do rascunho', async () => {
  const rascunho = { ...draft(2), data_fim: '2026-11-16', horario: '19:00', programacao };
  const livre = setup({ drafts: [rascunho], existing: [published(12, '2026-11-16', '19:00')] });
  assert.equal((await livre.call('post', '/gestao-datas/publicar')).code, 200);
  const ocupado = setup({ drafts: [rascunho], existing: [published(12, '2026-11-16', '09:00')] });
  assert.equal((await ocupado.call('post', '/gestao-datas/publicar')).code, 409);
  assert.equal(ocupado.inserts, 0);
});

const draftInput = { ...input, horario: '18:30', duracao_minutos: 90, marcador: 'NORMAL', legenda: 'Descrição' };

test('edição do rascunho atualiza o mesmo ID e ignora a si próprio nos conflitos', async () => {
  const db = setup({ drafts: [draft(2)] });
  const res = await db.call('put', '/gestao-datas/:id', draftInput);
  assert.equal(res.code, 200);
  assert.equal(res.data.evento.id, 2);
  assert.equal(res.data.evento.horario, '18:30');
  assert.equal(res.data.evento.duracao_minutos, 90);
  assert.equal(res.data.evento.congregacao, 'Matriz');
  assert.equal(res.data.conflitoDetectado, false);
  assert.equal(db.inserts, 0);
  const select = db.queries.find(x => x.sql.includes('id <> $6'));
  assert.equal(select.params[5], '2');
  const update = db.queries.find(x => x.sql.includes('UPDATE gestao_datas_rascunho'));
  assert.match(update.sql, /WHERE id = \$8 AND master_id = \$9 AND publicado = FALSE/);
  assert.equal(update.params[7], '2');
  assert.equal(update.params[8], master.id);
  assert.equal(db.committed, true);
  assert.equal(db.released, 1);
});

test('edição de rascunhos marca conflito com outro rascunho ou evento publicado', async () => {
  for (const conflitos of [{ draftConflicts: [draft(3)] }, { existing: [published(4)] }]) {
    const db = setup({ drafts: [draft(2)], ...conflitos });
    const res = await db.call('put', '/gestao-datas/:id', draftInput);
    assert.equal(res.code, 200);
    assert.equal(res.data.conflitoDetectado, true);
    assert.equal(res.data.evento.marcador, 'CONFLITO');
  }
});

test('edição salva observação interna e preserva anotação anterior quando o campo é omitido', async () => {
  const observacao = 'Confirmar disponibilidade da congregação';
  const db = setup({ drafts: [draft(2)] });
  const res = await db.call('put', '/gestao-datas/:id', { ...draftInput, marcador: 'REVISAR', legenda: observacao });
  assert.equal(res.code, 200);
  const update = db.queries.find(x => x.sql.includes('UPDATE gestao_datas_rascunho'));
  assert.equal(update.params[9], true);
  assert.equal(update.params[10], observacao);

  const semObservacao = { ...draftInput };
  delete semObservacao.legenda;
  const dbNormal = setup({ drafts: [{ ...draft(2), legenda: observacao }] });
  const normal = await dbNormal.call('put', '/gestao-datas/:id', semObservacao);
  assert.equal(normal.code, 200);
  const updateNormal = dbNormal.queries.find(x => x.sql.includes('UPDATE gestao_datas_rascunho'));
  assert.equal(updateNormal.params[9], false);
  assert.match(updateNormal.sql, /ELSE legenda END/);
});

test('rascunho inexistente, publicado ou de outro MASTER não é editado', async () => {
  const db = setup();
  const res = await db.call('put', '/gestao-datas/:id', draftInput);
  assert.equal(res.code, 404);
  const lock = db.queries.find(x => x.sql.includes('FOR UPDATE'));
  assert.match(lock.sql, /master_id = \$2 AND publicado = FALSE/);
  assert.equal(db.queries.some(x => x.sql.includes('UPDATE gestao_datas_rascunho')), false);
  assert.equal(db.rolledBack, true);
});

test('edição de rascunho rejeita ADMIN e horários ou duração inválidos', async () => {
  const forbidden = await setup({ user: admin }).call('put', '/gestao-datas/:id', draftInput);
  assert.equal(forbidden.code, 403);
  for (const invalid of [{ horario: '25:00' }, { duracao_minutos: 5 }, { congregacao_id: '2e1' }]) {
    const db = setup({ drafts: [draft(2)] });
    const res = await db.call('put', '/gestao-datas/:id', { ...draftInput, ...invalid });
    assert.equal(res.code, 400);
    assert.equal(db.queries.length, 0);
  }
});

test('falha na edição do rascunho reverte a transação', async () => {
  const db = setup({ drafts: [draft(2)], failDraftUpdate: true });
  const res = await db.call('put', '/gestao-datas/:id', draftInput);
  assert.equal(res.code, 500);
  assert.equal(db.rolledBack, true);
  assert.equal(db.committed, false);
  assert.equal(db.released, 1);
});
