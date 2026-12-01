import { useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Ref } from 'react';
import { Button, Snackbar } from '@token-catalog/forge-react';
import { errorMessage } from '../lib/json.ts';
import { download } from './lib/sources.ts';
import { listRecovery, recoveryExport, saveRecovery } from './lib/recovery.ts';
import type { RecoveryRecord, RecoveryWork } from './lib/recovery.ts';
import { rememberActiveRecovery } from './lib/workspace-location.ts';
import { linkedCopies, relatedCopies } from './lib/project-copies.ts';
import { ProjectCopiesReview } from './project-copies-review.tsx';

type RecoveryBaseFields = 'baseline' | 'copyGroup' | 'figmaDocuments' | 'files' | 'folder' | 'folderLocation' | 'github' | 'name' | 'repositoryReview' | 'shared';
const serializeRecoveryBase = (item: { [K in RecoveryBaseFields]?: RecoveryWork[K] | undefined }) =>
  JSON.stringify({
    name: item.name,
    files: item.files,
    ...(item.copyGroup ? { copyGroup: item.copyGroup } : {}),
    baseline: item.baseline,
    ...(item.figmaDocuments ? { figmaDocuments: item.figmaDocuments } : {}),
    folder: item.folder,
    ...(item.folderLocation ? { folderLocation: item.folderLocation } : {}),
    ...(item.github ? { github: item.github } : {}),
    ...(item.repositoryReview ? { repositoryReview: item.repositoryReview } : {}),
    ...(item.shared ? { shared: item.shared } : {}),
  });

export interface StartupWorkspace { workspace: string; record?: string | undefined; valid: () => boolean; done: () => void; cancel: () => void }

export interface RecoveryStatus { id: string; state: 'saving' | 'saved' | 'failed' }
export interface RecoveryHandle {
  flush: () => Promise<boolean>;
  open: (record: RecoveryRecord, confirmed?: boolean) => void;
  openCopy: (record: RecoveryRecord) => void;
  openShared: (project: string) => Promise<boolean>;
  release: () => void;
}

export function WorkspaceRecovery({ ref, id, work, enabled, resume, canReplace, reportStatus, startup, statusNotice = '', errorNotice = '', clearStatusNotice }: {
  ref?: Ref<RecoveryHandle>;
  id: string; work: RecoveryWork; enabled: boolean;
  resume: (record: RecoveryRecord) => void; canReplace: (proceed: () => void, cancel?: () => void) => void;
  reportStatus: (status: RecoveryStatus) => void;
  startup?: StartupWorkspace | undefined;
  statusNotice?: string;
  errorNotice?: string;
  clearStatusNotice?: () => void;
}) {
  const activeId = useRef(id);
  useLayoutEffect(() => { activeId.current = id; }, [id]);
  const versions = useRef(new Map<string, number>());
  const saved = useRef(new Map<string, string>());
  const queue = useRef(Promise.resolve());
  const failed = useRef(new Set<string>());
  const notified = useRef(new Set<string>());
  const [problem, setProblem] = useState<{ id?: string; message: string }>();
  const [notice, setNotice] = useState<{ id: string; message: string }>();
  const [copies, setCopies] = useState<RecoveryRecord[]>();
  const [dismissedError, setDismissedError] = useState('');
  const [noticeDismissal, setNoticeDismissal] = useState({ message: errorNotice, dismissed: false });
  if (noticeDismissal.message !== errorNotice) setNoticeDismissal({ message: errorNotice, dismissed: false });
  const error = problem && (problem.id === undefined || problem.id === id) ? problem.message : '';
  const serializedBase = useMemo(() => serializeRecoveryBase({
    name: work.name, files: work.files, copyGroup: work.copyGroup, baseline: work.baseline,
    figmaDocuments: work.figmaDocuments, folder: work.folder, folderLocation: work.folderLocation,
    github: work.github, repositoryReview: work.repositoryReview, shared: work.shared,
  }), [work.baseline, work.copyGroup, work.figmaDocuments, work.files, work.folder, work.folderLocation, work.github, work.name, work.repositoryReview, work.shared]);
  const serialized = useMemo(() => serializedBase + '\n' + JSON.stringify(work.editor ?? null), [serializedBase, work.editor]);
  const persist = useCallback((retry = false) => {
    queue.current = queue.current.then(async () => {
      if (retry) failed.current.delete(id);
      if (failed.current.has(id) || saved.current.get(id) === serialized) return undefined;
      reportStatus({ id, state: 'saving' });
      try {
        const record = await saveRecovery(id, versions.current.get(id) ?? 0, work);
        if (activeId.current === id) rememberActiveRecovery(id);
        versions.current.set(id, record.revision); saved.current.set(id, serialized);
        setProblem(previous => previous?.id === id ? undefined : previous);

        reportStatus({ id, state: 'saved' });
        if (!notified.current.has(id)) { notified.current.add(id); setNotice({ id, message: 'Browser copy saved.' }); }
      } catch (failure) { failed.current.add(id); setProblem({ id, message: errorMessage(failure) }); reportStatus({ id, state: 'failed' }); }
      return undefined;
    });
    return queue.current.then(() => saved.current.get(id) === serialized && !failed.current.has(id));
  }, [id, reportStatus, serialized, work]);
  useEffect(() => {
    if (enabled) void persist();
  }, [enabled, persist]);
  const release = useCallback(() => {
    versions.current.clear(); saved.current.clear(); failed.current.clear(); notified.current.clear();
  }, []);
  const restore = useCallback((next: RecoveryRecord) => {
    try {
      resume(next);
      rememberActiveRecovery(next.id);
      versions.current.set(next.id, next.revision); failed.current.delete(next.id); setProblem(undefined);
      if (next.revision > 0) {
        const signature = serializeRecoveryBase(next) + '\n' + JSON.stringify(next.editor ?? null);
        saved.current.set(next.id, signature); notified.current.add(next.id); reportStatus({ id: next.id, state: 'saved' });
      }
      startup?.done();
    } catch (failure) { setProblem({ id, message: errorMessage(failure) }); startup?.done(); }
  }, [id, reportStatus, resume, startup]);
  const requestRestore = useCallback((record: RecoveryRecord) => canReplace(() => restore(record), () => { if (startup?.valid()) startup.cancel(); }), [canReplace, restore, startup]);
  const openCopies = useCallback((records: RecoveryRecord[]) => {
    if (records.length > 1) setCopies(records);
    else if (records[0]) restore(records[0]);
  }, [restore]);
  const open = useCallback((record: RecoveryRecord, confirmed = false) => {
    const proceed = () => {
      if ((!record.shared && !record.copyGroup) || record.revision === 0) { restore(record); return; }
      void queue.current.then(() => listRecovery()).then(values => {
        const related = relatedCopies(values, record);
        if (!related.length) throw new Error('This browser copy is unavailable. Reopen Projects.');
        openCopies(related); return undefined;
      }).catch((failure: unknown) => setProblem({ message: errorMessage(failure) }));
    };
    if (confirmed) proceed(); else canReplace(proceed, () => { if (startup?.valid()) startup.cancel(); });
  }, [canReplace, openCopies, restore, startup]);
  const openShared = useCallback(async (project: string) => {
    await queue.current;
    const records = linkedCopies(await listRecovery(), window.location.origin, project);
    if (!records.length) return false;
    canReplace(() => openCopies(records)); return true;
  }, [canReplace, openCopies]);
  const initialRecovery = useEffectEvent((values: RecoveryRecord[]) => {
    if (startup && !startup.valid()) { startup.done(); return; }
    const selected = new URLSearchParams(window.location.search).get('project');
    const linked = startup ? linkedCopies(values, window.location.origin, startup.workspace) : [];
    const preferred = (selected ? values.find(record => record.id === selected && (!startup || linked.includes(record))) : linked.find(record => record.id === startup?.record)) ?? linked[0];
    if (preferred) { openCopies(relatedCopies(values, preferred)); return; }
    else if (selected && !startup) setProblem({ message: 'This browser copy is unavailable. Open the project from Projects or its saved location.' });
    startup?.done();
  });
  useEffect(() => {
    let active = true;
    void listRecovery().then(values => { if (active) initialRecovery(values); return undefined; }, (failure: unknown) => { if (active) { setProblem({ message: errorMessage(failure) }); startup?.done(); } return undefined; });
    return () => { active = false; };
  }, [startup]);
  useImperativeHandle(ref, () => ({ flush: () => persist(true), open, openCopy: requestRestore, openShared, release }), [persist, open, openShared, release, requestRestore]);
  const hasRecoveryError = !!error && dismissedError !== error;
  const hasErrorNotice = !!errorNotice && !noticeDismissal.dismissed;
  const hasRecoveryNotice = notice?.id === id;
  const snackbarMessage = hasRecoveryError ? error : hasErrorNotice ? errorNotice : statusNotice || (hasRecoveryNotice ? notice.message : '');
  const snackbarOpen = hasRecoveryError || hasErrorNotice || !!statusNotice || hasRecoveryNotice;
  const snackbarPersistent = hasRecoveryError || (!hasErrorNotice && statusNotice.includes('Reopen the original folder'));
  const snackbar = <Snackbar open={snackbarOpen} message={snackbarMessage} duration={snackbarPersistent ? 0 : 6000}
      onOpenChange={shown => {
        if (shown) return;
        if (hasRecoveryError) setDismissedError(error);
        else if (hasErrorNotice) setNoticeDismissal({ message: errorNotice, dismissed: true });
        else {
          clearStatusNotice?.();
          if (hasRecoveryNotice) setNotice(undefined);
        }
      }}
      action={hasRecoveryError && <Button variant="text" data-snackbar-action="" onClick={() => download('foundry-recovery.json', recoveryExport({ ...work, id, revision: Math.max(1, versions.current.get(id) ?? 0), updated: Date.now() }), 'application/json')}>Download recovery copy</Button>} />;
  return <>{snackbar}{copies && <div data-component-assets><ProjectCopiesReview key={copies.map(copy => copy.id + ':' + copy.revision).join(',')} copies={copies}
    refresh={async () => {
      const first = copies[0];
      const current = first ? relatedCopies(await listRecovery(), first) : [];
      if (!current.length) throw new Error('These browser copies were removed. Reopen Projects.');
      setCopies(current);
    }}
    complete={record => { setCopies(undefined); restore(record); }} cancel={() => { setCopies(undefined); if (startup?.valid()) startup.cancel(); }} /></div>}</>;
}
