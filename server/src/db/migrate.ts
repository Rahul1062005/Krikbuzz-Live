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

    // Ensure the always-live demo matches exist so fresh installs work immediately.
    const seededMatches = [
      {
        id: config.DEMO_MATCH_ID,
        title: 'Mumbai Mavericks vs Bengaluru Blasters',
        teamA: 'Mumbai Mavericks',
        teamB: 'Bengaluru Blasters',
        overs: 5,
      },
      {
        id: 'csk-kkr',
        title: 'Chennai Super Strikers vs Kolkata Knights',
        teamA: 'Chennai Super Strikers',
        teamB: 'Kolkata Knights',
        overs: 5,
      },
      {
        id: 'dc-rr',
        title: 'Delhi Capitals XI vs Rajasthan Royals XI',
        teamA: 'Delhi Capitals XI',
        teamB: 'Rajasthan Royals XI',
        overs: 5,
      },
    ];

    for (const m of seededMatches) {
      await client.query(
        `INSERT INTO matches (
           id, title, team_a, team_b, overs_per_innings,
           status, cycle, current_innings, batting_team, bowling_team, last_seq
         )
         VALUES ($1, $2, $3, $4, $5, 'live', 1, 1, $3, $4, 0)
         ON CONFLICT (id) DO NOTHING`,
        [m.id, m.title, m.teamA, m.teamB, m.overs],
      );
    }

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
