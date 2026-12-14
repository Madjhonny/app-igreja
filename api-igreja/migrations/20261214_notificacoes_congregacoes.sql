CREATE TABLE IF NOT EXISTS push_preferencias_congregacoes (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  congregacao_id INTEGER NOT NULL REFERENCES congregacoes(id) ON DELETE CASCADE,
  ativo BOOLEAN NOT NULL,
  PRIMARY KEY (usuario_id, congregacao_id)
);
