import { NextRequest, NextResponse } from 'next/server';
import { buildPromptPreview } from '../../../../server/taskStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 提示词预览：按当前选项拼装服务端最终提示词（不生成、不需要图片/Key），
 * 供前端可编辑预览面板调用，确保预览内容与实际下发一致。
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { prompt } = buildPromptPreview(body);
    return NextResponse.json({ success: true, code: 0, message: 'ok', data: { prompt } });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, code: 40000, message, data: null }, { status: 400 });
  }
}
