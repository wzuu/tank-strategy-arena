ALTER TABLE strategy_files
  ADD COLUMN editor_kind text CHECK(editor_kind IN ('player','ai','system')),
  ADD COLUMN editor_model text;
