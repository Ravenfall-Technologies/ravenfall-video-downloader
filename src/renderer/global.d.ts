import type { RavenfallApi } from '../shared/ipc';

declare global {
  interface Window {
    ravenfall: RavenfallApi;
  }
}

export {};
