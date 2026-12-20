import { expect, test } from "vitest";
import { createSqlClient } from "../../repository/sqlClient.ts";
import { getCleanTestDatabase } from "../../testUtils/testDatabase.ts";
import { getEvidencePreview } from "./evidence.ts";

test("preview isolates merged PRs and distinguishes missing patches from budget and policy omissions", async () => {
  const sql = createSqlClient(await getCleanTestDatabase());
  try {
    await sql.unsafe(`
      INSERT INTO repository (repository_id, org, name) VALUES (1,'org','one'),(2,'org','two');
      INSERT INTO "user" (user_id, gh_user_id, gh_login) VALUES (1,1,'author');
      INSERT INTO issue (issue_id,repository_id,user_id,gh_issue_id,title,body,state,created_at,updated_at,issue_type_id)
        VALUES (1,1,1,42,'Example',repeat('a',20001),'closed',now(),now(),2),
          (2,2,1,42,'Other',NULL,'closed',now(),now(),2),
          (3,1,1,43,'Unmerged',NULL,'closed',now(),now(),2);
      INSERT INTO pull_request (pull_request_id,issue_id,merged_at,changed_files,source_branch,target_branch,
        comment_count,review_comment_count,commit_count,additions,deletions,file_collection_status,patch_collection_status)
        VALUES (1,1,now(),6,'branch','main',0,0,1,6,0,'complete','partial'),
          (2,2,now(),1,'branch','main',0,0,1,1,0,NULL,NULL),
          (3,3,NULL,0,'branch','main',0,0,1,0,0,NULL,NULL);
      INSERT INTO pull_request_file (pull_request_file_id,pull_request_id,filename,status,additions,deletions,changes)
        VALUES (1,1,'a.test.ts','added',1,0,1),
          (2,1,'z.ts','added',2,0,2),
          (3,1,'missing.ts','added',1,0,1),
          (4,1,'package-lock.json','modified',1,0,1),
          (5,1,'moved.ts','renamed',0,0,0),
          (6,1,'README.md','added',1,0,1);
      INSERT INTO pull_request_file_patch (pull_request_file_id,patch)
        VALUES (1,'+too big'),(2,repeat('é',99999)),(4,'+x'),(6,'+y');
    `);
    const preview = await getEvidencePreview(sql, 1, 42);
    expect(preview).toMatchObject({
      title: "Example",
      descriptionTruncated: true,
      patchStatus: "partial",
      patchBytes: 200000,
    });
    expect(preview?.description).toHaveLength(20000);
    expect(preview?.changedFiles.map((f) => [f.path, f.selection, f.patch?.length])).toEqual([
      ["missing.ts", "missing", undefined],
      ["moved.ts", "no_changes", undefined],
      ["z.ts", "included", 99999],
      ["a.test.ts", "budget", undefined],
      ["README.md", "included", 2],
      ["package-lock.json", "generated", undefined],
    ]);
    expect(await getEvidencePreview(sql, 2, 42)).toMatchObject({
      title: "Other",
      description: null,
      patchStatus: null,
      fileStatus: null,
      changedFiles: [],
    });
    expect(await getEvidencePreview(sql, 1, 43)).toBeNull();
    expect(await getEvidencePreview(sql, 3, 42)).toBeNull();
  } finally {
    await sql.end();
  }
});
