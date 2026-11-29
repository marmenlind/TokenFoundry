import type { GitHubSession } from '../../integrations/github/connect.tsx';
import type { WorkspaceView, RepositoryPin } from '../../integrations/workspace/model.ts';
import type { WorkspaceClientState } from '../../integrations/workspace/session.ts';

export interface StatusLight { state: 'good' | 'bad' | 'pending'; label: string }
export interface ServiceStatus { connection: StatusLight; sync: StatusLight }
export interface RepositoryOperation { client: string; phase: 'saving' | 'checking' | 'waiting' | 'failed'; problem?: string }
const light = (state: StatusLight['state'], label: string): StatusLight => ({ state, label });

export function githubStatus({ enabled, online, session, error, repository, dirty, stale, interrupted, operation }: {
  enabled: boolean; online: boolean; session: GitHubSession | undefined; error: string | undefined;
  repository: RepositoryPin | undefined; dirty: boolean; stale: boolean; interrupted: boolean;
  operation: RepositoryOperation | undefined;
}): ServiceStatus {
  if (!enabled) return { connection: light('bad', 'Not available in this editor'), sync: light('pending', 'No repository selected') };
  const unavailable = !online ? 'Offline' : error ? 'Connection unavailable' :
    session?.state === 'signed-out' ? 'Sign in to connect' : session?.state === 'forbidden' ? 'Access denied' : undefined;
  if (unavailable) return { connection: light('bad', unavailable), sync: light('pending', repository ? 'Sign in to check for changes' : 'Choose a repository') };
  if (!session || session.state !== 'connected') return { connection: light('pending', 'Checking sign-in…'), sync: light('pending', 'Checking for changes…') };
  if (repository && !session.repositories.includes(repository.repository)) return { connection: light('bad', 'No access to this repository'), sync: light('bad', 'Repository access required') };
  const connection = repository ? light('good', 'Signed in as @' + session.login + ' · ' + repository.repository) : light('bad', 'No repository connected');
  const sync = !repository ? light('pending', 'Choose a repository') :
    operation?.phase === 'failed' ? light('bad', 'Save failed. Try again.') :
      operation ? light('pending', operation.phase === 'saving' ? 'Saving changes…' : operation.phase === 'waiting' ? 'Updates waiting for the current edit' : 'Checking for repository changes…') :
        stale ? light('pending', 'Review the latest repository changes') :
          interrupted ? light('pending', 'Resume the unfinished save') :
            dirty ? light('pending', 'Changes waiting to be saved') :
              light('good', repository.pullRequest ? 'All changes saved to the merge request' : 'No changes since opening the repository');
  return { connection, sync };
}

export function figmaStatus(view: WorkspaceView | undefined, phase: WorkspaceClientState['phase'], online: boolean, now: number): ServiceStatus {
  if (!view) return { connection: light('bad', 'Not connected'), sync: light('pending', 'Connect Figma from the Figma page') };
  const connections = view.documents.flatMap(file => file.connections ?? (file.expires ? [{ id: file.id, offered: file.offered, expires: file.expires, baseline: file.baseline, acknowledged: file.acknowledged === true }] : []))
    .filter(connection => connection.expires > now);
  const count = connections.length;
  const paired = `${count} paired ${count === 1 ? 'device' : 'devices'}`;
  if (!online || phase === 'offline') return { connection: light('pending', "Can't check while offline"), sync: light('pending', "Can't check while offline") };
  const connection = light(count ? 'good' : 'bad', count ? paired : 'Not connected');
  const current = connections.filter(device => device.acknowledged && device.baseline === view.draft.revision).length;
  const sync = view.incoming.length ? light('pending', 'Changes need review') :
    phase === 'conflict' || phase === 'invalid' ? light('pending', 'Review project changes to sync') :
      !count ? light('pending', 'No paired devices') :
        phase === 'saving' || phase === 'updates' ? light('pending', 'Waiting for cloud updates') :
          current === count ? light('good', count === 1 ? 'Up to date' : 'Up to date on all devices') :
            light('pending', current ? `${current} of ${count} devices up to date` : 'Waiting for updates');
  return { connection, sync };
}
