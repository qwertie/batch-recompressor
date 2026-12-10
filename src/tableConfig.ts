import 'datatable-tree/datatable.css';
import { computed, observable, runInAction } from 'mobx';
import { observer } from 'mobx-react-lite';
import {
  darkGrayColors,
  setReactivityAdapter,
  type ReactivityAdapter,
  type TableTheme,
} from 'datatable-tree';

const mobxLiteReactivityAdapter: ReactivityAdapter = {
  // mobx-react-lite's observer only accepts function components (all datatable-tree
  // components are), whereas ReactivityAdapter['observer'] accepts any ComponentType.
  observer: observer as unknown as ReactivityAdapter['observer'],
  runInAction: fn => runInAction(fn),
  observableSet: <K>() => observable.set<K>(),
  observableArray: <T>() => observable.array<T>(),
  computed: <T>(fn: () => T) => computed(fn),
};

setReactivityAdapter(mobxLiteReactivityAdapter);

/** Dark table/tree theme matching the application's `#1e1e1e` palette. */
export const appTableTheme: TableTheme = {
  ...darkGrayColors,
  rowBackground: '#1e1e1e',
  headerBackground: '#1e1e1e',
  textColor: '#ddd',
  rowBorder: '1px solid #333',
  selectedBackground: '#2d5b9e',
  hoverSelectedBackground: '#2d5b9e',
  hoverUnselectedBackground: '#333',
  cellPadding: '3px 10px',
  itemPadding: '2px 6px',
  treeIndent: 16,
};
