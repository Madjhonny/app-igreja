import assert from 'node:assert/strict';
import { test } from 'node:test';
import { senhaForte } from '../services/senha.ts';

test('aceita exatamente 72 bytes e rejeita senha multibyte acima do limite', () => {
  const base = 'Aa12345678';
  assert.equal(senhaForte(base + 'a'.repeat(62)), true);
  assert.equal(senhaForte(base + 'á'.repeat(31)), true);
  assert.equal(senhaForte(base + 'á'.repeat(31) + 'a'), false);
  assert.equal(senhaForte(base + '😀'.repeat(16)), false);
});
