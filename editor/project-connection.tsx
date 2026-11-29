import type { ReactNode } from 'react';

export function ProjectConnection({ name, summary, actions, children, label = name }: {
  name: string; label?: string; summary: string; actions: ReactNode; children?: ReactNode;
}) {
  return <section className="project-connection" aria-label={label}>
    <div className="grid min-w-0 gap-space50"><h3>{name}</h3><p className="copy-body tone-supporting">{summary}</p>{children}</div>
    <fieldset className="flex min-w-0 flex-wrap items-center justify-end gap-space100" aria-label={`${name} actions`}>{actions}</fieldset>
  </section>;
}
