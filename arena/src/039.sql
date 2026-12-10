ALTER TABLE operator_login DROP CONSTRAINT operator_login_username_check;
ALTER TABLE operator_login ADD CHECK (length(username) BETWEEN 1 AND 128 AND btrim(username)=username);
CREATE UNIQUE INDEX operator_single_login ON operator_login ((true));
