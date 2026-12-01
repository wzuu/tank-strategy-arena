// On Windows a PostgreSQL child can inherit the postmaster's log pipes and keep
// the local Node process alive after embedded-postgres has stopped its server.
export async function stopLocalDatabase(database) {
  const child=database.process;
  await database.stop();
  if (process.platform==='win32' && child) {
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr?.destroy();
  }
}
