ALTER TABLE eventos ALTER COLUMN criado_por_usuario_id DROP NOT NULL;
ALTER TABLE mural_eventos ALTER COLUMN usuario_id DROP NOT NULL;
ALTER TABLE mural_eventos ADD COLUMN IF NOT EXISTS natureza_pessoal BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE mural_comentarios ALTER COLUMN usuario_id DROP NOT NULL;
ALTER TABLE gestao_datas_rascunho ALTER COLUMN master_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION serializar_alteracoes_administrativas() RETURNS trigger AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(414442, 0);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS serializar_alteracoes_administrativas ON usuarios;
CREATE TRIGGER serializar_alteracoes_administrativas
  BEFORE DELETE OR UPDATE OF nivel_acesso, status_conta ON usuarios
  FOR EACH STATEMENT EXECUTE FUNCTION serializar_alteracoes_administrativas();

CREATE OR REPLACE FUNCTION proteger_ultimo_master_aprovado() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.nivel_acesso = OLD.nivel_acesso AND NEW.status_conta = OLD.status_conta THEN
      RETURN NEW;
    END IF;
  END IF;
  IF OLD.nivel_acesso = 'MASTER' AND OLD.status_conta = 'APROVADO' THEN
    IF NOT EXISTS (
      SELECT 1 FROM usuarios WHERE id <> OLD.id AND nivel_acesso = 'MASTER' AND status_conta = 'APROVADO'
    ) THEN
      RAISE EXCEPTION 'É necessário manter ao menos um MASTER aprovado.' USING ERRCODE = 'P4100';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS proteger_ultimo_master ON usuarios;
CREATE TRIGGER proteger_ultimo_master
  BEFORE DELETE OR UPDATE OF nivel_acesso, status_conta ON usuarios
  FOR EACH ROW EXECUTE FUNCTION proteger_ultimo_master_aprovado();
