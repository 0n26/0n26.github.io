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
  const load = useCallback(
    (signal: AbortSignal) => catalog.getCatalog(query, page, signal, filters),
    [query, page, filters],
  );
  const results = useRequest(load);
  const references = useRequest(catalog.getCatalogFilters);

  const applyFilters = useCallback((nextFilters: CatalogFilters) => {
    setParams(catalogParams(query, 1, nextFilters));
  }, [query, setParams]);

  const changePage = useCallback((nextPage: number) => {
    setParams(catalogParams(query, nextPage, filters));
  }, [filters, query, setParams]);

  const search = useCallback((nextQuery: string, replace = false) => {
    setParams(catalogParams(nextQuery.trim(), 1, filters), { replace });
  }, [filters, setParams]);

  return { query, filtersKey, filters, results, references, search, applyFilters, changePage };
}