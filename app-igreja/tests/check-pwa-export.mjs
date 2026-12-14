import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const dist = process.argv[2];
assert.ok(dist, 'Informe o diretório gerado pelo expo export.');
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const csp = vercel.headers.flatMap(item => item.headers)
  .find(header => header.key === 'Content-Security-Policy')?.value;
assert.match(csp, /frame-ancestors 'none'/);
const scriptSrc = csp.split(';').find(diretiva => diretiva.trimStart().startsWith('script-src '));
assert.ok(scriptSrc && !scriptSrc.includes("'unsafe-inline'"), 'A CSP deve restringir scripts inline aos hashes conhecidos.');
for (const route of readdirSync(dist, { recursive: true }).filter(path => path.endsWith('.html'))) {
  const html = readFileSync(join(dist, route), 'utf8');
  for (const [, script] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (!script.trim()) continue;
    const hash = createHash('sha256').update(script).digest('base64');
    assert.ok(scriptSrc.includes("'sha256-" + hash + "'"), `CSP bloqueia um script inline em ${route}.`);
  }
}
for (const route of ['index.html', 'login.html']) {
  const html = readFileSync(join(dist, route), 'utf8');
  assert.match(html, /rel="manifest"[^>]*href="\/manifest\.json"/);
  assert.match(html, /rel="apple-touch-icon"[^>]*href="\/pwa\/icon-180\.png"/);
  assert.match(html, /src="\/pwa-register\.js"/);
}
for (const path of ['manifest.json', 'sw.js', 'pwa-register.js', 'pwa/icon-180.png', 'pwa/icon-192.png', 'pwa/icon-512.png']) {
  assert.ok(readFileSync(join(dist, path)).length > 0, path);
}
console.log('PWA exportada: manifesto, ícones e service worker presentes.');
