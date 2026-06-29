import { NextRequest, NextResponse } from 'next/server';
import { submitGenerationTask } from '../../../server/taskStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function errorResponse(code: number, message: string, data: Record<string, unknown> = {}, status = 400) {
  return NextResponse.json({ success: false, code, message, data }, { status });
}

function mapSubmitError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('API_KEY_MISSING')) return { code: 40100, message: 'API Key missing', data: { reason: 'apiKey is required for production calls' }, status: 401 };
  if (message.includes('INVALID_IMAGE_FILE:')) return { code: 40001, message: 'Invalid image file', data: { reason: message.split('INVALID_IMAGE_FILE:')[1] || 'Invalid image file' }, status: 400 };
  if (message.includes('UNSUPPORTED_RESOLUTION')) return { code: 40002, message: 'Unsupported resolution', data: { reason: 'resolution is not in allowed options' }, status: 400 };
  if (message.includes('RESOLUTION_ASPECT_RATIO_MISMATCH')) return { code: 40002, message: 'Unsupported resolution', data: { reason: 'resolution does not match aspectRatio' }, status: 400 };
  if (message.includes('TASK_TYPE_PROMPT_NOT_FOUND')) return { code: 40000, message: 'Task type prompt not found', data: { reason: 'No prompt file configured for taskType' }, status: 400 };
  return { code: 50000, message: 'Internal server error', data: { reason: message }, status: 500 };
}

async function parseMultipartRequest(request: NextRequest) {
  const formData = await request.formData();
  const body: Record<string, unknown> = {};
  for (const [key, value] of formData.entries()) {
    if (value instanceof File) continue;
    body[key] = value;
  }

  const image = formData.get('image');
  if (image instanceof File) {
    const buffer = Buffer.from(await image.arrayBuffer());
    body.images = {
      ecommerce: [{
        id: image.name || 'upload-image',
        base64: buffer.toString('base64'),
        mimeType: image.type || 'image/png',
        thumbnail: '',
      }],
    };
  }

  return body;
}

async function parseRequestBody(request: NextRequest) {
  const contentType = request.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) return parseMultipartRequest(request);
  return request.json().catch(() => ({}));
}

export async function POST(request: NextRequest) {
  try {
    const body = await parseRequestBody(request);
    const task = submitGenerationTask(body);
    return NextResponse.json({
      success: true,
      code: 0,
      message: 'task submitted',
      data: {
        taskId: task.taskId,
        status: task.status,
        queryUrl: `/task/query?taskId=${encodeURIComponent(task.taskId)}`,
      },
    });
  } catch (error) {
    const mapped = mapSubmitError(error);
    return errorResponse(mapped.code, mapped.message, mapped.data, mapped.status);
  }
}
