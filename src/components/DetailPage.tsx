import { forwardRef, useMemo, useState } from 'react';
import { observer } from 'mobx-react-lite';
import {
  DataTable,
  compareByLocale,
  type DataTableColumn,
  type DefaultRowProps,
} from 'datatable-tree';
import { styled } from '../styled.js';
import type { ViewModel } from '../viewmodel.js';
import type { EncodeSettings, MediaFileInfo } from '../../shared/types.js';
import { SettingsEditor } from './SettingsEditor.js';
import { FileTypeTree } from './FileTypeTree.js';
import {
  density, densityUnit, estimatedSize, outputExt, plannedFfmpegCommand,
  supportsQualityMode, targetDensity,
} from '../../shared/encode.js';
import { outputPathFor } from '../../shared/paths.js';
import { Tip, DensityTip } from './Tip.js';

const Page = styled('div', forwardRef)`flex: 1; padding: 12px 16px; overflow: auto;`;
const ExplorerLink = styled('button')`
  padding: 0; border: 0; background: none; color: #8fc7ff; cursor: pointer;
  font: inherit; font-weight: inherit; text-align: left; word-break: break-all;
  text-decoration: underline;
  &:hover { color: #b9dcff; }
`;
const TableLink = styled('button')`
  padding: 0; border: 0; background: none; color: #8fc7ff; cursor: pointer;
  font: inherit; text-align: left; text-decoration: underline;
  &:hover { color: #b9dcff; }
`;
const StatusLink = styled('button')`
  padding: 0; border: 0; background: none; color: inherit; cursor: pointer;
  font: inherit; text-align: left; text-decoration: underline;
`;
const Btn = styled('button')`
  margin-right: 8px; padding: 4px 12px; cursor: pointer;
`;
const ActionRow = styled('div')`
  display: flex; align-items: center; margin-top: 16px;
`;
const StopBtn = styled(Btn)`margin-left: auto; margin-right: 0;`;
// Stop control/status invalidations from propagating through the large table.
// Without this boundary Edge/AMD could stall the whole Windows GUI; see
// scripts/repro-of-system-slowdown-in-edge.html. Long paths stay single-line so
// horizontal window resize cannot change every row's height.
const TableBoundary = styled('div')`
  contain: layout paint;
  margin-top: 12px;
  & table { table-layout: fixed; width: 100%; }
  & th { color: #999; font-weight: normal; }
  & td[data-path-cell] {
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  & td[data-path-cell] > button {
    display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis;
  }
`;
const StatusContent = styled('div')<{ status: string }>`
  color: ${p => ({
    notQueued: '#888', enqueued: '#c9a227', processing: '#4da3ff',
    finished: '#5dbb63', error: '#e05555',
  } as Record<string, string>)[p.status]};
`;
const CopyCommandButton = styled('button')`
  margin-left: 6px; padding: 1px 3px; border: 0; border-radius: 3px;
  background: transparent; color: #999; cursor: pointer; vertical-align: middle;
  &:hover:not(:disabled) { background: #333; color: #dcecff; }
  &:disabled { opacity: .35; cursor: default; }
  & svg { display: block; width: 14px; height: 14px; }
`;
const ExcludeList = styled('ul')`
  margin: 4px 0; padding-left: 20px;
  & li { margin: 2px 0; }
`;
const Bar = styled('div')`
  height: 4px; background: #333; border-radius: 2px; margin-top: 2px; width: 120px;
  & > div {
    height: 100%; width: 100%; background: #4da3ff; border-radius: 2px;
    transform-origin: left;
  }
`;

const TARGET_HEADING_TIP = <span>
  What the encode aims for: an estimated output size in target-rate
  mode (input density ÷ ratio, clamped to the limits — e.g. a 100 MB
  video at ratio 4 shows ~25 MB), or the quality setting when that
  mode applies (always for images).
</span>;

type DataAttrProps = DefaultRowProps & { 'data-path-cell'?: string };
const PATH_CELL_PROPS: DataAttrProps = { 'data-path-cell': '' };
const FILE_TABLE_PROPS: React.ComponentProps<'table'> & { 'data-testid': string } = {
  'data-testid': 'file-table',
};
const getFilePath = (f: MediaFileInfo) => f.path;

export const DetailPage = observer(function DetailPage(props: { vm: ViewModel }) {
  const { vm } = props;
  const sel = vm.selection;
  const files = vm.selectedFiles;
  const showExclude = sel.kind !== 'file';
  const [pageEl, setPageEl] = useState<HTMLDivElement | null>(null);
  const [folderInput, setFolderInput] = useState('');
  const addFolder = () => {
    if (folderInput) {
      vm.addFolder(folderInput);
      setFolderInput('');
    }
  };
  const processingFiles = files.filter(f => vm.statusOf(f.path) === 'processing');
  const processingCount = processingFiles.length;
  const enqueued = files.some(f => vm.statusOf(f.path) === 'enqueued');
  const unqueued = files.some(f => vm.statusOf(f.path) === 'notQueued');
  const startableFiles = files.filter(f => vm.isStartable(f.path));
  const stopCurrent = () => {
    const deletePartial = window.confirm(
      `Stop ${processingCount === 1 ? 'the current encode' : `${processingCount} current encodes`}?\n\n` +
      `OK deletes ${processingCount === 1 ? 'its partial output' : 'their partial outputs'}. ` +
      `Cancel keeps ${processingCount === 1 ? 'the partial output' : 'the partial outputs'}.`,
    );
    void vm.stopProcessing(processingFiles, deletePartial);
  };

  const columns = useMemo(
    () => buildFileColumns(vm, showExclude),
    [vm, showExclude],
  );
  // ListVirtualizer reads containerRef.current when creating its IntersectionObserver,
  // so hold the mounted <Page> element in state to re-initialize once the ref attaches.
  const virtualize = useMemo(
    () => ({ height: 34, margin: 400, containerRef: { current: pageEl } }),
    [pageEl],
  );

  let title = 'All files';
  let settingsEditor;
  let excludeAction = null;
  if (sel.kind === 'root') {
    settingsEditor = <>
      <h3>Global settings</h3>
      <SettingsEditor base={vm.settings}
        onChange={(k, v) => v !== undefined && vm.setSetting(k, v as never)} />
      <label><Tip tip={<span>
        Outputs mirror the input structure: if you added <code>C:\A\B</code>,
        then <code>C:\A\B\C\D.mp4</code> is written to
        <code> &lt;output&gt;\C\D.mkv</code>. Files already inside the output
        folder are excluded from scanning, so it's safe to put it under an
        input folder.
      </span>}>Output folder</Tip>{' '}
        <input size={50} value={vm.outputFolder} placeholder="e.g. C:/Recompressed"
          onChange={e => vm.setOutputFolder(e.target.value)} />
        {vm.canPickFolders && <>{' '}<Btn onClick={() => vm.pickOutputFolder()}>Browse…</Btn></>}
      </label>
      <label style={{ display: 'block', margin: '4px 0' }}>
        <input type="checkbox" checked={vm.overwrite}
          onChange={e => vm.setOverwrite(e.target.checked)} />
        {' '}<Tip tip={<span>
          When unchecked, a file whose output already exists is marked
          finished without re-encoding — so you can re-run a big batch and
          only new files are processed. Check this to re-encode everything,
          e.g. after changing quality settings.
        </span>}>Overwrite existing output files</Tip>
      </label>
      <label style={{ display: 'block', margin: '4px 0' }}>
        <input type="checkbox" checked={vm.showDirectoryTree}
          onChange={e => vm.setShowDirectoryTree(e.target.checked)} />
        {' '}Show directory tree
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0' }}>
        <span style={{ width: 220 }}>Files to process at once</span>
        <input type="range" min={1} max={8} step={1} value={vm.maxConcurrent}
          aria-label="Files to process at once"
          onChange={e => vm.setMaxConcurrent(Number(e.target.value))} />
        <span>{vm.maxConcurrent}</span>
      </label>

      <h3>Add media</h3>
      <div>
        <input placeholder="Folder to add…" value={folderInput} size={40}
          onChange={e => setFolderInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              addFolder();
            }
          }} />
        {' '}
        <Btn disabled={vm.scanning || !folderInput} onClick={addFolder}>
          {vm.scanning ? 'Scanning…' : 'Add folder'}
        </Btn>
        {vm.canPickFolders &&
          <Btn disabled={vm.scanning} onClick={() => vm.pickAndAddFolder()}>Browse…</Btn>}
      </div>

      <h3>File types to scan</h3>
      <FileTypeTree vm={vm} />
      <h3><Tip tip={<span>
        Files always group by media kind and by compression density (splitting
        when two files differ by more than 25%, e.g. 0.9 and 1.3 b/s/px end up
        apart). {DensityTip} These checkboxes additionally split groups by
        resolution (sample rate/channels for audio) and framerate — untick
        both to group purely by density, e.g. putting a 720p and a 1080p video
        with similar density together.
      </span>}>Grouping</Tip></h3>
      <label style={{ marginRight: 16 }}>
        <input type="checkbox" checked={vm.grouping.byResolution}
          onChange={e => vm.setGrouping('byResolution', e.target.checked)} />
        {' '}Group by resolution
      </label>
      <label>
        <input type="checkbox" checked={vm.grouping.byFps}
          onChange={e => vm.setGrouping('byFps', e.target.checked)} />
        {' '}Group by framerate
      </label>
      {vm.exclusions.length > 0 && <>
        <h3>Exclusions</h3>
        <ExcludeList>
          {vm.exclusions.map(e => <li key={e}>
            {e} <Btn onClick={() => vm.removeExclusion(e)}>Remove</Btn>
          </li>)}
        </ExcludeList>
      </>}
      {vm.rootFolders.length > 0 && <>
        <h3>Added folders</h3>
        <ExcludeList>
          {vm.rootFolders.map(r => <li key={r}>
            {r} <Btn onClick={() => vm.removeRootFolder(r)}>Remove</Btn>
          </li>)}
        </ExcludeList>
      </>}
    </>;
  } else if (sel.kind === 'group') {
    const g = vm.groupByKey(sel.key);
    title = g?.label ?? 'Group';
    excludeAction = <Btn onClick={() => vm.excludeGroup(sel.key)}>Exclude this</Btn>;
    settingsEditor = <>
      <h3>Group overrides</h3>
      <SettingsEditor base={vm.settings} override={vm.groupOverrides.get(sel.key) ?? {}}
        onChange={(k, v) => vm.setOverride('group', sel.key, k, v)} />
    </>;
  } else {
    const f = vm.fileByPath(sel.path);
    title = sel.path;
    excludeAction = <Btn onClick={() => vm.exclude(sel.path)}>Exclude this</Btn>;
    settingsEditor = f && <>
      <h3>File overrides</h3>
      <SettingsEditor base={vm.settings} override={vm.fileOverrides.get(sel.path) ?? {}}
        onChange={(k, v) => vm.setOverride('file', sel.path, k, v)} />
    </>;
  }

  return <Page ref={setPageEl}>
    <h2 style={{ wordBreak: 'break-all' }}>
      {sel.kind === 'file'
        ? <ExplorerLink title="Show in file manager"
            onClick={() => vm.revealInFileManager(sel.path)}>
            {title}
          </ExplorerLink>
        : title}
    </h2>
    {vm.error && <p style={{ color: '#e05555' }}>{vm.error}</p>}
    <div>
      {sel.kind === 'root' && vm.rootFolders.length > 0 &&
        <Btn onClick={() => vm.rescanAll()} disabled={vm.scanning}>
          {vm.scanning ? 'Scanning…' : '⟳ Rescan'}
        </Btn>}
      {sel.kind === 'root'
        ? <Btn onClick={() => vm.resetSettings()}>Reset global settings</Btn>
        : <Btn onClick={() => vm.clearSelectionSettings()}>
            Clear settings (use global)
          </Btn>}
    </div>
    {files.length > 0 && <p style={{ color: '#999' }}>
      {files.length} file{files.length === 1 ? '' : 's'},{' '}
      {fmtSize(files.reduce((a, f) => a + f.size, 0))} total, target ~
      {fmtSize(files.reduce((a, f) => a + estimatedSize(f, vm.effectiveSettings(f)), 0))}
      {' '}(bitrate mode estimate)
    </p>}
    {settingsEditor}
    <ActionRow>
      <Btn onClick={() => vm.start(startableFiles)} disabled={startableFiles.length === 0}>
        ▶ Start ({startableFiles.length})
      </Btn>
      {sel.kind === 'root'
        ? <Btn onClick={() => vm.clearAll()} disabled={vm.rootFolders.length === 0}>
            Clear all
          </Btn>
        : excludeAction}
      <Btn onClick={() => vm.clearUnqueued(files)} disabled={!unqueued}>Clear unqueued</Btn>
      <Btn onClick={() => vm.cancelQueue(files)} disabled={!enqueued}>Cancel queue</Btn>
      {processingCount > 0 && <StopBtn onClick={stopCurrent}>■ Stop</StopBtn>}
    </ActionRow>
    <TableBoundary data-testid="file-table-boundary">
      <DataTable<MediaFileInfo, string, string, DataAttrProps>
        list={files}
        columns={columns}
        selMode="noSelect"
        getKey={getFilePath}
        getSelKey={getFilePath}
        virtualize={virtualize}
        tableProps={FILE_TABLE_PROPS}
      />
    </TableBoundary>
  </Page>;
});

function buildFileColumns(
  vm: ViewModel,
  showExclude: boolean,
): DataTableColumn<MediaFileInfo, MediaFileInfo, string, DataAttrProps>[] {
  const columns: DataTableColumn<MediaFileInfo, MediaFileInfo, string, DataAttrProps>[] = [
    {
      name: 'path',
      heading: 'File',
      width: 420,
      compare: compareByLocale,
      cellProps: PATH_CELL_PROPS,
      renderCell: ({ item: f }) =>
        <TableLink title={f.path} onClick={() => vm.openFile(f.path)}>
          {f.path}
        </TableLink>,
    },
    {
      name: 'size',
      heading: 'Size',
      width: 90,
      renderCell: ({ item: f }) => fmtSize(f.size),
    },
    {
      name: 'density',
      heading: <Tip tip={DensityTip}>Density</Tip>,
      width: 145,
      getSortableValue: ({ item: f }) => density(f),
      renderCell: ({ item: f }) => <DensityCell vm={vm} file={f} />,
    },
    {
      name: 'target',
      heading: <Tip tip={TARGET_HEADING_TIP}>Target</Tip>,
      width: 115,
      getSortableValue: ({ item: f }) => getTargetSortKey(f, vm.effectiveSettings(f)),
      compare: compareTargets,
      renderCell: ({ item: f }) => <TargetCell vm={vm} file={f} />,
    },
    {
      name: 'status',
      heading: 'Status',
      width: 185,
      getSortableValue: ({ item: f }) => vm.statusOf(f.path),
      compare: compareByLocale,
      renderCell: ({ item: f }) => <StatusCell vm={vm} file={f} />,
    },
  ];
  if (showExclude) {
    columns.push({
      name: 'actions',
      heading: '',
      width: 85,
      noSort: true,
      noResize: true,
      renderCell: ({ item: f }) =>
        <Btn title="Exclude this" onClick={() => vm.exclude(f.path)}>Exclude</Btn>,
    });
  }
  return columns;
}

const DensityCell = observer(function DensityCell(props: {
  vm: ViewModel;
  file: MediaFileInfo;
}) {
  const { vm, file: f } = props;
  const eff = vm.effectiveSettings(f);
  const plannedCommand = vm.outputFolder
    ? plannedFfmpegCommand(f, outputPathFor(
      f.path, f.rootFolder, vm.outputFolder, outputExt(f.kind, eff)), eff)
    : '';
  const plannedCommandLines = plannedCommand.split('\n');
  const copyCommand = () => {
    if (plannedCommand && navigator.clipboard) {
      void navigator.clipboard.writeText(plannedCommand).catch(() => {});
    }
  };
  const densityLabel = `${density(f).toFixed(2)} ${densityUnit(f.kind)}`;
  return <>
    {plannedCommand
      ? <Tip tip={<span>
          <b>Planned FFmpeg command</b>
          {plannedCommandLines.map((line, index) =>
            <code key={index} style={{ display: 'block', wordBreak: 'break-all' }}>
              {line}
            </code>)}
        </span>}>
          {densityLabel}
        </Tip>
      : densityLabel}
    <CopyCommandButton
      type="button"
      disabled={!plannedCommand}
      aria-label={`Copy planned FFmpeg command for ${f.path}`}
      onClick={copyCommand}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path fill="currentColor" d="M5 1h8a2 2 0 0 1 2 2v8h-2V3H5V1Zm-2 4h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm0 2v7h7V7H3Z" />
      </svg>
    </CopyCommandButton>
  </>;
});

const TargetCell = observer(function TargetCell(props: {
  vm: ViewModel;
  file: MediaFileInfo;
}) {
  const { vm, file: f } = props;
  const eff = vm.effectiveSettings(f);
  const usesDensity = usesDensityMode(f, eff);
  const targetLabel = usesDensity
    ? `~${fmtSize(estimatedSize(f, eff))}`
    : `quality ${eff.quality}`;
  return <Tip tip={<span>
    <b>Target density:</b>{' '}
    {targetDensity(f, eff).toFixed(2)} {densityUnit(f.kind)}
    {!usesDensity && ' (not used in quality mode)'}
  </span>}>{targetLabel}</Tip>;
});

const StatusCell = observer(function StatusCell(props: {
  vm: ViewModel;
  file: MediaFileInfo;
}) {
  const { vm, file: f } = props;
  const job = vm.jobs.get(f.path);
  const status = job?.status ?? 'notQueued';
  const statusLabel = status === 'processing'
    ? `processing ${Math.round((job?.progress ?? 0) * 100)}%`
    : status === 'error' ? `error: ${job?.error}` : status;
  const outputLabel = statusLabel + (status === 'finished' && job?.outputSize
    ? ` (${fmtSize(job.outputSize)})` : '');
  const revealOutput = (status === 'processing' || status === 'finished')
    && job?.outputPath;
  const existingOutput = (status === 'notQueued' || status === 'enqueued')
    ? vm.existingOutputs.get(f.path) : undefined;
  return <StatusContent status={status} data-status-content>
    {revealOutput
      ? <StatusLink title="Show output in file manager"
          onClick={() => vm.revealInFileManager(job.outputPath!)}>
          {outputLabel}
        </StatusLink>
      : outputLabel}
    {existingOutput && <>
      {' '}
      <StatusLink title="Show existing output in file manager"
        onClick={() => vm.revealInFileManager(existingOutput.outputPath)}>
        Exists ({fmtSize(existingOutput.outputSize)})
      </StatusLink>
    </>}
    {/* Keep normal queue/progress/finish changes from resizing the row while
        allowing a long error to expand and remain readable. See the repro. */}
    <Bar data-progress-slot aria-hidden="true"
      style={status === 'processing' ? undefined : { visibility: 'hidden' }}>
      <div style={{ transform: `scaleX(${job?.progress ?? 0})` }} />
    </Bar>
  </StatusContent>;
});

interface TargetSortKey {
  usesDensity: boolean;
  value: number;
}

function getTargetSortKey(file: MediaFileInfo, eff: EncodeSettings): TargetSortKey {
  const usesDensity = usesDensityMode(file, eff);
  return { usesDensity, value: usesDensity ? estimatedSize(file, eff) : eff.quality };
}

function compareTargets(a: TargetSortKey, b: TargetSortKey): number {
  if (a.usesDensity !== b.usesDensity) {
    return a.usesDensity ? -1 : 1;
  } else {
    return a.value - b.value;
  }
}

function usesDensityMode(file: MediaFileInfo, eff: EncodeSettings): boolean {
  return file.kind !== 'image'
    && (eff.rateMode === 'bitrate' || !supportsQualityMode(file.kind, eff));
}

function fmtSize(bytes: number): string {
  if (bytes >= 1 << 30) {
    return (bytes / (1 << 30)).toFixed(2) + ' GB';
  }
  return (bytes / (1 << 20)).toFixed(1) + ' MB';
}
