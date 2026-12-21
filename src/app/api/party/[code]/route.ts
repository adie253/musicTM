import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSession } from '@/lib/auth';
import { db, ensureDbInitialized } from '@/lib/db';
import { parties, partyQueue } from '@/lib/db/schema';
import { eq, asc, and } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    await ensureDbInitialized();
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { code } = await params;
    const normalized = code.trim().toUpperCase();
    const rows = await db.select().from(parties).where(eq(parties.id, normalized)).limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ error: 'Party not found or ended' }, { status: 404 });
    }

    const p = rows[0];
    let track = null;
    if (p.trackData) {
      try {
        track = JSON.parse(p.trackData);
      } catch {
        track = null;
      }
    }

    const qRows = await db
      .select()
      .from(partyQueue)
      .where(eq(partyQueue.partyId, normalized))
      .orderBy(asc(partyQueue.createdAt));

    const queue = qRows
      .map((row) => {
        try {
          return {
            id: row.id,
            track: JSON.parse(row.trackData),
            addedBy: row.addedBy,
            createdAt: row.createdAt,
          };
        } catch {
          return null;
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    return NextResponse.json({
      success: true,
      party: {
        code: p.id,
        name: p.name,
        hostUserId: p.hostUserId,
        hostName: p.hostName,
        isHost: p.hostUserId === session.userId,
        track,
        isPlaying: p.isPlaying === 1,
        positionSec: p.positionSec,
        updatedAt: p.updatedAt,
        serverTime: Date.now(),
        queue,
      },
    });
  } catch (error) {
    console.error('Fetch party error:', error);
    return NextResponse.json({ error: 'Failed to fetch party' }, { status: 500 });
  }
}

// Any party member can add a song to the party queue
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    await ensureDbInitialized();
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { code } = await params;
    const normalized = code.trim().toUpperCase();
    const rows = await db.select({ id: parties.id }).from(parties).where(eq(parties.id, normalized)).limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ error: 'Party not found' }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const track = body.track;
    if (!track || !track.id) {
      return NextResponse.json({ error: 'Track data required' }, { status: 400 });
    }

    // Avoid duplicate entry of the exact same track already in the queue
    const existing = await db
      .select({ id: partyQueue.id })
      .from(partyQueue)
      .where(and(eq(partyQueue.partyId, normalized), eq(partyQueue.trackId, track.id)))
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json({ success: true, message: 'Already in party queue' });
    }

    const itemId = crypto.randomUUID();
    await db.insert(partyQueue).values({
      id: itemId,
      partyId: normalized,
      trackId: track.id,
      trackData: JSON.stringify(track),
      addedBy: session.username,
      createdAt: Date.now(),
    });

    return NextResponse.json({ success: true, message: 'Added to party queue', id: itemId });
  } catch (error) {
    console.error('Add to party queue error:', error);
    return NextResponse.json({ error: 'Failed to add song to party queue' }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    await ensureDbInitialized();
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { code } = await params;
    const normalized = code.trim().toUpperCase();
    const rows = await db.select().from(parties).where(eq(parties.id, normalized)).limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ error: 'Party not found' }, { status: 404 });
    }

    if (rows[0].hostUserId !== session.userId) {
      return NextResponse.json({ error: 'Only the host can change or control party songs' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const now = Date.now();
    const updates: {
      trackId?: string | null;
      trackData?: string | null;
      isPlaying?: number;
      positionSec?: number;
      updatedAt: number;
    } = { updatedAt: now };

    if ('track' in body) {
      updates.trackId = body.track?.id || null;
      updates.trackData = body.track ? JSON.stringify(body.track) : null;
    }
    if (typeof body.isPlaying === 'boolean') {
      updates.isPlaying = body.isPlaying ? 1 : 0;
    }
    if (typeof body.positionSec === 'number' && !isNaN(body.positionSec)) {
      updates.positionSec = Math.max(0, Math.floor(body.positionSec));
    }

    await db.update(parties).set(updates).where(eq(parties.id, normalized));

    return NextResponse.json({ success: true, updatedAt: now });
  } catch (error) {
    console.error('Update party error:', error);
    return NextResponse.json({ error: 'Failed to update party' }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    await ensureDbInitialized();
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { code } = await params;
    const normalized = code.trim().toUpperCase();
    const { searchParams } = new URL(req.url);
    const queueItemId = searchParams.get('queueItemId');

    const rows = await db.select().from(parties).where(eq(parties.id, normalized)).limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ success: true });
    }

    if (rows[0].hostUserId !== session.userId) {
      return NextResponse.json({ error: 'Only the host can modify or end the party' }, { status: 403 });
    }

    if (queueItemId) {
      await db
        .delete(partyQueue)
        .where(and(eq(partyQueue.partyId, normalized), eq(partyQueue.id, queueItemId)));
      return NextResponse.json({ success: true });
    }

    await db.delete(partyQueue).where(eq(partyQueue.partyId, normalized));
    await db.delete(parties).where(eq(parties.id, normalized));
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete party error:', error);
    return NextResponse.json({ error: 'Failed to end party' }, { status: 500 });
  }
}
