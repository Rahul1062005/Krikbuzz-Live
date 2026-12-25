import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from '../config.js';
import { closePool, pool } from './pool.js';
import { ensureAdminUser } from './repositories.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export async function runMigrations(): Promise<void> {
  const schemaPath = join(__dirname, 'schema.sql');
  const sql = await readFile(schemaPath, 'utf8');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);

    // Ensure the always-live demo match exists so fresh installs work immediately.
    await client.query(
      `INSERT INTO matches (
         id, title, team_a, team_b, overs_per_innings,
         status, cycle, current_innings, batting_team, bowling_team, last_seq
       )
       VALUES ($1, $2, $3, $4, $5, 'live', 1, 1, $3, $4, 0)
       ON CONFLICT (id) DO NOTHING`,
      [config.DEMO_MATCH_ID, 'Mumbai Mavericks vs Bengaluru Blasters', 'Mumbai Mavericks', 'Bengaluru Blasters', 5],
    );

    // Seed configured admin account idempotently.
    await ensureAdminUser(client, {
      email: config.ADMIN_EMAIL,
      password: config.ADMIN_PASSWORD,
      name: config.ADMIN_NAME,
    });

    await client.query('COMMIT');
    console.log('[db] Schema migrations applied, demo match and admin user ensured.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  runMigrations()
    .then(async () => {
      await closePool();
    })
    .catch(async (err) => {
      console.error('[db] Migration failed:', err);
      await closePool();
      process.exit(1);
    });
}
