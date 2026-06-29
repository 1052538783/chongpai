import { NextRequest, NextResponse } from 'next/server';
import { clearRecords, deleteRecord, listRecords, saveRecord, type SaveRecordInput } from '../../../server/generationRecordStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const limitParam = Number(request.nextUrl.searchParams.get('limit') || '');
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? limitParam : undefined;
  try {
    const records = await listRecords(limit);
    return NextResponse.json({ success: true, code: 0, message: 'ok', data: { records } });
  } catch (error) {
    return NextResponse.json({ success: false, code: 50000, message: error instanceof Error ? error.message : String(error), data: null }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({})) as SaveRecordInput;
    const meta = await saveRecord(body);
    return NextResponse.json({ success: true, code: 0, message: 'saved', data: { record: meta } });
  } catch (error) {
    return NextResponse.json({ success: false, code: 50000, message: error instanceof Error ? error.message : String(error), data: null }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id') || '';
  try {
    if (id) await deleteRecord(id);
    else await clearRecords();
    return NextResponse.json({ success: true, code: 0, message: 'deleted', data: null });
  } catch (error) {
    return NextResponse.json({ success: false, code: 50000, message: error instanceof Error ? error.message : String(error), data: null }, { status: 500 });
  }
}
