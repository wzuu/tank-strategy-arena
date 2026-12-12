-- Existing teams keep their five independent tank strategies until opted in.
ALTER TABLE frontline_teams ADD COLUMN command_file_id uuid,
  ADD FOREIGN KEY(command_file_id,owner_id) REFERENCES frontline_files(id,owner_id);
