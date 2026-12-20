-- migrate:up
-- One slot per manual attempt. Reserve before calling the provider; a null
-- run means the call hasn't finished or the process was interrupted.
CREATE TABLE pull_request_classification (
    pull_request_id bigint NOT NULL REFERENCES pull_request(pull_request_id) ON DELETE CASCADE,
    attempt integer NOT NULL CHECK (attempt > 0),
    input_hash text NOT NULL,
    version text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    definition jsonb NOT NULL,
    run jsonb,
    PRIMARY KEY (pull_request_id, attempt)
);

-- migrate:down
DROP TABLE pull_request_classification;
