CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS record_embeddings (
  record_id text PRIMARY KEY,
  content text NOT NULL,
  embedding vector(768) NOT NULL
);
