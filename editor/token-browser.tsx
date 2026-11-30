import { useState } from 'react';
import type { ReactNode } from 'react';
import { IconButton, List, ListItemButton, SearchBar } from '@token-catalog/forge-react';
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
  const size = 30, terms = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const under = items.filter(item => !group || item.path.startsWith(group + '.'));
  const depth = group ? group.split('.').length : 0;
  const groups = [...new Set(under.flatMap(item => item.path.split('.').length > depth + 1 ? [item.path.split('.').slice(0, depth + 1).join('.')] : []))].toSorted();
  const tokens = terms.length ? items.filter(item => terms.every(term => (item.path + ' ' + (item.search ?? '')).toLowerCase().includes(term))) : under.filter(item => parentPath(item.path) === group);
  const browse = !terms.length && !direct && groups.length > 0;
  const total = browse ? groups.length + (tokens.length ? 1 : 0) : tokens.length;
  const activePage = Math.min(page, Math.max(0, Math.ceil(total / size) - 1)), first = activePage * size;
  function move(path: string) { setGroup(path); setQuery(''); setPage(0); setDirect(false); }
  return <section className="token-browser" aria-label={label}>
    <div className="token-browser-search"><SearchBar label="Find token" leading={<Search />} value={query} onChange={event => { setQuery(event.target.value); setPage(0); }}
      action={query ? <IconButton label="Clear search" size="xsmall" onClick={() => { setQuery(''); setPage(0); }}><X /></IconButton> : undefined} />{children}</div>
    <nav className="token-browser-location" aria-label="Token path">
      {(group || direct) && !terms.length && <IconButton label="Back to parent group" size="xsmall" onClick={() => { if (direct) { setDirect(false); setPage(0); } else move(parentPath(group)); }}><ArrowLeft /></IconButton>}
      <h3 title={group}>{terms.length ? 'Search results' : group || 'Tokens'}</h3>
    </nav>
    <div className="token-browser-scroll">{before}<List data-variant="segmented" data-actions-layout="inline" aria-label={browse ? 'Token groups' : 'Tokens'}>
      {browse ? [...groups.map(path => ({ id: path, label: leafName(path), select: () => move(path), count: items.filter(item => item.path.startsWith(path + '.')).length })),
        ...(tokens.length ? [{ id: group + ':tokens', label: 'Tokens', select: () => { setDirect(true); setPage(0); }, count: tokens.length }] : [])].slice(first, first + size).map(item => <li key={item.id}>
          <ListItemButton leading={<Folder />} supporting={item.count + ' tokens'} trailing={<ChevronRight />} disabled={disabled} onClick={item.select}>{item.label}</ListItemButton></li>) :
        tokens.slice(first, first + size).map(item => <li key={item.id}><ListItemButton leading={item.leading ?? <FileText />} title={item.path} aria-label={item.path}
          aria-pressed={item.selected} supporting={item.supporting} actions={item.actions} disabled={disabled} onClick={item.select}>
          {terms.length ? item.path : item.label ?? leafName(item.path)}</ListItemButton></li>)}
    </List>{!total && <p className="token-browser-empty copy-small tone-supporting">{terms.length ? 'No matching tokens.' : 'No tokens in this group.'}</p>}</div>
    <footer className="token-browser-pagination"><span className="copy-small">{total ? first + 1 : 0}–{Math.min(first + size, total)} of {total} {browse ? 'groups' : 'tokens'}</span><div>
      <IconButton label="Previous page" size="xsmall" disabled={!activePage} onClick={() => setPage(activePage - 1)}><ChevronLeft /></IconButton>
      <IconButton label="Next page" size="xsmall" disabled={first + size >= total} onClick={() => setPage(activePage + 1)}><ChevronRight /></IconButton>
    </div></footer>
  </section>;
}
