import { spawn, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { EventEmitter } from 'node:events';
import type { EncodeSettings, JobState, MediaFileInfo, QueueProgress } from '../shared/types.js';
import { outputPathFor } from '../shared/paths.js';
import { ffmpegArgs, outputExt, rotationMetadataArgs } from '../shared/encode.js';

export interface Job {
  info: MediaFileInfo;
  outputFolder: string;
  settings: EncodeSettings;
  overwrite?: boolean;
}

type SpawnProcess = (
  command: string,
  args: string[],
  options: { stdio: ['ignore', 'pipe', 'pipe'] },
) => ChildProcess;

/**
 * Concurrent encode queue, limited by maxConcurrent. Emits 'update' with a
 * JobState on every change.
 */
export class EncodeQueue extends EventEmitter {
  private jobs = new Map<string, { job: Job; state: JobState }>();
  private pending: string[] = [];
  private current = new Map<string, ChildProcess | null>();
  private cancelRequests = new Map<string, boolean>();
  private maxConcurrent = 1;
  private elapsedMs = 0;
  private processedBytes = 0;
  private convertingSince: number | undefined;
  private converting = new Map<string, { size: number; progress: number }>();

  /** @param now Returns monotonic milliseconds so tests can control conversion time. */
  constructor(
    private spawnProcess: SpawnProcess = spawn,
    private now: () => number = () => performance.now(),
  ) {
    super();
  }

  setMaxConcurrent(value: number): void {
    this.maxConcurrent = Math.min(8, Math.max(1, Math.round(value) || 1));
    this.pump();
  }

  getStates(): JobState[] {
    return [...this.jobs.values()].map(j => j.state);
  }

  /** Gets conversion effort for this queue run, excluding earlier runs and skipped outputs. */
  getProgress(): QueueProgress {
    let remainingBytes = 0;
    for (const { job, state } of this.jobs.values()) {
      if (state.status === 'enqueued' || state.status === 'processing') {
        remainingBytes += job.info.size * (1 - state.progress);
      }
    }
    return {
      elapsedMs: this.elapsedMs + (this.convertingSince === undefined ? 0 : this.now() - this.convertingSince),
      processedBytes: this.processedBytes,
      remainingBytes,
    };
  }

  enqueue(job: Job): void {
    const key = job.info.path;
    const existing = this.jobs.get(key);
    if (existing && (existing.state.status === 'enqueued' || existing.state.status === 'processing'))
      return;
    if (this.current.size === 0 && this.pending.length === 0) {
      this.elapsedMs = 0;
      this.processedBytes = 0;
    }
    const state: JobState = { path: key, status: 'enqueued', progress: 0 };
    this.jobs.set(key, { job, state });
    this.pending.push(key);
    this.emit('update', state);
    this.pump();
  }

  /** Remove from the queue; kills ffmpeg if this job is currently processing. */
  unqueue(filePath: string, deletePartial = true): void {
    const entry = this.jobs.get(filePath);
    if (!entry) return;
    this.pending = this.pending.filter(p => p !== filePath);
    if (this.current.has(filePath)) {
      this.cancelRequests.set(filePath, deletePartial);
      this.current.get(filePath)?.kill('SIGKILL');
      // pump() continues in run(), including if cancellation arrived before spawn.
    } else if (entry.state.status === 'enqueued') {
      entry.state.status = 'notQueued';
      entry.state.progress = 0;
      this.emit('update', entry.state);
    }
  }

  /** Forget non-processing records. Source and output files are untouched. */
  clear(paths: string[]): void {
    for (const filePath of paths) {
      if (this.current.has(filePath)) continue;
      this.pending = this.pending.filter(p => p !== filePath);
      this.jobs.delete(filePath);
    }
  }

  private pump(): void {
    while (this.current.size < this.maxConcurrent) {
      const next = this.pending.shift();
      if (next === undefined) return;
      const entry = this.jobs.get(next)!;
      this.current.set(next, null); // claim the slot before any awaits
      void this.run(entry.job, entry.state);
    }
  }

  private async run(job: Job, state: JobState): Promise<void> {
    const f = job.info;
    let outputStarted = false;
    let incompletePath: string | undefined;
    let rotationSourcePath: string | undefined;
    state.status = 'processing';
    state.progress = 0;
    this.emit('update', state);
    try {
      const outPath = outputPathFor(
        f.path, f.rootFolder, job.outputFolder, outputExt(f.kind, job.settings));
      if (!job.overwrite) {
        // Skip work that's already done: existing non-empty output counts as finished.
        const existing = await fs.stat(outPath).catch(() => null);
        if (existing && existing.size > 0) {
          state.outputPath = outPath;
          state.status = 'finished';
          state.progress = 1;
          state.outputSize = existing.size;
          this.current.delete(f.path);
          this.emit('update', state);
          this.pump();
          return;
        }
      }
      if (this.cancelRequests.has(f.path)) throw new Error('cancelled');
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      if (this.cancelRequests.has(f.path)) throw new Error('cancelled');
      incompletePath = path.join(path.dirname(outPath), `incomplete.${path.basename(outPath)}`);
      state.outputPath = incompletePath;
      const preserveRotation = f.kind === 'video'
        && !job.settings.bakeRotation && Boolean(f.rotation);
      rotationSourcePath = preserveRotation
        ? path.join(path.dirname(outPath), `unrotated.incomplete.${path.basename(outPath)}`)
        : undefined;
      const runFfmpeg = (args: string[], reportProgress: boolean) => new Promise<void>((resolve, reject) => {
        const proc = this.spawnProcess('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
        if (!outputStarted) {
          this.beginConversion(f);
        }
        outputStarted = true;
        this.current.set(f.path, proc);
        let stderrTail = '';
        proc.stderr!.on('data', (d: Buffer) => {
          stderrTail = (stderrTail + d.toString()).slice(-2000);
        });
        proc.stdout!.on('data', (d: Buffer) => {
          if (!reportProgress) return;
          // -progress pipe:1 emits key=value lines including out_time_us
          const m = /out_time_us=(\d+)/.exec(d.toString());
          if (m && f.duration > 0) {
            this.updateProgress(state, Number(m[1]) / 1e6 / f.duration);
            this.emit('update', state);
          }
        });
        proc.on('error', reject);
        proc.on('close', (code, signal) => {
          if (signal) reject(new Error('cancelled'));
          else if (code === 0) resolve();
          else reject(new Error(`ffmpeg exited with code ${code}: ${stderrTail.split('\n').slice(-4).join(' ')}`));
        });
      });
      await runFfmpeg(ffmpegArgs(
        f, rotationSourcePath ?? incompletePath, job.settings), true);
      if (rotationSourcePath) {
        if (this.cancelRequests.has(f.path)) throw new Error('cancelled');
        await runFfmpeg(rotationMetadataArgs(f, rotationSourcePath, incompletePath), false);
        await fs.rm(rotationSourcePath, { force: true });
        rotationSourcePath = undefined;
      }
      if (job.overwrite) await fs.rm(outPath, { force: true });
      await fs.rename(incompletePath, outPath);
      state.outputPath = outPath;
      state.status = 'finished';
      this.updateProgress(state, 1);
      try { state.outputSize = (await fs.stat(outPath)).size; } catch { /* ignore */ }
    } catch (err: any) {
      if (err.message === 'cancelled') {
        state.status = 'notQueued';
        state.progress = 0;
        if (outputStarted && this.cancelRequests.get(f.path) !== false) {
          if (incompletePath) await fs.rm(incompletePath, { force: true }).catch(() => {});
          if (rotationSourcePath)
            await fs.rm(rotationSourcePath, { force: true }).catch(() => {});
        } else if (rotationSourcePath) {
          state.outputPath = rotationSourcePath;
        }
      } else {
        state.status = 'error';
        state.error = String(err.message ?? err);
        if (rotationSourcePath) state.outputPath = rotationSourcePath;
      }
    }
    this.cancelRequests.delete(f.path);
    this.finishConversion(f.path);
    this.current.delete(f.path);
    this.emit('update', state);
    this.pump();
  }

  /** Starts counting wall time when FFmpeg actually runs, after checking for existing outputs. */
  private beginConversion(file: MediaFileInfo): void {
    this.convertingSince ??= this.now();
    this.converting.set(file.path, { size: file.size, progress: 0 });
  }

  /** Accumulates input-equivalent work without counting repeated progress reports twice. */
  private updateProgress(state: JobState, progress: number): void {
    state.progress = Math.max(state.progress, Math.min(1, progress));
    const measured = this.converting.get(state.path);
    if (measured) {
      this.processedBytes += measured.size * (state.progress - measured.progress);
      measured.progress = state.progress;
    }
  }

  /** Stops the wall clock only when the last overlapping conversion ends. */
  private finishConversion(filePath: string): void {
    this.converting.delete(filePath);
    if (this.converting.size === 0 && this.convertingSince !== undefined) {
      this.elapsedMs += this.now() - this.convertingSince;
      this.convertingSince = undefined;
    }
  }
}
