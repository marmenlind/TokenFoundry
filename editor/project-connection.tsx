import type { ReactNode } from 'react';
import { Card } from '@token-catalog/forge-react';
import { DesktopCloud, FolderOpen, GitBranch } from './icons.tsx';
export function ProjectConnection({ name, summary, actions, children, label = name }: {
  name: string; label?: string; summary: string; actions: ReactNode; children?: ReactNode;
}) {
  const icon = name === 'Cloud' ? <DesktopCloud /> : name === 'Folder' ? <FolderOpen /> : <GitBranch />;
  return <Card variant="outlined" as="section" className="project-connection" aria-label={label}
    headline={<span className="project-connection-title">{icon}{name}</span>} headlineAs="h3" supporting={summary}
    actions={<div className="project-connection-actions">{actions}</div>}>
    {children && <div className="project-connection-detail">{children}</div>}
  </Card>;
}
