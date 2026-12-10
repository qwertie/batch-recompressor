import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewModel } from '../src/viewmodel.js';
import type { QueueProgress } from '../shared/types.js';
import { fakeFetch } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

describe('Queue measurement synchronization', () => {
  it('hydrates the current run measurements on page reload', async () => {
    const snapshot = await (await fakeFetch()('/api/state')).json();
    const queueProgress = { elapsedMs: 120_000, processedBytes: 200, remainingBytes: 800 };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      JSON.stringify({ ...snapshot, queueProgress }), { status: 200 },
    ));
    const vm = new ViewModel(fetcher);
    await vm.loadState();
    expect(vm.queueProgress).toEqual(queueProgress);
  });

  it('receives measurement heartbeats independently of file progress and closes the connection', () => {
    let listener: EventListener | undefined;
    const close = vi.fn();
    class FakeEventSource {
      onmessage: ((event: MessageEvent) => void) | null = null;
      close = close;
      addEventListener(type: string, callback: EventListener) {
        expect(type).toBe('queue-progress');
        listener = callback;
      }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    const vm = new ViewModel(fakeFetch());
    const disconnect = vm.connectEvents();
    const queueProgress: QueueProgress = { elapsedMs: 1000, processedBytes: 0, remainingBytes: 400 };
    expect(listener).toBeDefined();
    listener!(new MessageEvent('queue-progress', { data: JSON.stringify(queueProgress) }));
    expect(vm.queueProgress).toEqual(queueProgress);
    disconnect();
    expect(close).toHaveBeenCalledOnce();
  });
});
