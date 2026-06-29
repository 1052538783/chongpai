import { NextRequest, NextResponse } from 'next/server';
import { readRecordImage } from '../../../../server/generationRecordStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const { buffer, mimeType } = await readRecordImage(id);
    return new NextResponse(Uint8Array.from(buffer).buffer, {
      headers: {
        'Content-Type': mimeType,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ code: 1, message, data: null }, { status: message.includes('INVALID') ? 400 : 404 });
  }
}
