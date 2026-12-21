import type { Plugin } from 'vite';

export interface ReleaseManifestMeta {
  version: string;
  buildId?: string;
  channel: string;
  builtAt: string;
  apiContract: number;
  schemas: Record<string, number>;
}

export declare function releaseManifestPlugin(
  meta: ReleaseManifestMeta,
  publicDir: string,
): Plugin;
