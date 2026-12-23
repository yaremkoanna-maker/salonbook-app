const EMBEDDING_DIMENSIONS = 768;

const UPSERT_SQL = `
  INSERT INTO record_embeddings (record_id, content, embedding)
  VALUES ($1, $2, $3::vector)
  ON CONFLICT (record_id) DO UPDATE
  SET content = EXCLUDED.content, embedding = EXCLUDED.embedding
`;

function serializeEmbedding(embedding) {
  if (
    !Array.isArray(embedding) ||
    embedding.length !== EMBEDDING_DIMENSIONS ||
    embedding.some((value) => typeof value !== "number" || !Number.isFinite(value))
  ) {
    throw new TypeError(
      `Embedding must contain ${EMBEDDING_DIMENSIONS} finite numbers.`,
    );
  }
  return `[${embedding.join(",")}]`;
}

function validateRecord(recordId, content) {
  if (typeof recordId !== "string" || !recordId.trim()) {
    throw new TypeError("recordId must be a non-empty string.");
  }
  if (typeof content !== "string" || !content.trim()) {
    throw new TypeError("content must be a non-empty string.");
  }
}

class VectorStore {
  constructor(pool) {
    this.pool = pool;
  }

  async upsert(recordId, content, embedding) {
    validateRecord(recordId, content);
    return this.pool.query(UPSERT_SQL, [
      recordId,
      content,
      serializeEmbedding(embedding),
    ]);
  }

  async delete(recordId) {
    if (typeof recordId !== "string" || !recordId.trim()) {
      throw new TypeError("recordId must be a non-empty string.");
    }
    return this.pool.query(
      "DELETE FROM record_embeddings WHERE record_id = $1",
      [recordId],
    );
  }

  async search(queryEmbedding, k = 3) {
    if (!Number.isInteger(k) || k < 1 || k > 20) {
      throw new RangeError("k must be an integer from 1 to 20.");
    }

    const vector = serializeEmbedding(queryEmbedding);
    const result = await this.pool.query(
      `SELECT record_id, content, embedding <=> $1::vector AS distance
       FROM record_embeddings
       ORDER BY embedding <=> $1::vector
       LIMIT $2`,
      [vector, k],
    );

    return result.rows.map((row) => ({
      recordId: row.record_id,
      content: row.content,
      distance: Number(row.distance),
    }));
  }

  async replaceAll(records) {
    if (!Array.isArray(records)) {
      throw new TypeError("records must be an array.");
    }

    const serializedRecords = records.map((record) => {
      validateRecord(record.recordId, record.content);
      return {
        recordId: record.recordId,
        content: record.content,
        embedding: serializeEmbedding(record.embedding),
      };
    });

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM record_embeddings");
      for (const record of serializedRecords) {
        await client.query(UPSERT_SQL, [
          record.recordId,
          record.content,
          record.embedding,
        ]);
      }
      await client.query("COMMIT");
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Не вдалося скасувати переіндексацію PostgreSQL:", rollbackError);
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = { VectorStore, serializeEmbedding };
