// pg-pool can resolve end() as soon as idle clients leave its list. The
// remove event follows the actual socket close. Wait for both before sending
// SIGINT to the local postmaster, including pools with multiple idle clients.
async function closePool(pool) {
  let remaining=pool.totalCount;
  if (!remaining) return pool.end();
  const closed=Promise.withResolvers();
  const removed=()=>{ if (--remaining===0) closed.resolve(); };
  pool.on('remove',removed);
  try {
    await pool.end();
    await closed.promise;
  } finally {
    pool.off('remove',removed);
  }
}

// On Windows a PostgreSQL child can inherit the postmaster's log pipes and keep
// the local Node process alive after embedded-postgres has stopped its server.
export async function stopLocalDatabase(database,...pools) {
  await Promise.all(pools.filter(Boolean).map(closePool));
  const child=database.process;
  await database.stop();
  if (process.platform==='win32' && child) {
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr?.destroy();
  }
}
