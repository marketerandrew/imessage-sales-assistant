CREATE TABLE users (
  org_id text NOT NULL CHECK (org_id ~ '[^[:space:]]'),
  rep_id text NOT NULL CHECK (rep_id ~ '[^[:space:]]'),
  line text NOT NULL CHECK (line ~ '[^[:space:]]'),
  sender text NOT NULL CHECK (sender ~ '[^[:space:]]'),
  reviewer_issuer text CHECK (reviewer_issuer ~ '[^[:space:]]'),
  reviewer_subject text CHECK (reviewer_subject ~ '[^[:space:]]'),
  close_user_id text NOT NULL CHECK (close_user_id ~ '[^[:space:]]'),
  close_sender text CHECK (close_sender ~ '[^[:space:]]'),
  smart_view_id text NOT NULL CHECK (smart_view_id ~ '[^[:space:]]'),
  timezone text NOT NULL CHECK (timezone ~ '[^[:space:]]'),
  alerts_opted_in boolean NOT NULL DEFAULT false,
  enrolled_at timestamptz NOT NULL,
  CHECK (line <> sender),
  CHECK ((reviewer_issuer IS NULL) = (reviewer_subject IS NULL)),
  PRIMARY KEY (org_id, rep_id)
);
