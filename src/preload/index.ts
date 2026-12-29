import { contextBridge, ipcRenderer } from 'electron'
import { METHODS } from '../shared/api'

const api: Record<string, unknown> = {
  on(listener: (event: unknown) => void) {
    const wrapped = (_: unknown, event: unknown): void => listener(event)
    ipcRenderer.on('event', wrapped)
    return () => ipcRenderer.off('event', wrapped)
  }
}
for (const name of METHODS) {
  api[name] = async (...args: unknown[]) => {
    const result = await ipcRenderer.invoke(`api:${name}`, ...args)
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
}
contextBridge.exposeInMainWorld('api', api)
