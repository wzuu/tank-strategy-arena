-- Keep a saved version immutable even when the player submits an earlier version again.
ALTER TABLE tanks ADD COLUMN active_strategy_id uuid;
ALTER TABLE tanks ADD FOREIGN KEY (active_strategy_id,id) REFERENCES strategies(id,tank_id);

CREATE TABLE strategy_submissions (
  user_id uuid NOT NULL REFERENCES profiles(id),
  request_id uuid NOT NULL,
  tank_id uuid NOT NULL,
  strategy_id uuid NOT NULL,
  PRIMARY KEY (user_id,request_id),
  FOREIGN KEY (tank_id,user_id) REFERENCES tanks(id,owner_id),
  FOREIGN KEY (strategy_id,tank_id) REFERENCES strategies(id,tank_id)
);

-- Shared replay frames live on the match. Private decisions belong to the participating slot.
ALTER TABLE entries ADD COLUMN decision_review jsonb;

-- Only a player actively copying the new prompt can enable publishing on this credential.
ALTER TABLE ai_api_keys ADD COLUMN can_submit boolean NOT NULL DEFAULT false;
