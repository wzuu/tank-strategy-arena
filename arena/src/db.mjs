import pg from 'pg';
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 8,
  connectionTimeoutMillis: 4000,
  statement_timeout: 8000
});
pool.on('error', () => console.error('database_idle_connection_error'));
export async function transaction(db, work) {
  const client = await db.connect();
  try{return await inTransaction(client,work);}
  finally{client.release();}
}
export async function inTransaction(client,work){
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
