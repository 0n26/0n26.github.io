import { directSources, indexedSources } from '../sources';
import { isReadableSource } from '../sources/source';
import { createCatalog } from './catalog';
import { gatewayReadableSource, gatewaySource } from './gatewaySource';
import { loadCatalogIndex } from './loadCatalogIndex';

export const catalog = createCatalog(
  indexedSources.map(({ source }) => gatewaySource(source)),
  loadCatalogIndex,
  directSources.map((source) => isReadableSource(source) ? gatewayReadableSource(source) : gatewaySource(source)),
);
