// Basic UI smoke tests (no end-to-end): render the app with a fake fetch,
// add a folder, and check that the tree and detail page respond.
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { App } from '../src/App.js';
import { ViewModel } from '../src/viewmodel.js';
import { file, image, fakeFetch } from './helpers.js';
import type { MediaFileInfo } from '../shared/types.js';

function makeVM(scanResult: MediaFileInfo[]) {
  return new ViewModel(fakeFetch(scanResult));
}

describe('App', () => {
  it('renders the root page with settings, rate-mode radios and Add folder', () => {
    render(<App vm={makeVM([])} />);
    expect(screen.getByText('Add folder')).toBeTruthy();
    expect(screen.getAllByText('All files').length).toBeGreaterThan(0); // tree node + page title
    expect(screen.getAllByText(/Compression ratio/).length).toBeGreaterThan(0);
    // These also appear inside tooltip bubbles, hence getAllByText
    expect(screen.getAllByText('Prefer target rate').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Prefer quality setting').length).toBeGreaterThan(0);
    expect(screen.getByText('Group by resolution')).toBeTruthy();
    expect(screen.getByText('Show directory tree')).toBeTruthy();
    expect(screen.getByLabelText('Files to process at once')).toHaveProperty('value', '1');
    expect(screen.getByText('Reset global settings')).toBeTruthy();
    const numericInputs =
      [...document.querySelectorAll<HTMLInputElement>('input[type="number"]')];
    expect(numericInputs.slice(3, 6).map(input => input.value)).toEqual(['', '', '']);
    const rangeInputs =
      [...document.querySelectorAll<HTMLInputElement>('input[type="range"]')];
    expect(rangeInputs.find(input => input.max === '10')?.value).toBe('8');
    expect(screen.getByText(/🖼 Images/)).toBeTruthy(); // file-type tree roots
    expect(screen.getByText(/🔊 Audio/)).toBeTruthy();
  });

  it('adds a folder and shows a density group in the tree', async () => {
    const vm = makeVM([file('/in/sub/a.mp4', 2000)]);
    render(<App vm={vm} />);
    fireEvent.change(screen.getByPlaceholderText('Folder to add…'), {
      target: { value: '/in' },
    });
    fireEvent.click(screen.getByText('Add folder'));
    const group = await screen.findByText('1920x1080 ~30fps ~0.96 b/s/px (1)');
    expect(group.querySelector('button[aria-label="Expand"]')).toBeTruthy();
    expect(screen.getAllByText('/in/sub/a.mp4').length).toBeGreaterThan(0);
    fireEvent.mouseEnter(screen.getByText(/^~.*MB$/).closest('[tabindex="0"]')!);
    expect(screen.getByText(/0\.32 b\/s\/px/)).toBeTruthy();
  });

  it('copies the planned FFmpeg command from the density cell', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const vm = makeVM([file('/in/a.mp4', 2000)]);
    await vm.addFolder('/in');
    vm.setOutputFolder('/out');
    render(<App vm={vm} />);

    const copyButton = screen.getByRole('button', {
      name: 'Copy planned FFmpeg command for /in/a.mp4',
    });
    fireEvent.click(copyButton);
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    fireEvent.mouseEnter(screen.getByText('0.96 b/s/px'));
    expect(screen.getByText('Planned FFmpeg command')).toBeTruthy();
    expect(copyButton.closest('span[tabindex="0"]')).toBeNull();
    expect(screen.getByText('0.96 b/s/px').parentElement?.getAttribute('tabindex')).toBe('0');
    expect(writeText.mock.calls[0][0]).toContain('ffmpeg -y -autorotate -i /in/a.mp4');
    expect(writeText.mock.calls[0][0]).toContain('/out/a.mkv');
  });

  it('shows compact root-relative paths directly below groups in flat mode', async () => {
    const vm = makeVM([file('C:\\A\\LongFolderName\\C\\D.mp4', 2000, {
      rootFolder: 'C:\\A\\LongFolderName',
    })]);
    render(<App vm={vm} />);
    await vm.addFolder('C:\\A\\LongFolderName');
    fireEvent.click(screen.getByLabelText('Show directory tree'));
    const group = await screen.findByText('1920x1080 ~30fps ~0.96 b/s/px (1)');
    fireEvent.click(group.querySelector('button[aria-label="Expand"]')!);
    await waitFor(() =>
      expect(screen.getByText(/LongFolderN\.\.\.\\C\\D\.mp4/)).toBeTruthy());
    expect(screen.queryByText(/📂 C:\\A\\LongFolderName/)).toBeNull();
  });

  it('Exclude button hides the file and lists it under Exclusions', async () => {
    const vm = makeVM([file('/in/a.mp4')]);
    render(<App vm={vm} />);
    await vm.addFolder('/in');
    const excludeBtn = await screen.findByText('Exclude');
    fireEvent.click(excludeBtn);
    await waitFor(() => expect(screen.getByText('Exclusions')).toBeTruthy());
    expect(vm.visibleFiles).toHaveLength(0);
    fireEvent.click(screen.getAllByText('Remove')[0]); // first Remove = exclusion entry
    await waitFor(() => expect(vm.visibleFiles).toHaveLength(1));
  });

  it('unchecking "Group by framerate" merges fps-differing groups', async () => {
    const vm = makeVM([file('/in/a.mp4', 2000, { fps: 30 }), file('/in/b.mp4', 2000, { fps: 60 })]);
    render(<App vm={vm} />);
    await vm.addFolder('/in');
    await waitFor(() => expect(vm.groups).toHaveLength(2));
    fireEvent.click(screen.getByLabelText(/Group by framerate/));
    await waitFor(() => expect(vm.groups).toHaveLength(1));
  });

  it('uses friendly names for inherited codec options', async () => {
    const vm = makeVM([file('/in/a.mp4')]);
    await vm.addFolder('/in');
    vm.select({ kind: 'group', key: vm.groups[0].key });
    render(<App vm={vm} />);
    expect(screen.getByRole('option', { name: 'AV1 (inherited)' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '(inherit: av1)' })).toBeNull();
  });

  it('counts an errored file as retryable in the Start button', async () => {
    const vm = makeVM([file('/in/error.mp4'), file('/in/finished.mp4')]);
    await vm.addFolder('/in');
    vm.applyJobUpdate({
      path: '/in/error.mp4', status: 'error', progress: 0, error: 'failed',
    });
    vm.applyJobUpdate({ path: '/in/finished.mp4', status: 'finished', progress: 1 });
    render(<App vm={vm} />);
    const errorStatus = screen.getByText('error: failed');
    expect(getComputedStyle(errorStatus).overflow).not.toBe('hidden');
    expect(getComputedStyle(errorStatus).height).not.toBe('28px');
    expect(screen.getByRole('button', { name: '▶ Start (1)' })).toBeTruthy();
  });

  it('shows Stop only when the current file page contains a processing file', async () => {
    const vm = makeVM([file('/in/a.mp4'), file('/in/b.mp4')]);
    await vm.addFolder('/in');
    vm.applyJobUpdate({ path: '/in/a.mp4', status: 'processing', progress: 0.5 });
    vm.select({ kind: 'file', path: '/in/b.mp4' });
    const { rerender } = render(<App vm={vm} />);
    expect(screen.queryByRole('button', { name: '■ Stop' })).toBeNull();

    vm.select({ kind: 'file', path: '/in/a.mp4' });
    rerender(<App vm={vm} />);
    expect(screen.getByRole('button', { name: '■ Stop' })).toBeTruthy();
  });

  it('makes the file-page title a Show in file manager link', async () => {
    const fetcher = fakeFetch([file('/in/a.mp4')]);
    const vm = new ViewModel(fetcher);
    await vm.addFolder('/in');
    vm.select({ kind: 'file', path: '/in/a.mp4' });
    render(<App vm={vm} />);
    const link = screen.getByTitle('Show in file manager');
    expect(link.textContent).toBe('/in/a.mp4');
    fireEvent.click(link);
    await waitFor(() => expect((fetcher as any).mock.calls.some(
      (c: any[]) => String(c[0]).includes('/api/reveal'))).toBe(true));
  });

  it('opens queue filenames and reveals completed outputs', async () => {
    const fetcher = fakeFetch([file('/in/a.mp4')]);
    const vm = new ViewModel(fetcher);
    await vm.addFolder('/in');
    vm.applyJobUpdate({
      path: '/in/a.mp4', status: 'finished', progress: 1,
      outputPath: 'C:\\out\\a.mkv', outputSize: 1000,
    });
    render(<App vm={vm} />);

    fireEvent.click(screen.getByTitle('/in/a.mp4'));
    fireEvent.click(screen.getByTitle('Show output in file manager'));
    await waitFor(() => {
      expect((fetcher as any).mock.calls.some(
        (c: any[]) => String(c[0]).includes('/api/open'))).toBe(true);
      expect((fetcher as any).mock.calls.some(
        (c: any[]) => String(c[0]).includes('/api/reveal'))).toBe(true);
    });
  });

  it('links existing outputs for not-queued and queued files', async () => {
    const fetcher = fakeFetch([file('/in/a.mp4'), file('/in/b.mp4')]);
    const vm = new ViewModel(fetcher);
    await vm.addFolder('/in');
    vm.existingOutputs.set('/in/a.mp4', {
      path: '/in/a.mp4', outputPath: 'C:\\out\\a.mkv', outputSize: 2 << 20,
    });
    vm.existingOutputs.set('/in/b.mp4', {
      path: '/in/b.mp4', outputPath: 'C:\\out\\b.mkv', outputSize: 3 << 20,
    });
    vm.applyJobUpdate({ path: '/in/b.mp4', status: 'enqueued', progress: 0 });
    render(<App vm={vm} />);

    expect(screen.getByText('Exists (2.0 MB)')).toBeTruthy();
    expect(screen.getByText('Exists (3.0 MB)')).toBeTruthy();
    const links = screen.getAllByTitle('Show existing output in file manager');
    fireEvent.click(links[0]);
    fireEvent.click(links[1]);
    await waitFor(() => expect((fetcher as any).mock.calls.filter(
      (c: any[]) => String(c[0]).includes('/api/reveal'))).toHaveLength(2));
  });

  it('contains the full fixed-layout table without paginating the selection', async () => {
    const files = Array.from({ length: 101 }, (_, index) =>
      file(`/in/file-${String(index).padStart(3, '0')}.mp4`));
    const vm = makeVM(files);
    await vm.addFolder('/in');
    render(<App vm={vm} />);

    const table = screen.getByTestId('file-table') as HTMLTableElement;
    expect(table.tBodies[0].rows).toHaveLength(101);
    expect(table.textContent).toContain('/in/file-000.mp4');
    expect(table.textContent).toContain('/in/file-100.mp4');
    expect(getComputedStyle(table).tableLayout).toBe('fixed');
    expect(getComputedStyle(screen.getByTestId('file-table-boundary')).contain)
      .toBe('layout paint');
    const firstRow = table.tBodies[0].rows[0];
    const pathCell = firstRow.querySelector<HTMLElement>('[data-path-cell]')!;
    expect(getComputedStyle(pathCell).whiteSpace).toBe('nowrap');
    expect(pathCell.querySelector('button')!.title).toBe('/in/file-000.mp4');
    const statusContent = firstRow.querySelector<HTMLElement>('[data-status-content]')!;
    expect(getComputedStyle(statusContent).height).not.toBe('28px');
    expect(statusContent.querySelector<HTMLElement>('[data-progress-slot]')!.style.visibility)
      .toBe('hidden');
    expect(screen.getByRole('button', { name: /Start \(101\)/ })).toBeTruthy();
    expect(screen.queryByLabelText('File table pages')).toBeNull();
  });

  it('Bug_2026_10_TableTooltipClippedByPaintBoundary', async () => {
    const vm = makeVM([file('/in/a.mp4')]);
    await vm.addFolder('/in');
    vm.setOutputFolder('/out');
    render(<App vm={vm} />);
    const boundary = screen.getByTestId('file-table-boundary');
    const densityCell = (screen.getByTestId('file-table') as HTMLTableElement)
      .tBodies[0].rows[0].cells[2];
    const commandTip = densityCell.querySelector<HTMLElement>('[tabindex="0"]')!;

    fireEvent.mouseEnter(commandTip);
    const bubble = screen.getByRole('tooltip');
    expect(bubble.textContent).toContain('Planned FFmpeg command');
    expect(boundary.contains(bubble)).toBe(false);
    expect(getComputedStyle(bubble).position).toBe('fixed');
    expect(bubble.style.visibility).toBe('visible');
    fireEvent.mouseLeave(commandTip);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('sorts the file table when clicking column headings', async () => {
    const vm = makeVM([
      file('/in/b.mp4', 3000),
      file('/in/a.mp4', 1000),
      file('/in/c.mp4', 2000),
    ]);
    await vm.addFolder('/in');
    render(<App vm={vm} />);

    fireEvent.click(screen.getByText('Size'));
    expect(getTableRowPaths()).toEqual(['/in/a.mp4', '/in/c.mp4', '/in/b.mp4']);

    fireEvent.click(screen.getByText('Size'));
    expect(getTableRowPaths()).toEqual(['/in/b.mp4', '/in/c.mp4', '/in/a.mp4']);

    fireEvent.click(screen.getByText('File'));
    expect(getTableRowPaths()).toEqual(['/in/a.mp4', '/in/b.mp4', '/in/c.mp4']);
  });

  it('sorts Target cleanly when mixing estimated sizes and quality-mode images', async () => {
    const vm = makeVM([
      image('/in/pic-high.jpg', 500_000),
      image('/in/pic-low.jpg', 500_000),
      file('/in/vid-big.mp4', 4000),
      file('/in/vid-small.mp4', 1000),
    ]);
    await vm.addFolder('/in');
    vm.setOverride('file', '/in/pic-low.jpg', 'quality', 50);
    render(<App vm={vm} />);

    fireEvent.click(screen.getByText('Target'));
    expect(getTableRowPaths()).toEqual([
      '/in/vid-small.mp4', '/in/vid-big.mp4', '/in/pic-low.jpg', '/in/pic-high.jpg',
    ]);

    fireEvent.click(screen.getByText('Target'));
    expect(getTableRowPaths()).toEqual([
      '/in/pic-high.jpg', '/in/pic-low.jpg', '/in/vid-big.mp4', '/in/vid-small.mp4',
    ]);
  });

  it('expands sidebar TreeList nodes, updates selection, and reflects live status', async () => {
    const vm = makeVM([file('/in/sub/a.mp4', 2000)]);
    await vm.addFolder('/in');
    render(<App vm={vm} />);

    const group = await screen.findByText('1920x1080 ~30fps ~0.96 b/s/px (1)');
    expect(screen.queryByText(/📁 sub/)).toBeNull();

    fireEvent.click(group.querySelector('button[aria-label="Expand"]')!);
    await waitFor(() => {
      expect(screen.getByText(/📂 \/in/)).toBeTruthy();
      expect(screen.getByText(/📁 sub/)).toBeTruthy();
      expect(screen.getByText(/🎞 a\.mp4/)).toBeTruthy();
    });

    fireEvent.click(screen.getByText(/📁 sub/));
    await waitFor(() => expect(screen.queryByText(/🎞 a\.mp4/)).toBeNull());
    fireEvent.click(screen.getByText(/📁 sub/));
    await waitFor(() => expect(screen.getByText(/🎞 a\.mp4/)).toBeTruthy());

    fireEvent.click(group);
    expect(vm.selection.kind).toBe('group');

    fireEvent.click(screen.getByText(/🎞 a\.mp4/));
    expect(vm.selection).toEqual({ kind: 'file', path: '/in/sub/a.mp4' });
    expect((screen.getByTestId('file-table') as HTMLTableElement).tBodies[0].rows[0].cells)
      .toHaveLength(5);

    act(() => {
      vm.applyJobUpdate({ path: '/in/sub/a.mp4', status: 'processing', progress: 0.42 });
    });
    await waitFor(() => {
      expect(screen.getByText(/🎞 a\.mp4 ▶/)).toBeTruthy();
      expect(screen.getByText('processing 42%')).toBeTruthy();
    });
  });

  it('virtualizes off-screen rows in large file tables when IntersectionObserver is present', async () => {
    const fakeIO = installFakeIntersectionObserver();
    try {
      const files = Array.from({ length: 200 }, (_, index) =>
        file(`/in/file-${String(index).padStart(3, '0')}.mp4`));
      const vm = makeVM(files);
      await vm.addFolder('/in');
      render(<App vm={vm} />);

      const table = screen.getByTestId('file-table') as HTMLTableElement;
      const beforeCount = table.tBodies[0].rows.length;
      expect(beforeCount).toBeGreaterThan(1);
      expect(beforeCount).toBeLessThan(200);
      const gapRow = [...table.tBodies[0].rows].find(row => row.cells.length === 0);
      expect(gapRow).toBeTruthy();
      expect(parseInt(gapRow!.style.height, 10)).toBeGreaterThan(0);

      const observerEntry = fakeIO.findObserverFor(gapRow!);
      expect(observerEntry).toBeTruthy();
      expect(observerEntry!.root?.contains(table)).toBe(true);
      act(() => {
        fakeIO.intersect(observerEntry!, gapRow!);
      });
      await waitFor(() =>
        expect(table.tBodies[0].rows.length).toBeGreaterThan(beforeCount));
    } finally {
      fakeIO.restore();
    }
  });
});

function getTableRowPaths(): (string | null)[] {
  const table = screen.getByTestId('file-table') as HTMLTableElement;
  return [...table.tBodies[0].rows].map(row => row.cells[0].textContent);
}

interface FakeObserverRecord {
  cb: IntersectionObserverCallback;
  observer: IntersectionObserver;
  root: Element | Document | null;
  targets: Element[];
}

/** Replaces `window.IntersectionObserver` with a controllable fake for virtualization tests. */
function installFakeIntersectionObserver() {
  const records: FakeObserverRecord[] = [];
  class FakeIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null;
    readonly rootMargin = '';
    readonly scrollMargin = '';
    readonly thresholds = [];
    private record: FakeObserverRecord;
    constructor(cb: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.root = options?.root ?? null;
      this.record = { cb, observer: this, root: this.root, targets: [] };
      records.push(this.record);
    }
    observe(target: Element) { this.record.targets.push(target); }
    unobserve(target: Element) {
      this.record.targets = this.record.targets.filter(t => t !== target);
    }
    disconnect() { this.record.targets = []; }
    takeRecords(): IntersectionObserverEntry[] { return []; }
  }
  const prevIO = window.IntersectionObserver;
  window.IntersectionObserver = FakeIntersectionObserver;
  return {
    findObserverFor(target: Element) {
      return records.find(r => r.targets.includes(target));
    },
    intersect(record: FakeObserverRecord, target: Element) {
      const emptyRect = new DOMRect();
      record.cb([{
        boundingClientRect: emptyRect,
        intersectionRatio: 1,
        intersectionRect: emptyRect,
        isIntersecting: true,
        rootBounds: emptyRect,
        target,
        time: 0,
      }], record.observer);
    },
    restore() {
      window.IntersectionObserver = prevIO;
    },
  };
}
