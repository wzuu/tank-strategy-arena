ALTER TABLE video_exports DROP CONSTRAINT video_exports_kind_check;
ALTER TABLE video_exports ADD CHECK (kind IN ('ranked','practice','polar'));
