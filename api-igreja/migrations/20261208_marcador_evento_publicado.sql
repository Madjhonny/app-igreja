ALTER TABLE eventos ADD COLUMN IF NOT EXISTS marcador VARCHAR(10) NOT NULL DEFAULT 'NORMAL'
  CHECK (marcador IN ('NORMAL', 'REVISAR', 'CONFLITO'));

CREATE OR REPLACE FUNCTION serializar_alteracoes_agenda() RETURNS trigger AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(414441, 0);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS serializar_alteracoes_agenda ON eventos;
CREATE TRIGGER serializar_alteracoes_agenda BEFORE INSERT OR UPDATE OR DELETE ON eventos
  FOR EACH STATEMENT EXECUTE FUNCTION serializar_alteracoes_agenda();

DROP TRIGGER IF EXISTS serializar_alteracoes_agenda ON gestao_datas_rascunho;
CREATE TRIGGER serializar_alteracoes_agenda BEFORE INSERT OR UPDATE OR DELETE ON gestao_datas_rascunho
  FOR EACH STATEMENT EXECUTE FUNCTION serializar_alteracoes_agenda();
