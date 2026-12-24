import type { AppSettings, Session, StreamEvent, UpdateEvent } from '../src/shared/contracts.js';
import type { ProAccount } from '../src/shared/pro.js';
import type { FolderPickPurpose, IPC_CHANNELS as IpcChannels } from '../src/shared/protocol.js';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/**
 * Duplicated from protocol.ts's IPC_CHANNELS (kept in sync by
 * protocol-contract.test.ts) rather than imported. Electron's sandboxed
 * preload uses its own restricted `require`, which cannot load protocol.ts's
 * compiled ES module output, or resolve a sibling JSON/CommonJS file by
 * relative path; only this preload script's own bundle is available.
 */
const IPC_CHANNELS: typeof IpcChannels = {
  showMenu: 'vera:showMenu',
  request: 'vera:request',
  cancelAnswer: 'vera:cancelAnswer',
  cancelRequest: 'vera:cancelRequest',
  skipConversion: 'vera:skipConversion',
  getSettings: 'vera:getSettings',
  saveSettings: 'vera:saveSettings',
  saveApiKey: 'vera:saveApiKey',
  clearApiKey: 'vera:clearApiKey',
  saveHfToken: 'vera:saveHfToken',
  clearHfToken: 'vera:clearHfToken',
  saveEnvSecret: 'vera:saveEnvSecret',
  clearEnvSecret: 'vera:clearEnvSecret',
  proGetAccount: 'vera:proGetAccount',
  proSignIn: 'vera:proSignIn',
  proSignOut: 'vera:proSignOut',
  proActivate: 'vera:proActivate',
  proClearKey: 'vera:proClearKey',
  proOpenPage: 'vera:proOpenPage',
  openHelpLink: 'vera:openHelpLink',
  checkForUpdates: 'vera:checkForUpdates',
  getUpdateStatus: 'vera:getUpdateStatus',
  installUpdate: 'vera:installUpdate',
  updateEvent: 'vera:updateEvent',
  proAccountChanged: 'vera:proAccountChanged',
  getSessions: 'vera:getSessions',
  saveSession: 'vera:saveSession',
  deleteSession: 'vera:deleteSession',
  listModes: 'vera:listModes',
  openModesFolder: 'vera:openModesFolder',
  listCommands: 'vera:listCommands',
  openCommandsFolder: 'vera:openCommandsFolder',
  pickArchive: 'vera:pickArchive',
  pickFolder: 'vera:pickFolder',
  listFolder: 'vera:listFolder',
  pathExists: 'vera:pathExists',
  showInFolder: 'vera:showInFolder',
  openPath: 'vera:openPath',
  openConvertLog: 'vera:openConvertLog',
  showConvertLogFolder: 'vera:showConvertLogFolder',
  getConvertLogPath: 'vera:getConvertLogPath',
  trashWorkspaceFile: 'vera:trashWorkspaceFile',
  setWatchedFolders: 'vera:setWatchedFolders',
  pickPdf: 'vera:pickPdf',
  saveAny: 'vera:saveAny',
  saveTextFile: 'vera:saveTextFile',
  openTextFile: 'vera:openTextFile',
  pickPluginConfigFile: 'vera:pickPluginConfigFile',
  readPluginConfigFile: 'vera:readPluginConfigFile',
  writePluginConfigFile: 'vera:writePluginConfigFile',
  openTarget: 'vera:openTarget',
  openTargetReady: 'vera:openTargetReady',
  openSettings: 'vera:openSettings',
  folderChanged: 'vera:folderChanged',
  answerEvent: 'vera:answerEvent',
  serviceGetStatus: 'vera:serviceGetStatus',
  serviceSave: 'vera:serviceSave',
  serviceStart: 'vera:serviceStart',
  serviceStop: 'vera:serviceStop',
  serviceRotateToken: 'vera:serviceRotateToken',
  serviceEvent: 'vera:serviceEvent',
  relaySetRouting: 'vera:relaySetRouting',
  relayRenameDevice: 'vera:relayRenameDevice',
  relayForgetDevice: 'vera:relayForgetDevice',
  relayRefreshDevices: 'vera:relayRefreshDevices',
  shareArchive: 'vera:shareArchive',
  saveDroppedFile: 'vera:saveDroppedFile',
  saveDraftAs: 'vera:saveDraftAs',
  readDraft: 'vera:readDraft',
  syncLibrary: 'vera:syncLibrary',
  librarySync: 'vera:librarySync',
  librarySyncProgress: 'vera:librarySyncProgress',
  librarySyncStatus: 'vera:librarySyncStatus',
  pluginsList: 'vera:pluginsList',
  pluginsInstall: 'vera:pluginsInstall',
  pluginsRemove: 'vera:pluginsRemove',
  openPluginsFolder: 'vera:openPluginsFolder',
  pluginsChooseEnvironment: 'vera:pluginsChooseEnvironment',
  pluginsClearEnvironment: 'vera:pluginsClearEnvironment',
};

contextBridge.exposeInMainWorld('vera', {
  platform: process.platform,
  showMenu: (menuId: string, x: number, y: number) => ipcRenderer.invoke(IPC_CHANNELS.showMenu, menuId, x, y),
  request: (payload: Record<string, unknown>, requestId?: string) => ipcRenderer.invoke(IPC_CHANNELS.request, payload, requestId),
  cancelAnswer: (requestId: string) => ipcRenderer.invoke(IPC_CHANNELS.cancelAnswer, requestId),
  cancelRequest: (requestId: string) => ipcRenderer.invoke(IPC_CHANNELS.cancelRequest, requestId),
  skipConversion: (requestId: string) => ipcRenderer.invoke(IPC_CHANNELS.skipConversion, requestId),
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.getSettings),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke(IPC_CHANNELS.saveSettings, settings),
  saveApiKey: (providerId: string, apiKey: string) => ipcRenderer.invoke(IPC_CHANNELS.saveApiKey, providerId, apiKey),
  clearApiKey: (providerId: string) => ipcRenderer.invoke(IPC_CHANNELS.clearApiKey, providerId),
  saveHfToken: (token: string) => ipcRenderer.invoke(IPC_CHANNELS.saveHfToken, token),
  clearHfToken: () => ipcRenderer.invoke(IPC_CHANNELS.clearHfToken),
  saveEnvSecret: (name: string, value: string) => ipcRenderer.invoke(IPC_CHANNELS.saveEnvSecret, name, value),
  clearEnvSecret: (name: string) => ipcRenderer.invoke(IPC_CHANNELS.clearEnvSecret, name),
  proGetAccount: () => ipcRenderer.invoke(IPC_CHANNELS.proGetAccount),
  proSignIn: () => ipcRenderer.invoke(IPC_CHANNELS.proSignIn),
  proSignOut: () => ipcRenderer.invoke(IPC_CHANNELS.proSignOut),
  proActivate: () => ipcRenderer.invoke(IPC_CHANNELS.proActivate),
  proClearKey: () => ipcRenderer.invoke(IPC_CHANNELS.proClearKey),
  proOpenPage: (page: 'pricing' | 'account') => ipcRenderer.invoke(IPC_CHANNELS.proOpenPage, page),
  openHelpLink: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.openHelpLink, id),
  checkForUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.checkForUpdates),
  getUpdateStatus: () => ipcRenderer.invoke(IPC_CHANNELS.getUpdateStatus),
  installUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.installUpdate),
  onUpdateEvent: (callback: (event: UpdateEvent) => void) => {
    const listener = (_event: unknown, event: UpdateEvent) => callback(event);
    ipcRenderer.on(IPC_CHANNELS.updateEvent, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.updateEvent, listener);
  },
  onProAccountChanged: (callback: (account: ProAccount) => void) => {
    const listener = (_event: unknown, account: ProAccount) => callback(account);
    ipcRenderer.on(IPC_CHANNELS.proAccountChanged, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.proAccountChanged, listener);
  },
  getSessions: () => ipcRenderer.invoke(IPC_CHANNELS.getSessions),
  saveSession: (session: Session) => ipcRenderer.invoke(IPC_CHANNELS.saveSession, session),
  deleteSession: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.deleteSession, id),
  listModes: () => ipcRenderer.invoke(IPC_CHANNELS.listModes),
  openModesFolder: () => ipcRenderer.invoke(IPC_CHANNELS.openModesFolder),
  listCommands: () => ipcRenderer.invoke(IPC_CHANNELS.listCommands),
  openCommandsFolder: () => ipcRenderer.invoke(IPC_CHANNELS.openCommandsFolder),
  pluginsList: () => ipcRenderer.invoke(IPC_CHANNELS.pluginsList),
  pluginsInstall: () => ipcRenderer.invoke(IPC_CHANNELS.pluginsInstall),
  pluginsRemove: (name: string) => ipcRenderer.invoke(IPC_CHANNELS.pluginsRemove, name),
  openPluginsFolder: () => ipcRenderer.invoke(IPC_CHANNELS.openPluginsFolder),
  pluginsChooseEnvironment: () => ipcRenderer.invoke(IPC_CHANNELS.pluginsChooseEnvironment),
  pluginsClearEnvironment: () => ipcRenderer.invoke(IPC_CHANNELS.pluginsClearEnvironment),
  pickArchive: () => ipcRenderer.invoke(IPC_CHANNELS.pickArchive),
  pickFolder: (purpose?: FolderPickPurpose, defaultPath?: string) => ipcRenderer.invoke(IPC_CHANNELS.pickFolder, purpose, defaultPath),
  listFolder: (dir: string) => ipcRenderer.invoke(IPC_CHANNELS.listFolder, dir),
  pathExists: (targetPath: string) => ipcRenderer.invoke(IPC_CHANNELS.pathExists, targetPath),
  showInFolder: (targetPath: string) => ipcRenderer.invoke(IPC_CHANNELS.showInFolder, targetPath),
  openPath: (targetPath: string) => ipcRenderer.invoke(IPC_CHANNELS.openPath, targetPath),
  openConvertLog: () => ipcRenderer.invoke(IPC_CHANNELS.openConvertLog),
  showConvertLogFolder: () => ipcRenderer.invoke(IPC_CHANNELS.showConvertLogFolder),
  getConvertLogPath: () => ipcRenderer.invoke(IPC_CHANNELS.getConvertLogPath),
  trashWorkspaceFile: (filePath: string, folderPath: string) => ipcRenderer.invoke(IPC_CHANNELS.trashWorkspaceFile, filePath, folderPath),
  setWatchedFolders: (paths: string[]) => ipcRenderer.invoke(IPC_CHANNELS.setWatchedFolders, paths),
  syncLibrary: (folderPath: string, requestId?: string) => ipcRenderer.invoke(IPC_CHANNELS.syncLibrary, folderPath, requestId),
  librarySyncStatus: () => ipcRenderer.invoke(IPC_CHANNELS.librarySyncStatus),
  shareArchive: (archivePath: string) => ipcRenderer.invoke(IPC_CHANNELS.shareArchive, archivePath),
  pathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  saveDroppedFile: (name: string, data: ArrayBuffer) => ipcRenderer.invoke(IPC_CHANNELS.saveDroppedFile, name, data),
  saveDraftAs: (sourcePath: string, suggestedName: string) => ipcRenderer.invoke(IPC_CHANNELS.saveDraftAs, sourcePath, suggestedName),
  readDraft: (sourcePath: string) => ipcRenderer.invoke(IPC_CHANNELS.readDraft, sourcePath),
  pickPdf: () => ipcRenderer.invoke(IPC_CHANNELS.pickPdf),
  saveAny: () => ipcRenderer.invoke(IPC_CHANNELS.saveAny),
  saveTextFile: (suggestedName: string, contents: string) => ipcRenderer.invoke(IPC_CHANNELS.saveTextFile, suggestedName, contents),
  openTextFile: () => ipcRenderer.invoke(IPC_CHANNELS.openTextFile),
  pickPluginConfigFile: () => ipcRenderer.invoke(IPC_CHANNELS.pickPluginConfigFile),
  readPluginConfigFile: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.readPluginConfigFile, filePath),
  writePluginConfigFile: (filePath: string, contents: string) => ipcRenderer.invoke(IPC_CHANNELS.writePluginConfigFile, filePath, contents),
  openTargetReady: () => ipcRenderer.invoke(IPC_CHANNELS.openTargetReady),
  onOpenTarget: (callback: (path: string, kind?: 'library' | 'folder') => void) => {
    const listener = (_event: unknown, path: string, kind?: 'library' | 'folder') => callback(path, kind);
    ipcRenderer.on(IPC_CHANNELS.openTarget, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.openTarget, listener);
  },
  onOpenSettings: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on(IPC_CHANNELS.openSettings, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.openSettings, listener);
  },
  onFolderChanged: (callback: (path: string) => void) => {
    const listener = (_event: unknown, path: string) => callback(path);
    ipcRenderer.on(IPC_CHANNELS.folderChanged, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.folderChanged, listener);
  },
  onLibrarySync: (callback: (folderPath: string, report: unknown, requestId?: string) => void) => {
    const listener = (_event: unknown, folderPath: string, report: unknown, requestId?: string) => (
      callback(folderPath, report, requestId)
    );
    ipcRenderer.on(IPC_CHANNELS.librarySync, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.librarySync, listener);
  },
  onLibrarySyncProgress: (callback: (folderPath: string, requestId: string, event: StreamEvent) => void) => {
    const listener = (_event: unknown, folderPath: string, requestId: string, event: StreamEvent) => (
      callback(folderPath, requestId, event)
    );
    ipcRenderer.on(IPC_CHANNELS.librarySyncProgress, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.librarySyncProgress, listener);
  },
  onAnswerEvent: (callback: (data: StreamEvent) => void) => {
    const listener = (_event: unknown, data: StreamEvent) => callback(data);
    ipcRenderer.on(IPC_CHANNELS.answerEvent, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.answerEvent, listener);
  },
  serviceGetStatus: () => ipcRenderer.invoke(IPC_CHANNELS.serviceGetStatus),
  serviceSave: (config: { enabled?: boolean; libraryRoots?: string[]; libraryNames?: Record<string, string>; port?: number; cloudEnabled?: boolean }) =>
    ipcRenderer.invoke(IPC_CHANNELS.serviceSave, config),
  serviceStart: () => ipcRenderer.invoke(IPC_CHANNELS.serviceStart),
  serviceStop: () => ipcRenderer.invoke(IPC_CHANNELS.serviceStop),
  serviceRotateToken: () => ipcRenderer.invoke(IPC_CHANNELS.serviceRotateToken),
  onServiceEvent: (callback: (status: unknown) => void) => {
    const listener = (_event: unknown, status: unknown) => callback(status);
    ipcRenderer.on(IPC_CHANNELS.serviceEvent, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.serviceEvent, listener);
  },
  relaySetRouting: (routing: { mode: 'auto' | 'pinned'; deviceId?: string }) =>
    ipcRenderer.invoke(IPC_CHANNELS.relaySetRouting, routing),
  relayRenameDevice: (name: string) => ipcRenderer.invoke(IPC_CHANNELS.relayRenameDevice, name),
  relayForgetDevice: (deviceId: string) => ipcRenderer.invoke(IPC_CHANNELS.relayForgetDevice, deviceId),
  relayRefreshDevices: () => ipcRenderer.invoke(IPC_CHANNELS.relayRefreshDevices),
});
