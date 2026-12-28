import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const origin = 'http://127.0.0.1:4150';
const { version } = JSON.parse(readFileSync(new URL('../public/downloads/android.json', import.meta.url), 'utf8'));
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
try {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(12000);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.href === `https://github.com/Madjhonny/app-igreja/releases/download/v${version}/agenda-adp.apk`) {
      return route.fulfill({ body: 'teste', headers: { 'Content-Disposition': 'attachment; filename=agenda-adp.apk' } });
    }
    return url.origin === origin ? route.continue() : route.abort();
  });
  await page.goto(origin + '/login');
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('link', { name: /Baixar o app para Android/ }).click(),
  ]);
  assert.equal(download.suggestedFilename(), 'agenda-adp.apk');
  await page.getByPlaceholder('Digite seu e-mail').fill('master@homologacao.test');
  await page.getByPlaceholder('Digite sua senha').fill('AgendaADP-Teste15!');
  await button('Entrar').click();
  const filtro = page.getByRole('button', { name: /^Filtrar por congregação\./ });
  const sede = button('Sede de Homologação');
  const jardim = button('Jardim de Homologação');
  const atividade = page.getByText('Encontro do Jardim', { exact: true });
  await atividade.waitFor();
  await filtro.click();
  await sede.click();
  await button('Aplicar (1)').click();
  await atividade.waitFor({ state: 'hidden' });
  await page.getByText('Encontro da Sede', { exact: true }).waitFor();
  await filtro.click();
  await jardim.click();
  await button('Aplicar (2)').click();
  await atividade.waitFor();
  await page.getByText('Encontro da Sede', { exact: true }).waitFor();
  await page.goto(origin + '/usuarios-congregacao?congregacaoNome=' + encodeURIComponent('Sede de Homologação'));
  await page.getByText('Perfil bloqueado', { exact: true }).click();
  await button('Excluir conta').click();
  await page.getByLabel('Sua senha de MASTER').fill('incorreta');
  await button('Excluir definitivamente').click();
  await page.getByText('A senha atual está incorreta.').waitFor();
  await page.getByLabel('Sua senha de MASTER').fill('AgendaADP-Teste15!');
  await button('Excluir definitivamente').click();
  await page.getByText('Conta excluída', { exact: true }).waitFor();
  await page.reload();
  await page.getByText('Perfil master', { exact: true }).waitFor();
  assert.equal(await page.getByText('Perfil bloqueado', { exact: true }).count(), 0);
  console.log('OK: download simulado, filtro múltiplo e exclusão administrativa com sessão preservada.');
} finally {
  await browser.close();
}
