import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { db, ensureDbInitialized } from '@/lib/db';
import { parties } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

export async function POST(req: NextRequest) {
  try {
    await ensureDbInitialized();
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const name = (body.name || `${session.username}'s Party`).trim().slice(0, 60);
    const track = body.track || null;
    const isPlaying = Boolean(body.isPlaying);
    const positionSec = Math.max(0, Math.floor(Number(body.positionSec) || 0));

    let code = generateRoomCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await db.select({ id: parties.id }).from(parties).where(eq(parties.id, code)).limit(1);
      if (existing.length === 0) break;
      code = generateRoomCode();
    }

    const now = Date.now();
    await db.insert(parties).values({
      id: code,
      hostUserId: session.userId,
      hostName: session.username,
      name,
      trackId: track?.id || null,
      trackData: track ? JSON.stringify(track) : null,
      isPlaying: isPlaying ? 1 : 0,
      positionSec,
      updatedAt: now,
      createdAt: now,
    });

    return NextResponse.json({
      success: true,
      party: {
        code,
        name,
        hostUserId: session.userId,
        hostName: session.username,
        isHost: true,
        track,
        isPlaying,
        positionSec,
        updatedAt: now,
        serverTime: now,
      },
    });
  } catch (error) {
    console.error('Create party error:', error);
    return NextResponse.json({ error: 'Failed to create party' }, { status: 500 });
  }
}
