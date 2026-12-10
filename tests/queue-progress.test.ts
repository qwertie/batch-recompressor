import { ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EncodeQueue } from '../server/queue.js';
import { DEFAULT_SETTINGS } from '../shared/types.js';
import { file } from './helpers.js';

const temporaryFolders: string[] = [];

afterEach(async () => {
  for (const folder of temporaryFolders.splice(0)) {
    await rm(folder, { recursive: true, force: true });
  }
});

describe('Queue conversion measurements', () => {
  it('measures only the current run, excluding old completions and existing outputs', async () => {
    const { queue, children, outputFolder, enqueue, reportProgress, finish, setTime } = await createQueue();
    enqueue('old', 1000);
    await vi.waitFor(() => expect(children).toHaveLength(1));
    setTime(10_000);
    finish('old');
    await vi.waitFor(() => expect(queue.getStates()[0].status).toBe('finished'));
    expect(queue.getProgress()).toEqual({ elapsedMs: 10_000, processedBytes: 1000, remainingBytes: 0 });

    writeFileSync(path.join(outputFolder, 'skipped.mkv'), 'already converted');
    enqueue('skipped', 1_000_000);
    enqueue('current', 200);
    enqueue('next', 300);
    await vi.waitFor(() => expect(children).toHaveLength(2));
    expect(queue.getProgress()).toEqual({ elapsedMs: 0, processedBytes: 0, remainingBytes: 500 });

    setTime(15_000);
    reportProgress('current', 0.5);
    expect(queue.getProgress()).toEqual({ elapsedMs: 5000, processedBytes: 100, remainingBytes: 400 });
    finish('current');
    await vi.waitFor(() => expect(children).toHaveLength(3));
    setTime(20_000);
    reportProgress('next', 0.5);
    expect(queue.getProgress()).toEqual({ elapsedMs: 10_000, processedBytes: 350, remainingBytes: 150 });
    finish('next');
    await vi.waitFor(() => expect(queue.getStates().every(job => job.status === 'finished')).toBe(true));
    setTime(30_000);
    expect(queue.getProgress()).toEqual({ elapsedMs: 10_000, processedBytes: 500, remainingBytes: 0 });
  });

  it('counts overlapping conversions once in elapsed time and weights progress by source bytes', async () => {
    const { queue, children, enqueue, reportProgress, finish, setTime } = await createQueue(2);
    enqueue('first', 100);
    enqueue('second', 300);
    enqueue('waiting', 100);
    await vi.waitFor(() => expect(children).toHaveLength(2));
    setTime(10_000);
    reportProgress('first', 0.5);
    reportProgress('second', 0.25);
    expect(queue.getProgress()).toEqual({ elapsedMs: 10_000, processedBytes: 125, remainingBytes: 375 });

    finish('first');
    await vi.waitFor(() => expect(children).toHaveLength(3));
    setTime(20_000);
    finish('second');
    await vi.waitFor(() => expect(queue.getStates()[1].status).toBe('finished'));
    expect(queue.getProgress()).toEqual({ elapsedMs: 20_000, processedBytes: 400, remainingBytes: 100 });
    setTime(30_000);
    finish('waiting');
    await vi.waitFor(() => expect(queue.getStates().every(job => job.status === 'finished')).toBe(true));
    expect(queue.getProgress()).toEqual({ elapsedMs: 30_000, processedBytes: 500, remainingBytes: 0 });
  });

  it('retains failed and retried work but excludes cancelled input from remaining bytes', async () => {
    const { queue, children, enqueue, reportProgress, finish, setTime } = await createQueue(2);
    enqueue('retry', 1000);
    enqueue('other', 1000);
    await vi.waitFor(() => expect(children).toHaveLength(2));
    setTime(1000);
    reportProgress('retry', 0.4);
    reportProgress('other', 0.2);
    finish('retry', 1);
    await vi.waitFor(() => expect(queue.getStates()[0].status).toBe('error'));
    expect(queue.getProgress()).toEqual({ elapsedMs: 1000, processedBytes: 600, remainingBytes: 800 });

    enqueue('retry', 1000);
    await vi.waitFor(() => expect(children).toHaveLength(3));
    setTime(2000);
    reportProgress('retry', 0.1);
    reportProgress('retry', 0.1);
    expect(queue.getProgress()).toEqual({ elapsedMs: 2000, processedBytes: 700, remainingBytes: 1700 });
    queue.unqueue('/in/retry.mp4');
    await vi.waitFor(() => expect(queue.getStates()[0].status).toBe('notQueued'));
    queue.clear(['/in/retry.mp4']);
    expect(queue.getProgress()).toEqual({ elapsedMs: 2000, processedBytes: 700, remainingBytes: 800 });
    setTime(3000);
    finish('other');
    await vi.waitFor(() => expect(queue.getStates()[0].status).toBe('finished'));
    expect(queue.getProgress()).toEqual({ elapsedMs: 3000, processedBytes: 1500, remainingBytes: 0 });
  });
});

/** Runs queue logic with real filesystem operations and controllable, unspawned processes. */
async function createQueue(maxConcurrent = 1) {
  let now = 0;
  const outputFolder = await mkdtemp(path.join(tmpdir(), 'batch-recompressor-progress-'));
  temporaryFolders.push(outputFolder);
  const children: ChildProcess[] = [];
  const childrenByPath = new Map<string, ChildProcess>();
  const queue = new EncodeQueue((_command, args) => {
    const child = new ChildProcess();
    Object.defineProperties(child, {
      stdout: { value: new PassThrough() },
      stderr: { value: new PassThrough() },
    });
    child.on('close', code => {
      if (code === 0) {
        writeFileSync(args.at(-1)!, 'encoded');
      }
    });
    vi.spyOn(child, 'kill').mockImplementation(() => {
      queueMicrotask(() => child.emit('close', null, 'SIGKILL'));
      return true;
    });
    children.push(child);
    childrenByPath.set(args[args.indexOf('-i') + 1], child);
    return child;
  }, () => now);
  queue.setMaxConcurrent(maxConcurrent);
  return { queue, children, outputFolder, enqueue, reportProgress, finish, setTime };

  function enqueue(name: string, size: number) {
    queue.enqueue({ info: file(`/in/${name}.mp4`, 2000, { size }), outputFolder, settings: DEFAULT_SETTINGS });
  }

  function reportProgress(name: string, progress: number) {
    childrenByPath.get(`/in/${name}.mp4`)!.stdout!.emit(
      'data', Buffer.from(`out_time_us=${progress * 60 * 1e6}\n`));
  }

  function finish(name: string, code = 0) {
    childrenByPath.get(`/in/${name}.mp4`)!.emit('close', code, null);
  }

  function setTime(value: number) {
    now = value;
  }
}
