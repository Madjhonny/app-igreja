export const mensagemSenha = 'Use ao menos 10 caracteres, com maiúscula, minúscula e número. O limite é de 72 bytes. Letras com acento podem ocupar mais de um byte.';

export function senhaForte(senha: string) {
  let bytes = 0;
  for (const letra of senha) {
    const codigo = letra.codePointAt(0)!;
    bytes += codigo <= 0x7f ? 1 : codigo <= 0x7ff ? 2 : codigo <= 0xffff ? 3 : 4;
    if (bytes > 72) return false;
  }
  return senha.length >= 10 && /[A-Z]/.test(senha) && /[a-z]/.test(senha) && /\d/.test(senha);
}
