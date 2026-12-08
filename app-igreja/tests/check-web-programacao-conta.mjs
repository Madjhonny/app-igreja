import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(process.argv[2]);
const tipos = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.ttf': 'font/ttf', '.json': 'application/json' };
const servidor = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  const arquivo = resolve(root, '.' + (extname(pathname) ? decodeURIComponent(pathname) : pathname + '.html'));
  if (!arquivo.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    const corpo = await readFile(arquivo);
    return res.writeHead(200, { 'Content-Type': tipos[extname(arquivo)] ?? 'application/octet-stream' }).end(corpo);
  } catch {
    return res.writeHead(404).end();
  }
});
await new Promise(r => servidor.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + servidor.address().port;
let navegador;
try {
  navegador = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  const contexto = await navegador.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await contexto.addInitScript(() => {
    if (location.pathname !== '/login') localStorage.setItem('userToken', 'sessao-ficticia');
  });
  const usuario = { id: 1, nivel_acesso: 'MASTER', status_conta: 'APROVADO', congregacao_id: 1, nome_completo: 'Pessoa de Teste' };
  let solicitacoes = 0;
  let confirmacao;
  let diaExcluido;
  await contexto.route('**/*', async rota => {
    const url = new URL(rota.request().url());
    if (url.origin === base) return rota.continue();
    const origensTeste = ['http://127.0.0.1:3000', 'http://localhost:3000', process.env.WEB_TEST_API_ORIGIN];
    if (!origensTeste.includes(url.origin)) return rota.abort();
    const caminho = url.pathname.replace(/^\/api(?=\/)/, '');
    let json = [];
    let status = 200;
    if (caminho === '/sessao') json = { usuario };
    if (caminho === '/congregacoes') json = [{ id: 1, nome: 'Sede Teste' }];
    if (caminho === '/gestao-datas' && rota.request().method() === 'POST') {
      solicitacoes += 1;
      const corpo = rota.request().postDataJSON();
      if (!corpo.confirmacao_conflitos) {
        status = 409;
        json = { codigo: 'CONFLITOS_PROGRAMACAO', confirmacao: 'revisao-teste', conflitos: [{
          id: 4, origem: 'evento', titulo: 'Atividade existente', congregacao: 'Outra congregação',
          data_inicio: corpo.data_inicio, data_fim: corpo.data_fim, marcador: 'NORMAL', horario: '19:30',
          periodos: [{ inicio: Date.parse(corpo.data_inicio + 'T19:30Z') / 60_000,
            termino: Date.parse(corpo.data_inicio + 'T20:00Z') / 60_000, duracao_minutos: 30 }],
        }] };
      } else {
        confirmacao = corpo;
        json = { evento: { ...corpo, id: 10, horario: corpo.programacao[0].inicio } };
        status = 201;
      }
    }
    if (caminho.startsWith('/gestao-datas/10/programacao/') && rota.request().method() === 'DELETE') {
      diaExcluido = caminho.split('/').at(-1);
      const restantes = confirmacao.programacao.filter(dia => dia.data !== diaExcluido);
      json = { evento: { ...confirmacao, id: 10, programacao: restantes,
        data_inicio: restantes[0].data, data_fim: restantes.at(-1).data, horario: restantes[0].inicio } };
    }
    if (caminho === '/conta/exclusao') json = { rascunhos: 0, ultimo_master: false, responsaveis: [] };
    if (caminho === '/conta') {
      status = rota.request().postDataJSON().senha_atual === 'senha-teste' ? 200 : 400;
      json = status === 200 ? { mensagem: 'Sua conta foi excluída permanentemente' } : { erro: 'A senha atual está incorreta.' };
    }
    if (rota.request().method() === 'OPTIONS') return rota.fulfill({ status: 204, headers: {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,content-type',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    } });
    return rota.fulfill({ status, json, headers: { 'Access-Control-Allow-Origin': '*' } });
  });

  const pagina = await contexto.newPage();
  await pagina.goto(base + '/gestao-datas');
  await pagina.getByRole('button', { name: 'Adicionar atividade ao dia selecionado' }).click();
  await pagina.getByPlaceholder('Ex: Reunião Ministerial').fill('Congresso de teste');
  await pagina.getByRole('button', { name: 'Data de término' }).click();
  const dias = pagina.getByRole('button', { name: /, \d{2}\/\d{2}\/\d{4}/ })
    .and(pagina.locator(':not([aria-disabled="true"]):not(:disabled)'));
  await dias.first().waitFor();
  if (await dias.count() === 1) {
    await pagina.getByRole('button', { name: 'Próximo mês', exact: true }).last().click();
    await dias.first().click();
  } else {
    await dias.nth(1).click();
  }
  assert.equal(await pagina.getByLabel(/Horário de início,/).count(), 2);
  await pagina.getByLabel(/Horário de início,/).last().fill('18:00');
  await pagina.getByText('Selecionar congregação', { exact: true }).click();
  await pagina.getByText('Sede Teste', { exact: true }).last().click();
  await pagina.getByText('Adicionar Evento', { exact: true }).click();
  await pagina.getByText('Conflito de horários identificado', { exact: true }).waitFor();
  await pagina.setViewportSize({ width: 390, height: 844 });
  const continuar = pagina.getByRole('button', { name: 'Continuar editando' });
  const caixa = await continuar.boundingBox();
  assert.ok(caixa && caixa.x >= 0 && caixa.x + caixa.width <= 390 && caixa.y + caixa.height <= 844);
  assert.equal(await pagina.evaluate(() => document.documentElement.scrollWidth), 390);
  await continuar.click();
  await pagina.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await pagina.getByLabel(/Horário de início,/).last().inputValue(), '18:00');
  await pagina.getByText('Adicionar Evento', { exact: true }).click();
  await pagina.getByRole('radio', { name: 'Atividade existente, Revisar' }).click();
  await pagina.getByRole('button', { name: 'Criar mesmo assim' }).click();
  await pagina.getByText('Evento adicionado ao planejamento.').waitFor();
  assert.equal(solicitacoes, 3);
  assert.equal(confirmacao.programacao[1].inicio, '18:00');
  assert.equal(confirmacao.marcadores_conflitos['evento:4'], 'REVISAR');
  await pagina.getByText('Congresso de teste', { exact: true }).first().click();
  await pagina.getByRole('button', { name: /^Excluir só o dia / }).click();
  await pagina.getByText('Dia excluído. Os demais horários foram mantidos.').waitFor();
  assert.equal(diaExcluido, confirmacao.programacao[0].data);

  await pagina.setViewportSize({ width: 390, height: 844 });
  await pagina.goto(base + '/dados-seguranca');
  await pagina.getByRole('button', { name: 'Excluir minha conta', exact: true }).click();
  await pagina.getByLabel('Senha atual', { exact: true }).fill('incorreta');
  await pagina.getByRole('button', { name: 'Excluir minha conta permanentemente' }).click();
  await pagina.getByRole('alert').filter({ hasText: 'A senha atual está incorreta.' }).waitFor();
  await pagina.getByRole('button', { name: 'Mostrar senha', exact: true }).click();
  assert.equal(await pagina.getByLabel('Senha atual', { exact: true }).evaluate(input => input.type), 'text');
  await pagina.getByLabel('Senha atual', { exact: true }).fill('senha-teste');
  await pagina.getByRole('button', { name: 'Excluir minha conta permanentemente' }).click();
  await pagina.getByText('Sua conta foi excluída permanentemente', { exact: true }).waitFor();
  assert.equal(await pagina.evaluate(() => localStorage.getItem('userToken')), null);
  console.log('OK: programação, confirmação de conflito e exclusão de conta em navegadores com API simulada.');
} finally {
  await navegador?.close();
  servidor.close();
}
