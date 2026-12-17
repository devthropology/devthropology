-- migrate:up

INSERT INTO issue_type (issue_type_id, name)
VALUES (8, 'pull_request_not_found');

-- migrate:down

-- The issue foreign key intentionally blocks rollback while tombstones exist.
DELETE FROM issue_type
WHERE issue_type_id = 8 AND name = 'pull_request_not_found';
