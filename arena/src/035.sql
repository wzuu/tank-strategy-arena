ALTER TABLE polar_accounts ADD COLUMN rename_cards integer NOT NULL DEFAULT 0 CHECK (rename_cards >= 0);
ALTER TABLE profiles ADD COLUMN name_chosen boolean NOT NULL DEFAULT false;
ALTER TABLE tanks ADD COLUMN name_chosen boolean NOT NULL DEFAULT true;
ALTER TABLE polar_tanks ADD COLUMN name_chosen boolean NOT NULL DEFAULT true;
-- The old automatic submission path derived names from the account nickname.
-- Its rows were not marked, so retain free first naming for these possible defaults.
UPDATE tanks t SET name_chosen=false FROM profiles p WHERE t.owner_id=p.id AND
  (t.name=p.nickname OR (left(t.name,length(p.nickname)+1)=p.nickname||'-' AND substring(t.name from length(p.nickname)+2) ~ '^[0-9]+$'));
UPDATE polar_tanks t SET name_chosen=false FROM tanks old WHERE old.id=t.id AND NOT old.name_chosen;

CREATE TABLE cdk_redemptions (
  user_id uuid NOT NULL REFERENCES profiles,
  code_digest text NOT NULL,
  reward text NOT NULL CHECK (reward IN ('coins','rename-card')),
  quantity integer NOT NULL CHECK (quantity>0),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,code_digest)
);
CREATE TABLE rename_requests (
  user_id uuid NOT NULL REFERENCES profiles, request_id uuid NOT NULL,
  target text NOT NULL CHECK (target IN ('nickname','ranked','polar')), target_id uuid NOT NULL, chosen_name text NOT NULL,
  PRIMARY KEY(user_id,request_id)
);
