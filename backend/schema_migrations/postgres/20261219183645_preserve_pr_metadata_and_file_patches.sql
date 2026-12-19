-- migrate:up
-- NULL distinguishes historical data from a sync that observed no labels.
ALTER TABLE issue
    ADD COLUMN author_association text,
    ADD COLUMN labels_collected_at timestamptz;

CREATE TABLE issue_label (
    issue_id bigint NOT NULL REFERENCES issue(issue_id) ON DELETE CASCADE,
    gh_label_id bigint NOT NULL,
    name text NOT NULL,
    color text,
    PRIMARY KEY (issue_id, gh_label_id)
);

-- NULL means collection was not tracked.
ALTER TABLE pull_request
    ADD COLUMN head_sha text,
    ADD COLUMN base_sha text,
    ADD COLUMN merged_by_user_id bigint REFERENCES "user"(user_id),
    ADD COLUMN file_collection_status text
        CHECK (file_collection_status IN ('complete', 'partial')),
    ADD COLUMN patch_collection_status text
        CHECK (patch_collection_status IN ('complete', 'partial', 'unavailable')),
    ADD COLUMN patches_collected_at timestamptz;

-- Keep user_id as the existing effective attribution, including its fallback.
ALTER TABLE pull_request_commit
    ADD COLUMN author_user_id bigint REFERENCES "user"(user_id),
    ADD COLUMN committer_user_id bigint REFERENCES "user"(user_id),
    ADD COLUMN authored_at timestamptz,
    ADD COLUMN parent_count smallint CHECK (parent_count >= 0);

ALTER TABLE pull_request_file ADD COLUMN blob_sha text;

CREATE TABLE pull_request_file_patch (
    pull_request_file_id bigint PRIMARY KEY
        REFERENCES pull_request_file(pull_request_file_id) ON DELETE CASCADE,
    patch text NOT NULL
);

-- Keep the server default on PostgreSQL builds without LZ4 support.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_settings
        WHERE name = 'default_toast_compression' AND 'lz4' = ANY(enumvals)
    ) THEN
        ALTER TABLE pull_request_file_patch ALTER COLUMN patch SET COMPRESSION lz4;
    END IF;
END;
$$;

-- migrate:down
DROP TABLE pull_request_file_patch;
ALTER TABLE pull_request_file DROP COLUMN blob_sha;

ALTER TABLE pull_request_commit
    DROP COLUMN author_user_id,
    DROP COLUMN committer_user_id,
    DROP COLUMN authored_at,
    DROP COLUMN parent_count;

ALTER TABLE pull_request
    DROP COLUMN head_sha,
    DROP COLUMN base_sha,
    DROP COLUMN merged_by_user_id,
    DROP COLUMN file_collection_status,
    DROP COLUMN patch_collection_status,
    DROP COLUMN patches_collected_at;

DROP TABLE issue_label;
ALTER TABLE issue
    DROP COLUMN author_association,
    DROP COLUMN labels_collected_at;
