import { NextRequest, NextResponse } from 'next/server';
import { queryGenerationTask } from '../../../server/taskStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function resolveTaskId(request: NextRequest): Promise<string> {
  const queryTaskId = request.nextUrl.searchParams.get('taskId') || '';
  if (queryTaskId) return queryTaskId;

  const headerTaskId = request.headers.get('x-task-id') || '';
  if (headerTaskId) return headerTaskId;

  const body = await request.json().catch(() => null) as { taskId?: unknown } | null;
  return typeof body?.taskId === 'string' ? body.taskId : '';
}

export async function GET(request: NextRequest) {
  const taskId = await resolveTaskId(request);
  if (!taskId) {
    return NextResponse.json({
      success: false,
      code: 40000,
      message: 'Missing taskId',
      data: null,
    }, { status: 400 });
  }

  const task = queryGenerationTask(taskId);
  if (!task) {
    return NextResponse.json({
      success: false,
      code: 40401,
      message: 'Task not found or expired',
      data: { taskId, status: 'expired' },
    }, { status: 404 });
  }

  if (task.status === 'failed') {
    return NextResponse.json({
      success: true,
      code: 0,
      message: 'failed',
      data: {
        taskId: task.taskId,
        status: task.status,
        progress: task.progress,
        promptKey: task.promptKey || null,
        prompt: task.prompt || null,
        error: task.error,
        usages: task.usages || null,
        apiLog: task.apiLog || null,
      },
    });
  }

  return NextResponse.json({
    success: true,
    code: 0,
    message: task.status,
    data: {
      taskId: task.taskId,
      status: task.status,
      progress: task.progress,
      result: task.result || null,
      results: task.results || null,
      images: task.images || null,
      usages: task.usages || null,
      apiLog: task.apiLog || null,
      promptKey: task.promptKey || null,
      prompt: task.prompt || null,
    },
  });
}
