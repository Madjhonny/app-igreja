import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function verificarPerfis({ novoContexto, origin, pool, users, congregation, postId, login, tab, logout, diretorio }) {
  const api = 'http://localhost:3000';
  const hoje = new Date();
  const { rows: [contaPendente] } = await pool.query('SELECT senha_hash FROM usuarios WHERE id=$1', [users.Pendente]);
  const { rows: [congregacao] } = await pool.query('SELECT nome FROM congregacoes WHERE id=$1', [congregation]);
  const { rows: [jardim] } = await pool.query("INSERT INTO congregacoes (nome) VALUES ('Jardim Perfis E2E') RETURNING id,nome");
  const { rows: [externo] } = await pool.query(`INSERT INTO usuarios
    (nome_completo,nome_exibicao,email,senha_hash,congregacao_id,cpf,status_conta)
    VALUES ('Conta Jardim E2E','Conta Jardim E2E','jardim-perfis@example.test',$1,$2,'53000000001','PENDENTE') RETURNING id`,
  [contaPendente.senha_hash, jardim.id]);

  const contextos = [];
  const abrir = async perfil => {
    const contexto = await novoContexto();
    contextos.push(contexto);
    const pagina = await contexto.newPage();
    pagina.setDefaultTimeout(14000);
    if (perfil) await login(perfil, pagina);
    return pagina;
  };
  const texto = (pagina, nome) => pagina.getByText(nome, { exact: true }).filter({ visible: true });
  const opcao = (pagina, titulo, nome) => pagina.getByRole('dialog')
    .filter({ has: texto(pagina, titulo) }).getByText(nome, { exact: true });
  const chamada = async (pagina, rota, metodo = 'GET', corpo) => {
    const token = pagina ? await pagina.evaluate(() => localStorage.getItem('userToken')) : null;
    return fetch(api + rota, {
      method: metodo,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(10000),
    });
  };
  const atalhos = {
    status: 'Aprovar/Status', nivel: 'Mudar Nível', painel: 'Abrir painel de gestão',
    pendente: 'Sua conta está aguardando aprovação.',
  };
  const abrirPainel = async pagina => {
    await tab('Perfil', pagina);
    await pagina.getByRole('button', { name: atalhos.painel }).click();
  };
  const abrirCongregacao = (pagina, nome) => pagina.goto(`${origin}/usuarios-congregacao?congregacaoNome=${encodeURIComponent(nome)}`);
  const estado = async id => (await pool.query(
    'SELECT nome_exibicao,bio,nivel_acesso,status_conta FROM usuarios WHERE id=$1', [id],
  )).rows[0];
  const editarPerfil = async (pagina, nome, bio) => {
    await tab('Perfil', pagina);
    assert.equal(await pagina.getByRole('button', { name: atalhos.painel }).count(), 0);
    await pagina.getByRole('button', { name: 'Editar perfil' }).click();
    await pagina.getByRole('textbox', { name: 'Nome de exibição' }).fill(nome);
    await pagina.getByRole('textbox', { name: 'Biografia' }).fill(bio);
    await pagina.getByRole('button', { name: 'Salvar alterações do perfil' }).click();
    await texto(pagina, 'Perfil atualizado com sucesso!').waitFor();
    await pagina.getByRole('button', { name: 'OK', exact: true }).click();
  };

  try {
    const master = await abrir('Master');
    const admin = await abrir('Admin');
    const pendente = await abrir('Pendente');

    const dimensoesOriginais = master.viewportSize();
    const telas = [
      { rota: 'criar-evento', campo: master.getByPlaceholder('Ex: Congresso de Jovens') },
      { rota: 'criar-post', campo: master.getByPlaceholder('Ex: Culto de Celebração') },
      { rota: 'editar-perfil', campo: master.getByRole('textbox', { name: 'Nome de exibição' }) },
      { rota: 'dados-seguranca', campo: texto(master, 'Nome Completo Cadastral').locator('../..') },
    ];
    const botaoFormulario = master.getByTestId('acao-formulario');
    const esperarAcao = compacto => master.waitForFunction(compacto => {
      const botao = document.querySelector('[data-testid="acao-formulario"]');
      const largura = botao?.getBoundingClientRect().width;
      return largura > 0 && (compacto ? largura <= 360 : largura >= 275);
    }, compacto);
    const capturas = join(diretorio, 'proporcoes-web');
    await mkdir(capturas, { recursive: true });
    for (const tela of telas) {
      await master.setViewportSize({ width: 2560, height: 1100 });
      await master.goto(origin + '/' + tela.rota);
      await tela.campo.waitFor();
      await esperarAcao(true);
      await master.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
      const campo = await tela.campo.boundingBox();
      const acao = await botaoFormulario.boundingBox();
      assert.ok(campo && campo.width >= 600 && campo.width <= 681, tela.rota + ': conteúdo com largura limitada');
      assert.ok(Math.abs(campo.x + campo.width / 2 - 1280) <= 2, tela.rota + ': conteúdo centralizado');
      assert.ok(acao && acao.width <= 360 && acao.height >= 44 && acao.x >= campo.x && acao.x + acao.width <= campo.x + campo.width + 1,
        tela.rota + ': botão compacto dentro da coluna');
      await master.screenshot({ path: join(capturas, tela.rota + '.png') });
      await master.setViewportSize({ width: 320, height: 640 });
      await esperarAcao(false);
      await master.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
      const campoMovel = await tela.campo.boundingBox();
      const acaoMovel = await botaoFormulario.boundingBox();
      assert.ok(campoMovel && campoMovel.width >= 275 && campoMovel.x >= 0 && campoMovel.x + campoMovel.width <= 320, tela.rota + ': campo cabe em 320 px');
      assert.ok(acaoMovel && Math.abs(acaoMovel.width - campoMovel.width) <= 1 && acaoMovel.height >= 44, tela.rota + ': botão de largura total no celular');
    }
    await master.setViewportSize(dimensoesOriginais);
    await master.goto(origin + '/agenda');
    console.log('OK web: formulários e Dados e Segurança centralizados no desktop e sem cortes em 320 px.');

    await abrirPainel(master);
    await master.waitForURL('**/gestao-usuarios');
    await texto(master, congregacao.nome).click();
    await texto(master, 'Master').click();
    await master.getByRole('dialog').waitFor();
    assert.equal(await texto(master, atalhos.status).count(), 0);
    assert.equal(await texto(master, atalhos.nivel).count(), 0);
    assert.equal((await chamada(master, `/usuarios/${users.Master}/status`, 'PUT', { status_conta: 'BLOQUEADO' })).status, 403);
    assert.equal((await chamada(master, `/usuarios/${users.Master}/nivel`, 'PUT', { nivel_acesso: 'MEMBRO' })).status, 403);
    await abrirCongregacao(master, jardim.nome);
    await texto(master, 'Conta Jardim E2E').waitFor();
    await master.reload();
    await texto(master, 'Conta Jardim E2E').click();
    await texto(master, atalhos.nivel).click();
    await texto(master, 'Promover/Rebaixar').waitFor();
    assert.equal(await opcao(master, 'Promover/Rebaixar', 'ADMIN').count(), 0);
    assert.equal(await opcao(master, 'Promover/Rebaixar', 'MASTER').count(), 0);
    assert.equal((await chamada(master, `/usuarios/${externo.id}/nivel`, 'PUT', { nivel_acesso: 'ADMIN' })).status, 404);
    await abrirCongregacao(master, jardim.nome);
    await texto(master, 'Conta Jardim E2E').click();
    await texto(master, atalhos.status).click();
    await opcao(master, 'Alterar Status', 'APROVADO').click();
    await master.getByText('Status: APROVADO', { exact: false }).waitFor();
    await texto(master, atalhos.nivel).click();
    await opcao(master, 'Promover/Rebaixar', 'ADMIN').click();
    await master.getByText('Nível: ADMIN', { exact: false }).waitFor();
    assert.equal((await estado(externo.id)).nivel_acesso, 'ADMIN');
    assert.equal((await estado(externo.id)).status_conta, 'APROVADO');
    console.log('OK 15: MASTER gerencia outra congregação, aprova e promove sem poder alterar o próprio nível ou status.');

    await abrirPainel(admin);
    await admin.waitForURL('**/usuarios-congregacao?*');
    await texto(admin, 'Master').click();
    await admin.getByRole('dialog').waitFor();
    assert.equal(await texto(admin, atalhos.status).count(), 0);
    assert.equal(await texto(admin, atalhos.nivel).count(), 0);
    assert.equal((await chamada(admin, `/usuarios/${externo.id}/status`, 'PUT', { status_conta: 'BLOQUEADO' })).status, 404);
    assert.equal((await chamada(admin, `/usuarios/${users.Master}/status`, 'PUT', { status_conta: 'BLOQUEADO' })).status, 404);
    assert.equal((await chamada(admin, `/usuarios/${users.Pendente}/nivel`, 'PUT', { nivel_acesso: 'ADMIN' })).status, 403);
    const listaAdmin = await (await chamada(admin, '/usuarios')).json();
    assert.ok(listaAdmin.some(usuario => usuario.id === users.Pendente));
    assert.ok(listaAdmin.every(usuario => usuario.congregacao_id === congregation && !('cpf' in usuario) && !('telefone' in usuario)));
    await admin.goto(origin + '/gestao-datas');
    await admin.waitForURL('**/agenda');
    assert.equal((await chamada(admin, '/gestao-datas')).status, 403);
    console.log('OK 15: ADMIN tem gestão restrita à própria congregação e a contas MEMBRO, sem acesso ao planejamento.');

    await texto(pendente, atalhos.pendente).waitFor();
    await editarPerfil(pendente, 'Pendente atualizado E2E', 'Perfil editado antes da aprovação.');
    assert.equal((await estado(users.Pendente)).bio, 'Perfil editado antes da aprovação.');
    await abrirCongregacao(admin, congregacao.nome);
    await texto(admin, 'Pendente').click();
    await texto(admin, atalhos.status).click();
    await opcao(admin, 'Alterar Status', 'APROVADO').click();
    await admin.getByText('Status: APROVADO', { exact: false }).waitFor();
    await pendente.getByRole('button', { name: 'Verificar se a conta já foi aprovada' }).click();
    await texto(pendente, atalhos.pendente).waitFor({ state: 'hidden' });
    await tab('Eventos', pendente);
    await pendente.getByTestId(`interesse-feed-${postId}`).waitFor();
    assert.equal((await chamada(pendente, '/mural/interesses')).status, 200);
    assert.equal((await estado(users.Pendente)).status_conta, 'APROVADO');
    console.log('OK 15: PENDENTE edita o perfil e a sessão atual ganha acesso de MEMBRO após aprovação pela interface do ADMIN.');

    const nomeLiteral = 'Nome <adp-nome-teste> & Cia';
    const comentarioLiteral = 'Comentário <adp-comentario-teste> & Cia';
    await editarPerfil(pendente, nomeLiteral, 'Perfil editado depois da aprovação.');
    const perfilEditado = await estado(users.Pendente);
    assert.equal(perfilEditado.bio, 'Perfil editado depois da aprovação.');
    assert.equal(perfilEditado.nome_exibicao, nomeLiteral);
    const { rows: [comentario] } = await pool.query(`INSERT INTO mural_comentarios (post_id,usuario_id,texto)
      VALUES ($1,$2,'Comentário de outro usuário E2E') RETURNING id`, [postId, users.Master]);
    await tab('Eventos', pendente);
    await pendente.getByTestId(`mural-card-${postId}`).getByLabel('Ver comentários', { exact: true }).click();
    await texto(pendente, 'Comentário de outro usuário E2E').waitFor();
    assert.equal(await pendente.getByRole('button', { name: /Excluir comentário/ }).count(), 0);
    assert.equal((await chamada(pendente, `/comentarios/${comentario.id}`, 'DELETE')).status, 403);
    assert.equal((await pool.query('SELECT 1 FROM mural_comentarios WHERE id=$1', [comentario.id])).rowCount, 1);
    console.log('OK 15: MEMBRO edita o próprio perfil e não pode excluir comentário de terceiro na interface ou na API.');

    await pendente.getByRole('textbox', { name: 'Escreva um comentário' }).fill(comentarioLiteral);
    await pendente.getByRole('button', { name: 'Enviar comentário' }).click();
    await texto(pendente, comentarioLiteral).waitFor();
    await admin.goto(origin + '/explore');
    await admin.getByTestId(`mural-card-${postId}`).getByLabel('Ver comentários', { exact: true }).click();
    await texto(admin, nomeLiteral).waitFor();
    await texto(admin, comentarioLiteral).waitFor();
    assert.equal(await admin.locator('adp-nome-teste, adp-comentario-teste').count(), 0);
    console.log('OK segurança: nome e comentário persistidos são renderizados como texto para outra conta.');

    const dataEvento = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
    for (const gestor of [master, admin]) {
      const eMaster = gestor === master;
      const dados = { titulo: `Agenda E2E ${eMaster ? 'Master' : 'Admin'}`, data_inicio: dataEvento,
        data_fim: dataEvento, horario: '08:00', congregacao_id: jardim.id };
      const criacao = await chamada(gestor, '/eventos', 'POST', dados);
      assert.equal(criacao.status, 201);
      const { evento } = await criacao.json();
      assert.equal(evento.congregacao_id, eMaster ? jardim.id : congregation);
      const rota = `/eventos/${evento.id}`;
      if (eMaster) {
        assert.equal((await chamada(admin, rota, 'PUT', dados)).status, 403);
        assert.equal((await chamada(admin, rota, 'DELETE')).status, 403);
      }
      await gestor.goto(origin + '/agenda');
      await texto(gestor, dados.titulo).click();
      await texto(gestor, 'Editar').click();
      await gestor.waitForURL('**/editar-evento?*');
      await gestor.reload();
      const campoTitulo = gestor.getByRole('textbox');
      await campoTitulo.fill('Evento editado E2E');
      const [edicao] = await Promise.all([
        gestor.waitForResponse(r => r.url() === api + rota && r.request().method() === 'PUT'),
        gestor.getByRole('button', { name: 'ATUALIZAR EVENTO' }).click(),
      ]);
      assert.equal(edicao.status(), 200);
      assert.equal((await pool.query('SELECT titulo FROM eventos WHERE id=$1', [evento.id])).rows[0].titulo, 'Evento editado E2E');
      await gestor.getByRole('button', { name: 'Voltar à agenda', exact: true }).click();
      await gestor.waitForURL('**/agenda');
      await texto(gestor, 'Evento editado E2E').click();
      await texto(gestor, 'Editar').click();
      await gestor.getByRole('button', { name: 'EXCLUIR EVENTO' }).click();
      const [exclusao] = await Promise.all([
        gestor.waitForResponse(r => r.url() === api + rota && r.request().method() === 'DELETE'),
        gestor.getByRole('button', { name: 'Excluir', exact: true }).click(),
      ]);
      assert.equal(exclusao.status(), 200);
      await gestor.getByRole('button', { name: 'Voltar à agenda', exact: true }).click();
      await gestor.waitForURL('**/agenda');
      assert.equal((await pool.query('SELECT 1 FROM eventos WHERE id=$1', [evento.id])).rowCount, 0);
    }
    console.log('OK 15: MASTER e ADMIN criam, editam e excluem eventos dentro dos respectivos escopos no PostgreSQL.');

    const tituloInvalido = 'Anexo inválido E2E';
    const invalido = await chamada(master, '/mural', 'POST', {
      titulo: tituloInvalido, tipo_midia: 'imagem',
      midia: 'data:image/png;base64,' + Buffer.from('texto que não é PNG').toString('base64'),
      data_inicio: dataEvento, data_fim: dataEvento,
    });
    assert.equal(invalido.status, 400);
    assert.equal((await pool.query('SELECT 1 FROM mural_eventos WHERE titulo=$1', [tituloInvalido])).rowCount, 0);
    console.log('OK segurança: arquivo inválido declarado como PNG é rejeitado pela API sem registro no PostgreSQL.');

    await master.goto(origin + '/explore');
    await master.getByRole('button', { name: 'Nova publicação' }).click();
    await master.waitForURL('**/criar-post');
    const png = await master.evaluate(() => {
      const canvas = document.createElement('canvas');
      const contexto = canvas.getContext('2d');
      contexto.fillStyle = '#2A4B4C';
      contexto.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    const [seletor] = await Promise.all([
      master.waitForEvent('filechooser'), texto(master, 'Toque para anexar uma foto').click(),
    ]);
    await seletor.setFiles({ name: 'agenda-perfis.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await texto(master, 'Trocar').waitFor();
    const titulo = 'Publicação verificável MASTER';
    await master.getByPlaceholder('Ex: Culto de Celebração').fill(titulo);
    await texto(master, 'Selecionar data de início e término').click();
    await texto(master, String(hoje.getDate())).click();
    await texto(master, 'Confirmar').click();
    const [publicacao] = await Promise.all([
      master.waitForResponse(r => r.url() === `${api}/mural` && r.request().method() === 'POST'),
      texto(master, 'PUBLICAR NO MURAL').click(),
    ]);
    assert.equal(publicacao.status(), 201);
    const { post } = await publicacao.json();
    assert.equal((await pool.query('SELECT titulo FROM mural_eventos WHERE id=$1', [post.id])).rows[0].titulo, titulo);
    await master.getByRole('button', { name: 'OK', exact: true }).click();
    const card = master.getByTestId(`mural-card-${post.id}`);
    const { nome_exibicao: nomeOriginal, bio: bioOriginal } = await estado(users.Master);
    const nomeEscolhido = 'Mestre ADP E2E';
    const bioPublica = 'Primeira linha da biografia.\n' + 'Palavra'.repeat(30);
    assert.equal((await chamada(master, '/usuarios/perfil', 'PUT', { nome_exibicao: nomeEscolhido, bio: bioPublica })).status, 200);
    await admin.goto(origin + '/explore');
    const cardPublicado = admin.getByTestId(`mural-card-${post.id}`);
    await cardPublicado.getByText(nomeEscolhido, { exact: true }).waitFor();
    assert.equal(await cardPublicado.getByText(nomeOriginal, { exact: true }).count(), 0);
    await cardPublicado.getByRole('button', { name: 'Perfil de ' + nomeEscolhido, exact: true }).click();
    await admin.waitForURL('**/perfil-publico?id=*');
    const sobre = admin.getByTestId('perfil-publico-sobre');
    await sobre.getByRole('heading', { name: 'Sobre' }).waitFor();
    const dimensoesAdmin = admin.viewportSize();
    for (const width of [2560, 320]) {
      await admin.setViewportSize({ width, height: 640 });
      assert.equal(await sobre.getByText('Primeira linha da biografia.', { exact: false }).textContent(), bioPublica);
      const box = await sobre.boundingBox();
      assert.ok(box && Math.abs(box.x + box.width / 2 - width / 2) <= 2);
      assert.ok(box.width >= Math.min(width - 40, 640) - 1 && box.width <= Math.min(width - 40, 640) + 1);
      assert.ok(await sobre.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth));
      if (width === 2560) await admin.screenshot({ path: join(capturas, 'perfil-publico.png') });
    }
    await admin.setViewportSize(dimensoesAdmin);
    await admin.getByRole('button', { name: 'Voltar', exact: true }).click();
    await cardPublicado.waitFor();
    console.log('OK perfil público: Sobre centralizado, biografia longa sem cortes e retorno ao mural.');
    await admin.getByTestId(`mural-card-${postId}`).getByLabel('Ver comentários', { exact: true }).click();
    const comentarioAnterior = admin.getByTestId('mural-modal-comentarios')
      .getByText('Comentário de outro usuário E2E', { exact: true }).locator('..');
    await comentarioAnterior.getByText(nomeEscolhido, { exact: true }).waitFor();
    assert.equal((await chamada(master, '/usuarios/perfil', 'PUT', { nome_exibicao: nomeOriginal, bio: bioOriginal })).status, 200);
    console.log('OK perfil: o novo nome de exibição aparece em publicações e comentários anteriores.');

    await card.getByRole('button', { name: 'Opções da publicação' }).click();
    await master.getByTestId('mural-menu-publicacao').getByText('Excluir publicação').click();
    const [remocao] = await Promise.all([
      master.waitForResponse(r => r.url() === `${api}/mural/${post.id}` && r.request().method() === 'DELETE'),
      master.getByRole('button', { name: 'Excluir', exact: true }).click(),
    ]);
    assert.equal(remocao.status(), 200);
    await card.waitFor({ state: 'hidden' });
    assert.equal((await pool.query('SELECT 1 FROM mural_eventos WHERE id=$1', [post.id])).rowCount, 0);
    console.log('OK 15: MASTER publica com anexo pela interface e remove a publicação, com confirmação no PostgreSQL.');

    await pendente.goto(origin + '/gestao-usuarios');
    await pendente.waitForURL('**/agenda');
    assert.equal((await chamada(pendente, '/usuarios')).status, 403);
    const convidado = await abrir();
    await convidado.goto(origin + '/login');
    await convidado.getByRole('button', { name: 'Entrar como convidado' }).click();
    await convidado.waitForURL('**/agenda');
    await tab('Perfil', convidado);
    assert.equal(await convidado.getByRole('button', { name: atalhos.painel }).count(), 0);
    await convidado.getByRole('button', { name: 'Criar uma conta' }).click();
    await convidado.waitForURL('**/registro');
    await convidado.getByRole('textbox', { name: 'Nome de exibição (opcional)', exact: true }).waitFor();
    for (const [sufixo, escolha, nomeEsperado] of [[1, 'Joca E2E', 'Joca E2E'], [2, undefined, 'João']]) {
      const cadastro = await chamada(null, '/cadastro', 'POST', {
        nome_completo: 'João da Silva E2E', nome_exibicao: escolha,
        email: `cadastro-nome-${sufixo}@example.test`, senha: 'SenhaCadastro123',
        cpf: `5300000010${sufixo}`, telefone: '21900000000', congregacao_id: congregation,
      });
      assert.equal(cadastro.status, 201);
      const { usuario } = await cadastro.json();
      assert.equal(usuario.nome_completo, 'João da Silva E2E');
      assert.equal(usuario.nome_exibicao, nomeEsperado);
      assert.equal((await estado(usuario.id)).nome_exibicao, nomeEsperado);
    }
    console.log('OK perfil: cadastro salva a escolha pública ou usa o primeiro nome.');
    await convidado.getByRole('button', { name: 'Voltar ao login' }).click();
    await convidado.waitForURL('**/login');
    assert.equal(await convidado.evaluate(() => localStorage.getItem('userToken')), null);
    for (const rota of ['/usuarios', '/mural/interesses', '/gestao-datas', '/sessao']) {
      assert.equal((await chamada(null, rota)).status, 401, rota);
    }
    console.log('OK 15: CONVIDADO alterna para cadastro e login, e acessos diretos protegidos exigem autenticação.');

    for (const status of ['BLOQUEADO', 'RECUSADO']) {
      const credencial = await pendente.evaluate(() => localStorage.getItem('userToken'));
      assert.ok(credencial);
      assert.equal((await chamada(master, `/usuarios/${users.Pendente}/status`, 'PUT', { status_conta: status })).status, 200);
      assert.equal((await chamada(pendente, '/sessao')).status, 403);
      const tentativa = pendente.waitForResponse(r => r.url() === `${api}/sessao` && r.status() === 403);
      await pendente.evaluate(() => window.dispatchEvent(new Event('focus')));
      await tentativa;
      await pendente.waitForURL('**/login?*');
      assert.equal(await pendente.evaluate(() => localStorage.getItem('userToken')), null);
      const [negacao] = await Promise.all([
        pendente.waitForResponse(r => r.url() === `${api}/login` && r.request().method() === 'POST'),
        (async () => {
          await pendente.getByLabel('E-mail', { exact: true }).fill('pendente@example.test');
          await pendente.getByLabel('Senha', { exact: true }).fill('TesteWeb123!');
          await pendente.getByRole('button', { name: 'Entrar', exact: true }).click();
        })(),
      ]);
      assert.equal(negacao.status(), 403);
      assert.equal(await pendente.evaluate(() => localStorage.getItem('userToken')), null);
      assert.equal((await chamada(master, `/usuarios/${users.Pendente}/status`, 'PUT', { status_conta: 'APROVADO' })).status, 200);
      await login('Pendente', pendente);
    }
    await logout(pendente);
    console.log('OK 15: contas BLOQUEADA e RECUSADA perdem a sessão ativa e têm novo login negado.');
  } catch (erro) {
    await mkdir(diretorio, { recursive: true });
    const paginas = [];
    for (const [index, contexto] of contextos.entries()) {
      const [pagina] = contexto.pages();
      if (!pagina || pagina.isClosed()) continue;
      paginas.push({ rota: new URL(pagina.url()).pathname, texto: await pagina.locator('body').innerText() });
      await pagina.screenshot({ path: join(diretorio, `perfis-falha-${index + 1}.png`) });
    }
    await writeFile(join(diretorio, 'perfis-falha.json'), JSON.stringify(paginas, null, 2));
    throw erro;
  } finally {
    await Promise.all(contextos.map(contexto => contexto.close()));
  }
}
