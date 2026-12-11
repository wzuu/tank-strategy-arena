ALTER TABLE tanks DROP CONSTRAINT tanks_skin_check,
  ADD CONSTRAINT tanks_skin_check CHECK (skin IN (
    'dawn','frost','forge','white-patrol','aurora','icebreaker','driller','prism','rescue','buoy','falcon','hammer','observatory'
  ));
