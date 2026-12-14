import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { catalog } from '../../catalog';
import type { CatalogFilters } from '../../sources/source';
import { catalogParams, filterKey, parseCatalogFilters, positiveParam } from '../../routes/catalogFilters';
import { useRequest } from '../../hooks/useRequest';

export function useCatalogSearch() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q')?.trim() ?? '';
  const page = positiveParam(params.get('page')) ?? 1;
  const filtersKey = filterKey(params);
  const filters = useMemo(() => parseCatalogFilters(new URLSearchParams(filtersKey)), [filtersKey]);
  const lib = params.get('lib') ?? '';
  const access = lib ? catalog.getTitleAccess(lib) : undefined;
  const load = useCallback((signal: AbortSignal) => (access?.getCatalog
    ? access.getCatalog(query, page, signal)
    : catalog.getCatalog(query, page, signal, filters)), [access, query, page, filters]);
  const results = useRequest(load);
  const references = useRequest(catalog.getCatalogFilters);

  const applyFilters = useCallback((nextFilters: CatalogFilters) => {
    setParams(catalogParams(query, 1, nextFilters));
  }, [query, setParams]);

  const changePage = useCallback((nextPage: number) => {
    const next = catalogParams(query, nextPage, filters);
    if (lib) next.set('lib', lib);
    setParams(next);
  }, [filters, query, setParams, lib]);

  const changeLibrary = useCallback((next: string) => {
    const nextParams = new URLSearchParams();
    if (query) nextParams.set('q', query);
    if (next) nextParams.set('lib', next);
    setParams(nextParams);
  }, [query, setParams]);

  const search = useCallback((nextQuery: string, replace = false) => {
    const next = catalogParams(nextQuery.trim(), 1, filters);
    if (lib) next.set('lib', lib);
    setParams(next, { replace });
  }, [filters, setParams, lib]);

  return { query, filtersKey, filters, results, references, search, applyFilters, changePage, lib, changeLibrary };
}
