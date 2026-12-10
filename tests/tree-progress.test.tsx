import { describe, it, expect } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { App } from '../src/App.js';
import { ViewModel } from '../src/viewmodel.js';
import { file, fakeFetch } from './helpers.js';

describe('All files queue progress', () => {
  it('shows compact bars and a two-line tooltip, updates live, and disappears when done', async () => {
    const files = ['a', 'b', 'c', 'current', 'next'].map(name =>
      file(`/in/${name}.mp4`, 2000, { size: 10 * (1 << 20) }));
    const vm = new ViewModel(fakeFetch(files));
    await vm.addFolder('/in');
    render(<App vm={vm} />);
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0);

    act(() => {
      for (const f of files.slice(0, 3)) {
        vm.applyJobUpdate({ path: f.path, status: 'finished', progress: 1 });
      }
      vm.applyJobUpdate({ path: files[3].path, status: 'processing', progress: 0.35 });
      vm.applyJobUpdate({ path: files[4].path, status: 'enqueued', progress: 0 });
    });

    const total = screen.getByRole('progressbar', { name: 'Files converted' });
    const current = screen.getByRole('progressbar', { name: 'Current file progress' });
    expect(screen.getAllByRole('progressbar')).toHaveLength(2);
    expect(total.getAttribute('aria-valuenow')).toBe('3');
    expect(total.getAttribute('aria-valuemax')).toBe('5');
    expect(current.getAttribute('aria-valuenow')).toBe('35');
    expect((total.firstElementChild as HTMLElement).style.transform).toBe('scaleX(0.6)');
    expect((current.firstElementChild as HTMLElement).style.transform).toBe('scaleX(0.35)');
    expect(getComputedStyle(total).height).toBe('7px');
    expect(getComputedStyle(current).height).toBe('7px');
    expect(getComputedStyle(total.parentElement!).gap).toBe('1px');
    expect(total.parentElement?.title).toBe(
      '3/5 files converted\nCurrent file: 35% of current.mp4 (10.0 MB)',
    );

    act(() => {
      vm.select({ kind: 'file', path: files[3].path });
    });
    fireEvent.click(current);
    expect(vm.selection).toEqual({ kind: 'root' });
    act(() => {
      vm.applyJobUpdate({ path: files[3].path, status: 'processing', progress: 0.72 });
    });
    expect(current.getAttribute('aria-valuenow')).toBe('72');
    expect(total.parentElement?.title).toContain('Current file: 72% of current.mp4');

    act(() => {
      vm.applyJobUpdate({ path: files[3].path, status: 'finished', progress: 1 });
      vm.applyJobUpdate({ path: files[4].path, status: 'finished', progress: 1 });
    });
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0);
  });

  it('counts all visible files, excludes errors from converted, and handles waiting and cancellation', async () => {
    const files = ['done', 'error', 'idle', 'waiting', 'excluded'].map(name => file(`/in/${name}.mp4`));
    const vm = new ViewModel(fakeFetch(files));
    await vm.addFolder('/in');
    await act(async () => {
      vm.exclude(files[4].path);
    });
    vm.applyJobUpdate({ path: files[0].path, status: 'finished', progress: 1 });
    vm.applyJobUpdate({ path: files[1].path, status: 'error', progress: 0.5, error: 'failed' });
    vm.applyJobUpdate({ path: files[3].path, status: 'enqueued', progress: 0 });
    vm.applyJobUpdate({ path: files[4].path, status: 'finished', progress: 1 });
    vm.applyJobUpdate({ path: '/old/job.mp4', status: 'processing', progress: 0.5 });
    render(<App vm={vm} />);

    const total = screen.getByRole('progressbar', { name: 'Files converted' });
    const current = screen.getByRole('progressbar', { name: 'Current file progress' });
    expect(total.getAttribute('aria-valuenow')).toBe('1');
    expect(total.getAttribute('aria-valuemax')).toBe('4');
    expect(current.getAttribute('aria-valuenow')).toBe('0');
    expect(total.parentElement?.title).toBe('1/4 files converted\nCurrent file: waiting to start');

    act(() => {
      vm.applyJobUpdate({ path: files[3].path, status: 'notQueued', progress: 0 });
    });
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0);
  });

  it('lists concurrent files in the tooltip and switches to the next active file', async () => {
    const files = [
      file('C:\\in\\first.mp4', 2000, { rootFolder: 'C:\\in', size: 1 << 30 }),
      file('C:\\in\\second.mp4', 2000, { rootFolder: 'C:\\in', size: 20 * (1 << 20) }),
    ];
    const vm = new ViewModel(fakeFetch(files));
    await vm.addFolder('C:\\in');
    vm.applyJobUpdate({ path: files[0].path, status: 'processing', progress: 0.2 });
    vm.applyJobUpdate({ path: files[1].path, status: 'processing', progress: 0.6 });
    render(<App vm={vm} />);

    const current = screen.getByRole('progressbar', { name: 'Current file progress' });
    expect(current.getAttribute('aria-valuenow')).toBe('20');
    expect(current.parentElement?.title).toBe(
      '0/2 files converted\nCurrent file: 20% of first.mp4 (1.00 GB)'
      + '\nCurrent file: 60% of second.mp4 (20.0 MB)',
    );

    act(() => {
      vm.applyJobUpdate({ path: files[0].path, status: 'finished', progress: 1 });
    });
    expect(current.getAttribute('aria-valuenow')).toBe('60');
    expect(current.parentElement?.title).toBe(
      '1/2 files converted\nCurrent file: 60% of second.mp4 (20.0 MB)',
    );
  });
});
