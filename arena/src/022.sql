-- Rename only names originally assigned by the legacy importer.
DO $$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT f.id,f.owner_id FROM strategy_files f
    WHERE NOT f.deleted AND (
      EXISTS (SELECT FROM legacy_strategy_imports a WHERE a.file_id=f.id AND a.name=f.name)
      OR EXISTS (SELECT FROM tanks t WHERE t.id=f.id AND left(t.name,30)||'战术'=f.name)
    ) ORDER BY f.owner_id,f.modified_at,f.id
  LOOP
    UPDATE strategy_files SET name=(
      SELECT '策略'||n FROM generate_series(1,51) AS n
      WHERE NOT EXISTS (SELECT FROM strategy_files other WHERE other.owner_id=item.owner_id
        AND NOT other.deleted AND other.name='策略'||n)
      ORDER BY n LIMIT 1
    ) WHERE id=item.id;
  END LOOP;
END $$;
