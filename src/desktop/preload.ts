import { contextBridge, ipcRenderer } from 'electron';
import { DESKTOP_PREPARE_CLOSE, DESKTOP_READY_TO_CLOSE, DESKTOP_REPLY, DESKTOP_REQUEST, type DesktopBridge } from '../shared/desktop';

const bridge: DesktopBridge = {
  postMessage: message => ipcRenderer.send(DESKTOP_REQUEST, message),
  onMessage: callback => { ipcRenderer.on(DESKTOP_REPLY, (_event, message: unknown) => callback(message)); },
  onPrepareClose: callback => { ipcRenderer.on(DESKTOP_PREPARE_CLOSE, () => callback()); },
  readyToClose: () => ipcRenderer.send(DESKTOP_READY_TO_CLOSE),
};

contextBridge.exposeInMainWorld('vsreadDesktop', bridge);
