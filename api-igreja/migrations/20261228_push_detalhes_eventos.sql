-- Jobs antigos continuam usando a mensagem genérica; código antigo continua compatível.
ALTER TABLE push_jobs
  ADD COLUMN IF NOT EXISTS notification_title TEXT,
  ADD COLUMN IF NOT EXISTS notification_body TEXT;
