CREATE TABLE IF NOT EXISTS gestao_datas_programacao (
  rascunho_id INTEGER NOT NULL REFERENCES gestao_datas_rascunho(id) ON DELETE CASCADE,
  data DATE NOT NULL,
  inicio TIME NOT NULL,
  termino TIME NOT NULL,
  termina_no_dia_seguinte BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (rascunho_id, data),
  CHECK (
    CASE WHEN termina_no_dia_seguinte THEN termino < inicio ELSE termino > inicio END
  )
);

CREATE TABLE IF NOT EXISTS eventos_programacao (
  evento_id INTEGER NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
  data DATE NOT NULL,
  inicio TIME NOT NULL,
  termino TIME NOT NULL,
  termina_no_dia_seguinte BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (evento_id, data),
  CHECK (
    CASE WHEN termina_no_dia_seguinte THEN termino < inicio ELSE termino > inicio END
  )
);
