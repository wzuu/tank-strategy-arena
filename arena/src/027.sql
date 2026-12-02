CREATE TABLE password_logins (
  user_id uuid PRIMARY KEY REFERENCES profiles(id),
  username text NOT NULL,
  password_hash text NOT NULL
);
CREATE UNIQUE INDEX password_login_name ON password_logins(lower(username));
ALTER TABLE login_attempts ADD COLUMN bind_session text;
