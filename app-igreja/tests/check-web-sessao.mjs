import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const origem = new URL(process.argv[2] ?? 'http://127.0.0.1:4150');
assert.equal(origem.hostname, '127.0.0.1', 'Use exclusivamente a homologação local.');
const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
const cabecalhos = Object.fromEntries(config.headers.find(item => item.source === '/(.*)').headers
  .map(({ key, value }) => [key.toLowerCase(), value]));
const navegador = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });

try {
  const contexto = await navegador.newContext({ serviceWorkers: 'block' });
  await contexto.route('**/*', async rota => {
    const url = new URL(rota.request().url());
    if (url.origin !== origem.origin) return rota.abort();
    if (url.pathname.startsWith('/api/') || !rota.request().isNavigationRequest()) return rota.continue();
    const resposta = await rota.fetch();
    return rota.fulfill({ response: resposta, headers: { ...resposta.headers(), ...cabecalhos } });
  });
  const pagina = await contexto.newPage();
  const violacoes = [];
  await pagina.exposeFunction('registrarViolacao', diretiva => violacoes.push(diretiva));
  await contexto.addInitScript(() => {
    if (!sessionStorage.getItem('inicializado')) {
      localStorage.setItem('userToken', 'legado-descartavel');
      sessionStorage.setItem('inicializado', 'sim');
    }
    document.addEventListener('securitypolicyviolation', evento => globalThis.registrarViolacao?.(evento.effectiveDirective));
  });
  await pagina.goto(new URL('/login', origem).href);
  await pagina.getByPlaceholder('Digite seu e-mail').fill('master@homologacao.test');
  await pagina.getByPlaceholder('Digite sua senha').fill('AgendaADP-Teste15!');
  const respostaLogin = pagina.waitForResponse(res => res.url().endsWith('/api/login') && res.status() === 200);
  await pagina.getByRole('button', { name: 'Entrar', exact: true }).click();
  const login = await (await respostaLogin).json();
  assert.equal(Object.hasOwn(login, 'token'), false);
  await pagina.waitForURL('**/agenda');
  const cookie = (await contexto.cookies()).find(item => item.name === '__Host-agenda-session');
  assert.ok(cookie?.httpOnly && cookie?.secure);
  assert.equal(cookie.sameSite, 'Lax');
  const estado = await pagina.evaluate(() => ({
    legado: localStorage.getItem('userToken'),
    marcador: localStorage.getItem('agendaWebSession'),
    cookieVisivel: document.cookie.includes('__Host-agenda-session'),
  }));
  assert.equal(estado.legado, null);
  assert.equal(estado.marcador, login.sessao_web);
  assert.equal(estado.cookieVisivel, false);
  await pagina.reload();
  await pagina.getByRole('heading', { name: 'Agenda', exact: true }).waitFor();
  await pagina.getByRole('tab', { name: 'Perfil' }).click();
  await pagina.getByRole('button', { name: 'Desconectar da conta' }).click();
  const sair = pagina.waitForResponse(res => res.url().endsWith('/api/sessao/web/sair') && res.status() === 204);
  await pagina.getByRole('button', { name: 'Sair', exact: true }).click();
  await sair;
  await pagina.waitForURL('**/login');
  assert.equal((await contexto.cookies()).some(item => item.name === '__Host-agenda-session'), false);
  assert.equal(await pagina.evaluate(() => localStorage.getItem('agendaWebSession')), null);
  assert.deepEqual(violacoes, []);
  console.log('OK: login, cookie HttpOnly, descarte do token legado, navegação protegida, logout e CSP.');
} finally {
  await navegador.close();
}
