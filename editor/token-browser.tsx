import { Fragment, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { IconButton, List, ListItemButton, TextField } from '@token-catalog/forge-react';
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, Folder, Search, X } from './icons.tsx';
import { leafName, parentPath } from '../lib/document.ts';
import './token-browser.css';

export interface BrowserItem {
  id: string; path: string; search?: string; label?: string; leading?: ReactNode; supporting?: ReactNode;
  actions?: ReactNode; selected?: boolean; select: () => void;
}
/** A single pane: descend groups, then select tokens. Search spans the tree. */
export function TokenBrowser({ items, initialGroup = '', initialQuery = '', label = 'Tokens', disabled = false, before, children }: {
  items: BrowserItem[]; initialGroup?: string; initialQuery?: string; label?: string; disabled?: boolean; before?: ReactNode; children?: ReactNode;
}) {
  const [group, setGroup] = useState(initialGroup), [query, setQuery] = useState(initialQuery), [page, setPage] = useState(0), [direct, setDirect] = useState(false);
  const size = 30;
  const terms = useMemo(() => query.trim().toLowerCase().split(/\s+/u).filter(Boolean), [query]);
  const index = useMemo(() => {
    const childCounts = new Map<string, Map<string, number>>();
    const directTokens = new Map<string, BrowserItem[]>();
    const searchable = items.map(item => ({ item, haystack: (item.path + ' ' + (item.search ?? '')).toLowerCase() }));
    for (const item of items) {
      const parent = parentPath(item.path);
      const bucket = directTokens.get(parent);
      if (bucket) bucket.push(item);
      else directTokens.set(parent, [item]);
      const parts = item.path.split('.');
      for (let depth = 0; depth + 1 < parts.length; depth++) {
        const ancestor = parts.slice(0, depth).join('.');
        const child = parts.slice(0, depth + 1).join('.');
        let childrenMap = childCounts.get(ancestor);
        if (!childrenMap) { childrenMap = new Map(); childCounts.set(ancestor, childrenMap); }
        childrenMap.set(child, (childrenMap.get(child) ?? 0) + 1);
      }
    }
    return { childCounts, directTokens, searchable };
  }, [items]);
  const groups = useMemo(() => [...(index.childCounts.get(group)?.keys() ?? [])].toSorted(), [index, group]);
  const tokens = useMemo(() => {
    if (terms.length) return index.searchable.filter(entry => terms.every(term => entry.haystack.includes(term))).map(entry => entry.item);
    return index.directTokens.get(group) ?? [];
  }, [index, group, terms]);
  const browse = !terms.length && !direct && groups.length > 0;
  const total = browse ? groups.length + (tokens.length ? 1 : 0) : tokens.length;
  const activePage = Math.min(page, Math.max(0, Math.ceil(total / size) - 1)), first = activePage * size;
  const countLabel = browse ? (tokens.length ? (total === 1 ? 'item' : 'items') : (total === 1 ? 'group' : 'groups')) : (total === 1 ? 'token' : 'tokens');
  const segments = group ? group.split('.') : [];
  const atRoot = !group && !direct;
  const headingLabel = terms.length ? 'Search results' : group || label;
  function move(path: string) { setGroup(path); setQuery(''); setPage(0); setDirect(false); }
  return <section className="token-browser" aria-label={label}>
    <div className="token-browser-search">
      <TextField type="search" label="Find token" leading={<Search aria-hidden="true" />} disabled={disabled} value={query}
        onChange={event => { setQuery(event.target.value); setPage(0); }}
        trailing={query ? <IconButton label="Clear search" size="xsmall" disabled={disabled} onClick={() => { setQuery(''); setPage(0); }}><X aria-hidden="true" /></IconButton> : undefined} />
      {children}
    </div>
    <nav className="token-browser-location" aria-label="Token path">
      <IconButton label="Back to parent group" size="xsmall" disabled={disabled || atRoot || terms.length > 0}
        onClick={() => { if (direct) { setDirect(false); setPage(0); } else move(parentPath(group)); }}>
        <ArrowLeft aria-hidden="true" />
      </IconButton>
      <h3 className="token-browser-breadcrumbs" title={group || undefined} aria-label={headingLabel}>
        {terms.length ? <span>Search results</span> : <>
          {atRoot ? <span className="token-browser-crumb" aria-current="location">All tokens</span>
            : <button type="button" className="token-browser-crumb" disabled={disabled} onClick={() => move('')}>All tokens</button>}
          {segments.map((segment, depth) => {
            const path = segments.slice(0, depth + 1).join('.');
            const current = !direct && depth === segments.length - 1;
            return <Fragment key={path}>
              <span className="token-browser-separator" aria-hidden="true">/</span>
              {current ? <span className="token-browser-crumb" aria-current="location">{segment}</span>
                : <button type="button" className="token-browser-crumb" disabled={disabled} onClick={() => move(path)}>{segment}</button>}
            </Fragment>;
          })}
          {direct && <>
            <span className="token-browser-separator" aria-hidden="true">/</span>
            <span className="token-browser-crumb" aria-current="location">Tokens</span>
          </>}
        </>}
      </h3>
    </nav>
    <div className="token-browser-scroll">{before}{total > 0 && <List data-variant="segmented" data-actions-layout="inline" aria-label={browse ? 'Token groups' : 'Tokens'}>
      {browse ? [...groups.map(path => ({ id: path, label: leafName(path), select: () => move(path), count: index.childCounts.get(group)?.get(path) ?? 0 })),
        ...(tokens.length ? [{ id: group + ':tokens', label: 'Tokens', select: () => { setDirect(true); setPage(0); }, count: tokens.length }] : [])].slice(first, first + size).map(item => <li key={item.id}>
          <ListItemButton leading={<Folder />} supporting={`${item.count} ${item.count === 1 ? 'token' : 'tokens'}`} trailing={<ChevronRight />} disabled={disabled} onClick={item.select}>{item.label}</ListItemButton></li>) :
        tokens.slice(first, first + size).map(item => <li key={item.id}><ListItemButton leading={item.leading ?? <FileText />} title={item.path} aria-label={item.path}
          aria-pressed={item.selected} supporting={item.supporting} actions={item.actions} disabled={disabled} onClick={item.select}>
          {terms.length ? item.path : item.label ?? leafName(item.path)}</ListItemButton></li>)}
    </List>}{!total && <p className="token-browser-empty copy-small tone-supporting">{terms.length ? 'No matching tokens.' : 'No tokens in this group.'}</p>}</div>
    {total > size && <footer className="token-browser-pagination" data-snackbar-avoid=""><span className="copy-small">{first + 1}–{Math.min(first + size, total)} of {total} {countLabel}</span><div>
      <IconButton label="Previous page" size="xsmall" disabled={disabled || !activePage} onClick={() => setPage(activePage - 1)}><ChevronLeft /></IconButton>
      <IconButton label="Next page" size="xsmall" disabled={disabled || first + size >= total} onClick={() => setPage(activePage + 1)}><ChevronRight /></IconButton>
    </div></footer>}
  </section>;
}
