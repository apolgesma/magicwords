import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  API_METHODS,
  MASS_PROGRESS_CHANNEL,
  AI_STREAM_CHANNEL,
  AI_PROGRESS_CHANNEL,
  BULK_CHANNEL,
  COMMAND_CHANNEL,
  UPDATE_CHANNEL,
  channel,
  type MagicWordsApi,
  type MagicWordsEvents
} from '../shared/api'

// The only door between the web page and the main process. Every method is a plain
// request/response call to a handler that validates its input in the main process.
const api = Object.fromEntries(
  API_METHODS.map((m) => [m, (...args: unknown[]) => ipcRenderer.invoke(channel(m), ...args)])
) as unknown as MagicWordsApi

function subscribe<T>(channelName: string, cb: (payload: T) => void): () => void {
  const handler = (_e: unknown, payload: T): void => cb(payload)
  ipcRenderer.on(channelName, handler)
  return () => ipcRenderer.removeListener(channelName, handler)
}

const events: MagicWordsEvents = {
  onMassProgress: (cb) => {
    const handler = (_e: unknown, p: Parameters<typeof cb>[0]): void => cb(p)
    ipcRenderer.on(MASS_PROGRESS_CHANNEL, handler)
    return () => ipcRenderer.removeListener(MASS_PROGRESS_CHANNEL, handler)
  },
  onAiStream: (cb) => subscribe(AI_STREAM_CHANNEL, cb),
  onAiProgress: (cb) => subscribe(AI_PROGRESS_CHANNEL, cb),
  onBulkUpdate: (cb) => subscribe(BULK_CHANNEL, cb),
  onCommand: (cb) => subscribe(COMMAND_CHANNEL, cb),
  onUpdateStatus: (cb) => subscribe(UPDATE_CHANNEL, cb),
  pathForFile: (file) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('mw', { ...api, ...events })
