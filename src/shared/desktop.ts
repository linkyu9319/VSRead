export const DESKTOP_REQUEST = 'vsread:reader-request';
export const DESKTOP_REPLY = 'vsread:reader-reply';
export const DESKTOP_PREPARE_CLOSE = 'vsread:prepare-close';
export const DESKTOP_READY_TO_CLOSE = 'vsread:ready-to-close';

export interface DesktopBridge {
  postMessage(message: unknown): void;
  onMessage(callback: (message: unknown) => void): void;
  onPrepareClose(callback: () => void): void;
  readyToClose(): void;
}
