import { useMemo } from 'react';
import { observable, runInAction } from 'mobx';
import { observer } from 'mobx-react-lite';
import { TreeList, type DefaultTreeItemProps, type ISet } from 'datatable-tree';
import type { ViewModel, Selection } from '../viewmodel.js';
import type { MediaFileInfo } from '../../shared/types.js';
import { flatDisplayPath, normPath } from '../../shared/paths.js';

type SidebarNode =
  | { kind: 'root'; key: 'root'; children: SidebarNode[] }
  | { kind: 'group'; key: string; groupKey: string; label: string; children: SidebarNode[] }
  | { kind: 'dir'; key: string; label: string; children: SidebarNode[] }
  | { kind: 'file'; key: string; path: string; label: string };

interface DirNode {
  name: string;
  children: Map<string, DirNode>;
  files: MediaFileInfo[];
}

const statusIcon: Record<string, string> = {
  notQueued: '', enqueued: ' ⏳', processing: ' ▶', finished: ' ✔', error: ' ✖',
};

const TREE_STYLE = {
  flex: 1, overflowX: 'auto', overflowY: 'auto', padding: 10, whiteSpace: 'nowrap',
} as const;
const ITEM_PROPS: DefaultTreeItemProps = {
  style: { borderRadius: 4, cursor: 'pointer' },
  highlightChildrenOfSelectedParents: false,
};

const getNodeKey = (node: SidebarNode) => node.key;

/** Navigation tree of all files, density groups, and directories. */
export const Tree = observer(function Tree(props: { vm: ViewModel }) {
  const { vm } = props;
  const expandedParents = useMemo(() => createDefaultOpenSet(), []);
  const selection = useMemo(() => createSelectionSet(vm), [vm]);
  const rootNodes = buildSidebarTree(vm);

  return <TreeList<SidebarNode, string>
    list={rootNodes}
    style={TREE_STYLE}
    itemProps={ITEM_PROPS}
    selection={selection}
    expandedParents={expandedParents}
    getKey={getNodeKey}
    getSelKey={getNodeKey}
    getChildren={node =>
      'children' in node && node.children.length > 0 ? node.children : undefined}
    onClickItem={treeItem => {
      const node = treeItem.item;
      if (node.kind === 'root') {
        vm.select({ kind: 'root' });
      } else if (node.kind === 'group') {
        vm.select({ kind: 'group', key: node.groupKey });
      } else if (node.kind === 'file') {
        vm.select({ kind: 'file', path: node.path });
      } else {
        runInAction(() => {
          if (expandedParents.has(node.key)) {
            expandedParents.delete(node.key);
          } else {
            expandedParents.add(node.key);
          }
        });
      }
      return 'abort';
    }}
    renderItem={({ item: node }) => {
      if (node.kind === 'root') {
        return <b>All files</b>;
      } else if (node.kind === 'file') {
        return <FileTreeLabel vm={vm} path={node.path} label={node.label} />;
      } else {
        return node.label;
      }
    }}
  />;
});

const FileTreeLabel = observer(function FileTreeLabel(props: {
  vm: ViewModel;
  path: string;
  label: string;
}) {
  return <>🎞 {props.label}{statusIcon[props.vm.statusOf(props.path)]}</>;
});

/** Exposes `vm.selection` as a read-only `ISet<string>` so `TreeList` tracks MobX changes. */
function createSelectionSet(vm: ViewModel): ISet<string> {
  return {
    get size() { return 1; },
    has(key: string) { return getSelectionKey(vm.selection) === key; },
    keys() { return [getSelectionKey(vm.selection)].values(); },
    add() { return this; },
    delete() { return false; },
    clear() {},
  };
}

function getSelectionKey(sel: Selection): string {
  if (sel.kind === 'root') {
    return 'root';
  } else if (sel.kind === 'group') {
    return `group:${sel.key}`;
  } else {
    return `file:${sel.path}`;
  }
}

/**
 * Creates an `ISet` tracking expanded node keys, keeping the root and directory
 * nodes open by default while density groups start collapsed.
 */
function createDefaultOpenSet(): ISet<string> {
  const expanded = observable.set<string>();
  const collapsed = observable.set<string>();
  const isDefaultOpen = (key: string) => key === 'root' || key.startsWith('dir:');
  return {
    get size() { return expanded.size; },
    has(key: string) {
      return isDefaultOpen(key) ? !collapsed.has(key) : expanded.has(key);
    },
    keys() { return expanded.keys(); },
    add(key: string) {
      if (isDefaultOpen(key)) {
        collapsed.delete(key);
      } else {
        expanded.add(key);
      }
      return this;
    },
    delete(key: string) {
      if (isDefaultOpen(key)) {
        const wasOpen = !collapsed.has(key);
        collapsed.add(key);
        return wasOpen;
      } else {
        return expanded.delete(key);
      }
    },
    clear() {
      expanded.clear();
      collapsed.clear();
    },
  };
}

function buildSidebarTree(vm: ViewModel): SidebarNode[] {
  const groupNodes: SidebarNode[] = vm.groups.map(group => {
    let children: SidebarNode[];
    if (vm.showDirectoryTree) {
      const byRoot = new Map<string, MediaFileInfo[]>();
      for (const f of group.files) {
        let list = byRoot.get(f.rootFolder);
        if (!list) {
          list = [];
          byRoot.set(f.rootFolder, list);
        }
        list.push(f);
      }
      children = [...byRoot.entries()].map(([root, files]) => {
        const rootKey = `dir:${group.key}:${root}`;
        return {
          kind: 'dir',
          key: rootKey,
          label: '📂 ' + root,
          children: buildDirNodes(buildDirTree(files, root), `${rootKey}:`),
        };
      });
    } else {
      children = group.files.map(f => ({
        kind: 'file',
        key: `file:${f.path}`,
        path: f.path,
        label: flatDisplayPath(f.path, f.rootFolder),
      }));
    }
    return {
      kind: 'group',
      key: `group:${group.key}`,
      groupKey: group.key,
      label: group.label,
      children,
    };
  });
  return [{ kind: 'root', key: 'root', children: groupNodes }];
}

function buildDirTree(files: MediaFileInfo[], root: string): DirNode {
  const top: DirNode = { name: root, children: new Map(), files: [] };
  const normRoot = normPath(root);
  const prefixLen = normRoot === '/' ? 1 : normRoot.length + 1;
  for (const f of files) {
    const rel = normPath(f.path).slice(prefixLen);
    const parts = rel.split('/');
    let node = top;
    for (const part of parts.slice(0, -1)) {
      let child = node.children.get(part);
      if (!child) {
        child = { name: part, children: new Map(), files: [] };
        node.children.set(part, child);
      }
      node = child;
    }
    node.files.push(f);
  }
  return top;
}

function buildDirNodes(node: DirNode, keyPrefix: string): SidebarNode[] {
  const dirs: SidebarNode[] = [...node.children.values()].map(child => {
    const childKey = `${keyPrefix}/${child.name}`;
    return {
      kind: 'dir',
      key: childKey,
      label: '📁 ' + child.name,
      children: buildDirNodes(child, childKey),
    };
  });
  const files: SidebarNode[] = node.files.map(f => ({
    kind: 'file',
    key: `file:${f.path}`,
    path: f.path,
    label: normPath(f.path).split('/').pop() ?? f.path,
  }));
  return [...dirs, ...files];
}
