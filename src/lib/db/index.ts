import fs from 'fs';
import path from 'path';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import * as schema from './schema';

// Determine database connection URL
const isCloudUrl =
  process.env.DATABASE_URL?.startsWith('libsql://') ||
  process.env.DATABASE_URL?.startsWith('https://');

let dbUrl = process.env.DATABASE_URL;

if (!dbUrl) {
  // Local fallback: use /tmp in serverless or ./data in local development
  const baseDir = process.env.VERCEL
    ? '/tmp'
    : path.resolve(process.cwd(), 'data');

  try {
    if (!fs.existsSync(baseDir)) {
      fs.mkdirSync(baseDir, { recursive: true });
    }
  } catch {
    // Ignore read-only errors in serverless
  }

  dbUrl = `file:${path.join(baseDir, 'vault.db').replace(/\\/g, '/')}`;
}

export const client = createClient({
  url: dbUrl,
  authToken: process.env.DATABASE_AUTH_TOKEN,
});

export const db = drizzle(client, { schema });

// Auto-initialize SQLite tables if not present
let initialized = false;
export async function ensureDbInitialized() {
  if (initialized) return;

  await client.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT,
      role TEXT NOT NULL DEFAULT 'user',
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      artist TEXT NOT NULL DEFAULT 'Unknown Artist',
      album TEXT,
      duration INTEGER NOT NULL DEFAULT 0,
      file_path TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
      file_size INTEGER NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'public',
      audio_data BLOB,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT,
      visibility TEXT NOT NULL DEFAULT 'private',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS playlist_tracks (
      id TEXT PRIMARY KEY,
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      track_id TEXT NOT NULL,
      track_data TEXT,
      order_index INTEGER NOT NULL DEFAULT 0,
      added_at INTEGER NOT NULL
    );
  `);

  // Migrate legacy playlist_tracks that had FK on tracks(id) or lacked track_data
  try {
    const schemaRes = await client.execute(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='playlist_tracks'"
    );
    const tableSql = String(schemaRes.rows[0]?.sql || '');
    if (tableSql && (!tableSql.includes('track_data') || /REFERENCES\s+tracks/i.test(tableSql))) {
      await client.execute(`
        CREATE TABLE IF NOT EXISTS playlist_tracks_new (
          id TEXT PRIMARY KEY,
          playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
          track_id TEXT NOT NULL,
          track_data TEXT,
          order_index INTEGER NOT NULL DEFAULT 0,
          added_at INTEGER NOT NULL
        );
      `);
      await client.execute(`
        INSERT INTO playlist_tracks_new (id, playlist_id, track_id, order_index, added_at)
        SELECT id, playlist_id, track_id, order_index, added_at FROM playlist_tracks;
      `);
      await client.execute(`DROP TABLE playlist_tracks;`);
      await client.execute(`ALTER TABLE playlist_tracks_new RENAME TO playlist_tracks;`);
    }
  } catch (err) {
    console.warn('playlist_tracks migration skipped:', err);
  }

  await client.execute(`
    CREATE TABLE IF NOT EXISTS favorites (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      track_id TEXT NOT NULL,
      track_data TEXT,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS parties (
      id TEXT PRIMARY KEY,
      host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      host_name TEXT NOT NULL,
      name TEXT NOT NULL,
      track_id TEXT,
      track_data TEXT,
      is_playing INTEGER NOT NULL DEFAULT 0,
      position_sec INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS party_queue (
      id TEXT PRIMARY KEY,
      party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
      track_id TEXT NOT NULL,
      track_data TEXT NOT NULL,
      added_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  initialized = true;
}
