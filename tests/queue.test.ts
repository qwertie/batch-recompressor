import { ChildProcess } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EncodeQueue } from '../server/queue.js';
import { DEFAULT_SETTINGS } from '../shared/types.js';
import type { MediaFileInfo } from '../shared/types.js';
import { file } from './helpers.js';

const temporaryFolders: string[] = [];

afterEach(async () => {
  for (const folder of temporaryFolders.splice(0)) {
    await rm(folder, { recursive: true, force: true });
  }
});

describe('EncodeQueue concurrency', () => {
  it('remuxes a metadata-oriented output after encoding unrotated frames', async () => {
    const { children, spawnProcess, queue, enqueue } = await createQueue();
    enqueue('portrait', {
      width: 1080, height: 1920, codedWidth: 1920, codedHeight: 1080, rotation: 90,
    }, { ...DEFAULT_SETTINGS, bakeRotation: false });

    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledOnce());
    expect(path.basename(children[0].outputPath)).toBe('unrotated.incomplete.portrait.mkv');
    children[0].emit('close', 0, null);

    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledTimes(2));
    const remuxArgs = spawnProcess.mock.calls[1][1];
    expect(remuxArgs).toContain('-display_rotation:v:0');
    expect(remuxArgs).toContain('90');
    expect(children[1].inputPath).toBe(children[0].outputPath);
    children[1].emit('close', 0, null);

    await vi.waitFor(() => expect(queue.getStates()[0].status).toBe('finished'));
    expect(existsSync(children[0].outputPath)).toBe(false);
    expect(existsSync(queue.getStates()[0].outputPath!)).toBe(true);
  });

  it('runs up to the configured number of FFmpeg processes', async () => {
    const { children, spawnProcess, queue, enqueue } = await createQueue(2);

    for (const name of ['a', 'b', 'c']) {
      enqueue(name);
    }

    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledTimes(2));
    expect(queue.getStates().filter(state => state.status === 'processing')).toHaveLength(2);
    expect(children.every(child =>
      path.basename(child.outputPath).startsWith('incomplete.')
      && path.extname(child.outputPath) === '.mkv')).toBe(true);

    children[0].emit('close', 0, null);
    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledTimes(3));
    expect(queue.getStates().filter(state => state.status === 'processing')).toHaveLength(2);

    children[1].emit('close', 0, null);
    children[2].emit('close', 0, null);
    await vi.waitFor(() =>
      expect(queue.getStates().every(state => state.status === 'finished')).toBe(true));
    expect(children.every(child => !existsSync(child.outputPath))).toBe(true);
    expect(queue.getStates().every(state =>
      state.outputPath && existsSync(state.outputPath))).toBe(true);
  });

  it('stops only the selected active process', async () => {
    const { children, spawnProcess, queue, enqueue } = await createQueue(2);
    for (const name of ['a', 'b']) {
      enqueue(name);
    }
    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledTimes(2));

    queue.unqueue('/in/a.mp4');
    const aChild = children.find(child => child.inputPath === '/in/a.mp4')!;
    const bChild = children.find(child => child.inputPath === '/in/b.mp4')!;
    expect(aChild.kill).toHaveBeenCalledTimes(1);
    expect(bChild.kill).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(queue.getStates().find(state => state.path === '/in/a.mp4')?.status)
        .toBe('notQueued');
    });
    expect(queue.getStates().find(state => state.path === '/in/b.mp4')?.status)
      .toBe('processing');
    bChild.emit('close', 0, null);
  });

  it('leaves an incomplete-prefixed file when FFmpeg fails', async () => {
    const { children, spawnProcess, queue, enqueue } = await createQueue();
    enqueue('a');

    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledOnce());
    const child = children[0];
    writeFileSync(child.outputPath, 'partial');
    child.emit('close', 1, null);

    await vi.waitFor(() => expect(queue.getStates()[0].status).toBe('error'));
    expect(path.basename(child.outputPath)).toBe('incomplete.a.mkv');
    expect(existsSync(child.outputPath)).toBe(true);
  });

  it('removes the incomplete-prefixed file when an active job is stopped', async () => {
    const { children, spawnProcess, queue, enqueue } = await createQueue();
    enqueue('a');

    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledOnce());
    const child = children[0];
    writeFileSync(child.outputPath, 'partial');
    queue.unqueue('/in/a.mp4');

    await vi.waitFor(() => expect(queue.getStates()[0].status).toBe('notQueued'));
    expect(existsSync(child.outputPath)).toBe(false);
  });
});

describe('Queue conversion measurements', () => {
  it('measures only the current run, excluding old completions and existing outputs', async () => {
    const { queue, children, outputFolder, enqueue, reportProgress, finish, setTime } = await createQueue();
    enqueue('old', { size: 1000 });
    await vi.waitFor(() => expect(children).toHaveLength(1));
    setTime(10_000);
    finish('old');
    await vi.waitFor(() => expect(queue.getStates()[0].status).toBe('finished'));
    expect(queue.getProgress()).toEqual({ elapsedMs: 10_000, processedBytes: 1000, remainingBytes: 0 });

    writeFileSync(path.join(outputFolder, 'skipped.mkv'), 'already converted');
    enqueue('skipped', { size: 1_000_000 });
    enqueue('current', { size: 200 });
    enqueue('next', { size: 300 });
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
    enqueue('first', { size: 100 });
    enqueue('second', { size: 300 });
    enqueue('waiting', { size: 100 });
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
    enqueue('retry', { size: 1000 });
    enqueue('other', { size: 1000 });
    await vi.waitFor(() => expect(children).toHaveLength(2));
    setTime(1000);
    reportProgress('retry', 0.4);
    reportProgress('other', 0.2);
    finish('retry', 1);
    await vi.waitFor(() => expect(queue.getStates()[0].status).toBe('error'));
    expect(queue.getProgress()).toEqual({ elapsedMs: 1000, processedBytes: 600, remainingBytes: 800 });

    enqueue('retry', { size: 1000 });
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

/** Creates the queue tests' filesystem, process doubles, and controllable monotonic clock. */
async function createQueue(maxConcurrent = 1) {
  let now = 0;
  const outputFolder = await mkdtemp(path.join(tmpdir(), 'batch-recompressor-'));
  temporaryFolders.push(outputFolder);
  const children: FakeProcess[] = [];
  const spawnProcess = vi.fn((_command: string, args: string[]) => {
    const child = new FakeProcess(args[args.indexOf('-i') + 1], args.at(-1)!);
    children.push(child);
    return child;
  });
  const queue = new EncodeQueue(spawnProcess, () => now);
  queue.setMaxConcurrent(maxConcurrent);
  return { queue, children, spawnProcess, outputFolder, enqueue, reportProgress, finish, setTime };

  function enqueue(name: string, info: Partial<MediaFileInfo> = {}, settings = DEFAULT_SETTINGS) {
    queue.enqueue({ info: file(`/in/${name}.mp4`, 2000, info), outputFolder, settings });
  }

  function reportProgress(name: string, progress: number) {
    getChild(name).stdout.emit('data', Buffer.from(`out_time_us=${progress * 60 * 1e6}\n`));
  }

  function finish(name: string, code = 0) {
    getChild(name).emit('close', code, null);
  }

  function setTime(value: number) {
    now = value;
  }

  function getChild(name: string) {
    return children.filter(child => child.inputPath === `/in/${name}.mp4`).at(-1)!;
  }
}

/** Simulates FFmpeg output and cancellation for queue tests without starting a process. */
class FakeProcess extends ChildProcess {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(readonly inputPath: string, readonly outputPath: string) {
    super();
  }
  kill = vi.fn(() => {
    queueMicrotask(() => this.emit('close', null, 'SIGKILL'));
    return true;
  });
  override emit(eventName: string | symbol, ...args: unknown[]): boolean {
    if (eventName === 'close' && args[0] === 0) {
      writeFileSync(this.outputPath, 'encoded');
    }
    return super.emit(eventName, ...args);
  }
}
