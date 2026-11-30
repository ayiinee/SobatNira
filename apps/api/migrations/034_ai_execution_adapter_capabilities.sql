ALTER TABLE sobatnira.ai_execution_events DROP CONSTRAINT ai_execution_events_capability_check;
ALTER TABLE sobatnira.ai_execution_events ADD CONSTRAINT ai_execution_events_capability_check
  CHECK (capability IN ('capture','ocr','ocr_upstream','ocr_fixture','paddle','gemini','clarification','review',
    'whatsapp_notice','fcm','owner_query','analytics','report','report_notice','openrouter','owner_openrouter',
    'openclaw_help','langflow'));

ALTER TABLE sobatnira.ai_business_outbox DROP CONSTRAINT ai_execution_events_capability_check;
ALTER TABLE sobatnira.ai_business_outbox ADD CONSTRAINT ai_execution_events_capability_check
  CHECK (capability IN ('capture','ocr','ocr_upstream','ocr_fixture','paddle','gemini','clarification','review',
    'whatsapp_notice','fcm','owner_query','analytics','report','report_notice','openrouter','owner_openrouter',
    'openclaw_help','langflow'));
