-- Operators are told on WhatsApp when the admin validates their note.
ALTER TABLE whatsapp_notices DROP CONSTRAINT whatsapp_notices_kind_check;
ALTER TABLE whatsapp_notices ADD CONSTRAINT whatsapp_notices_kind_check
  CHECK (kind IN ('OCR_RESULT','ADMIN_RETURNED','ADMIN_VALIDATED'));
