import { sqliteTable, text, integer, blob } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('user'),
  createdAt: integer('created_at').notNull(),
});

export const tracks = sqliteTable('tracks', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  artist: text('artist').notNull().default('Unknown Artist'),
  album: text('album'),
  duration: integer('duration').notNull().default(0), // in seconds
  filePath: text('file_path').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull().default('audio/mpeg'),
  fileSize: integer('file_size').notNull(),
  visibility: text('visibility', { enum: ['private', 'public'] }).notNull().default('public'),
  audioData: blob('audio_data', { mode: 'buffer' }),
  createdAt: integer('created_at').notNull(),
});

export const playlists = sqliteTable('playlists', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  visibility: text('visibility', { enum: ['private', 'public'] }).notNull().default('private'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const playlistTracks = sqliteTable('playlist_tracks', {
  id: text('id').primaryKey(),
  playlistId: text('playlist_id').notNull().references(() => playlists.id, { onDelete: 'cascade' }),
  trackId: text('track_id').notNull(),
  trackData: text('track_data'), // JSON stringified metadata for online & vault songs
  orderIndex: integer('order_index').notNull().default(0),
  addedAt: integer('added_at').notNull(),
});

export const favorites = sqliteTable('favorites', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  trackId: text('track_id').notNull(),
  trackData: text('track_data'), // JSON stringified metadata for online & vault songs
  createdAt: integer('created_at').notNull(),
});

export const parties = sqliteTable('parties', {
  id: text('id').primaryKey(), // 6-char room code
  hostUserId: text('host_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  hostName: text('host_name').notNull(),
  name: text('name').notNull(),
  trackId: text('track_id'),
  trackData: text('track_data'),
  isPlaying: integer('is_playing').notNull().default(0),
  positionSec: integer('position_sec').notNull().default(0),
  updatedAt: integer('updated_at').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const partyQueue = sqliteTable('party_queue', {
  id: text('id').primaryKey(),
  partyId: text('party_id').notNull().references(() => parties.id, { onDelete: 'cascade' }),
  trackId: text('track_id').notNull(),
  trackData: text('track_data').notNull(),
  addedBy: text('added_by').notNull(),
  createdAt: integer('created_at').notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Track = typeof tracks.$inferSelect;
export type NewTrack = typeof tracks.$inferInsert;
export type Playlist = typeof playlists.$inferSelect;
export type NewPlaylist = typeof playlists.$inferInsert;
export type PlaylistTrack = typeof playlistTracks.$inferSelect;
export type Favorite = typeof favorites.$inferSelect;
export type NewFavorite = typeof favorites.$inferInsert;
