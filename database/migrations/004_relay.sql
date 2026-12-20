-- The update log doubles as a transactional outbox. Catch-up never depends on delivery.
ALTER TABLE document_updates ADD COLUMN announced boolean NOT NULL DEFAULT true;
CREATE INDEX document_updates_unannounced ON document_updates(id) WHERE NOT announced;
