import {
  classifierVersion,
  type ClassificationRun,
} from "../../../shared/models/prClassification.ts";
import type { SqlClient } from "../../repository/sqlClient.ts";

export class ClassificationRepository {
  constructor(private readonly sql: SqlClient) {}

  async history(repositoryId: number, number: number) {
    return this.sql<
      {
        pull_request_id: string;
        attempt: number | null;
        input_hash: string | null;
        run: unknown;
        recent: boolean | null;
      }[]
    >`
      SELECT p.pull_request_id, c.attempt, c.input_hash, c.run,
        c.created_at > now() - interval '2 minutes' AS recent
      FROM issue i JOIN pull_request p ON p.issue_id = i.issue_id
      LEFT JOIN pull_request_classification c ON c.pull_request_id = p.pull_request_id
      WHERE i.repository_id = ${repositoryId} AND i.gh_issue_id = ${number}
        AND i.issue_type_id = 2 AND p.merged_at IS NOT NULL
      ORDER BY c.attempt DESC
    `;
  }

  // The primary key arbitrates concurrent submissions without holding a
  // transaction open during the paid request.
  async reserve(id: string, attempt: number, inputHash: string, definition: object) {
    const rows = await this.sql`
      INSERT INTO pull_request_classification
        (pull_request_id, attempt, input_hash, version, definition)
      VALUES (${id}, ${attempt}, ${inputHash}, ${classifierVersion}, ${JSON.stringify(definition)}::text::jsonb)
      ON CONFLICT DO NOTHING RETURNING attempt
    `;
    return rows.length > 0;
  }

  async finish(id: string, attempt: number, run: ClassificationRun) {
    const rows = await this.sql`
      UPDATE pull_request_classification SET run = ${this.sql.json(run)}
      WHERE pull_request_id = ${id} AND attempt = ${attempt} AND run IS NULL
      RETURNING attempt
    `;
    if (!rows.length) throw new Error("Classification attempt not found");
  }
}
