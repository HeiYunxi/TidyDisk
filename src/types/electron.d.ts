import type { TidyApi } from '../../electron/preload';

declare global {
  interface Window {
    tidyApi: TidyApi;
  }
}

export * from '../../electron/core/types';
