-- migrate:up
DROP INDEX IF EXISTS idx_issue_comment_issue;
CREATE INDEX idx_issue_comment_issue_covering
  ON issue_comment (issue_id)
  INCLUDE (user_id, created_at);

DROP INDEX IF EXISTS idx_pr_review_pull_request;
CREATE INDEX idx_pr_review_pr_covering
  ON pull_request_review (pull_request_id)
  INCLUDE (user_id, submitted_at)
  WHERE submitted_at IS NOT NULL
    AND NOT (body = '' AND state = 'COMMENTED');

CREATE INDEX idx_pr_comment_pr_covering
  ON pull_request_comment (pull_request_id)
  INCLUDE (user_id, created_at);

-- migrate:down
DROP INDEX IF EXISTS idx_pr_comment_pr_covering;

DROP INDEX IF EXISTS idx_pr_review_pr_covering;
CREATE INDEX idx_pr_review_pull_request
  ON pull_request_review (pull_request_id);

DROP INDEX IF EXISTS idx_issue_comment_issue_covering;
CREATE INDEX idx_issue_comment_issue
  ON issue_comment (issue_id);
