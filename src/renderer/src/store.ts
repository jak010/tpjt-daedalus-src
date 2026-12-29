import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { Api } from '../../shared/api'
import type {
  AppEvent, ConnState, Health, Forward, ForwardStatus, HostGroup, HostView, KnownHost, Prompt, Topology, Transfer
} from '../../shared/types'

declare global {
  interface Window {
    api: Api
  }
}
export const api = window.api

export interface TermTab {
  id: string
  hostId: string
  title: string
  /** 다시 연결할 때마다 새 값이 되어 터미널을 새로 연다. */
  session: string
  state: 'connecting' | 'open' | 'closed'
  error?: string
}
export type View = 'hosts' | 'groups' | 'topology' | 'forwards' | 'known'

export interface Dialog {
  title: string
  message?: string
  confirm: string
  danger?: boolean
  input?: { label: string; value: string }
  resolve(value: string | null): void
}

interface State {
  hosts: HostView[]
  groups: HostGroup[]
  topologies: Topology[]
  forwards: Forward[]
  forwardStatus: Record<string, ForwardStatus>
  knownHosts: KnownHost[]
  connections: Record<string, ConnState>
  transfers: Transfer[]
  prompts: Prompt[]
  canStoreSecrets: boolean
  mac: boolean

  /** 'home', 'sftp' 또는 터미널 탭 id */
  active: string
  view: View
  topologyId: string | null
  tabs: TermTab[]
  switcher: boolean
  health: Record<string, Health>
  /** 호스트 상태를 주기적으로 확인할지 */
  healthOn: boolean
  healthBusy: boolean
  /** 화면 전체의 크기. 1이 100% */
  zoom: number
  /** 다른 화면에서 SFTP로 열어 달라고 한 호스트. SFTP 화면이 처리하고 비운다. */
  sftpRequest: string | null
  dialog: Dialog | null
  toast: { text: string; error: boolean; key: number } | null
}

export const useApp = create<State>(() => ({
  hosts: [], groups: [], topologies: [], forwards: [], forwardStatus: {}, knownHosts: [], connections: {}, transfers: [], prompts: [],
  canStoreSecrets: true, mac: true,
  active: 'home', view: 'hosts', topologyId: null, tabs: [], switcher: false, health: {}, healthOn: localStorage.getItem('health') !== 'off', healthBusy: false, zoom: 1, sftpRequest: null, dialog: null, toast: null
}))
/** 필요한 값만 구독한다. 전송 진행률 같은 잦은 변경에 상관없는 화면이 다시 그려지지 않게 한다. */
export const usePick = <K extends keyof State>(...keys: K[]): Pick<State, K> =>
  useApp(useShallow((s) => Object.fromEntries(keys.map((k) => [k, s[k]])) as Pick<State, K>))
const set = useApp.setState
const get = useApp.getState

const listeners = new Set<(event: AppEvent) => void>()
export const onEvent = (fn: (event: AppEvent) => void): (() => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// --- 상태 확인 ---
const HEALTH_INTERVAL = 60_000
export async function checkHealth(ids?: string[]): Promise<void> {
  if (!get().healthOn) return
  if (!ids) set({ healthBusy: true })
  await attempt(api.healthCheck(ids))
  if (!ids) set({ healthBusy: false })
}
export function setHealthOn(on: boolean): void {
  localStorage.setItem('health', on ? 'on' : 'off')
  set({ healthOn: on, health: {} })
  void checkHealth()
}

export const ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75]
export function setZoom(zoom: number): void {
  set({ zoom })
  localStorage.setItem('zoom', String(zoom))
  document.documentElement.style.setProperty('--zoom', String(zoom))
  void attempt(api.zoomSet(zoom))
}
export function stepZoom(step: 1 | -1 | 0): void {
  const i = ZOOMS.indexOf(get().zoom)
  setZoom(step ? ZOOMS[Math.min(Math.max(i + step, 0), ZOOMS.length - 1)] : 1)
}

export async function start(): Promise<void> {
  api.on((event) => {
    handle(event)
    for (const fn of listeners) fn(event)
  })
  const zoom = Number(localStorage.getItem('zoom'))
  setZoom(ZOOMS.includes(zoom) ? zoom : 1)
  const b = await api.bootstrap()
  set({
    hosts: b.hosts,
    groups: b.groups,
    topologies: b.topologies,
    topologyId: b.topologies[0]?.id ?? null,
    forwards: b.forwards,
    forwardStatus: Object.fromEntries(b.forwardStatus.map((s) => [s.id, s])),
    knownHosts: b.knownHosts,
    connections: b.connections,
    canStoreSecrets: b.canStoreSecrets,
    mac: b.platform === 'darwin'
  })
  document.documentElement.dataset.platform = b.platform
  if (b.warning) toast(b.warning, true)
  let checked = Date.now()
  const tick = (force = false): void => {
    // 창을 보고 있지 않을 때는 서버에 연결하지 않는다.
    if (document.visibilityState !== 'visible' || (!force && Date.now() - checked < HEALTH_INTERVAL)) return
    checked = Date.now()
    void checkHealth()
  }
  tick(true)
  setInterval(() => tick(), 5000)
}

function handle(e: AppEvent): void {
  switch (e.t) {
    case 'hosts': return void reloadHosts()
    case 'health': return set((s) => (s.healthOn ? { health: { ...s.health, [e.hostId]: e.health } } : s))
    case 'zoom': return stepZoom(e.step)
    case 'knownHosts': return void api.knownHostsList().then((knownHosts) => set({ knownHosts }))
    case 'conn': {
      set((s) => ({ connections: { ...s.connections, [e.hostId]: e.state } }))
      // 점프 호스트의 연결이 바뀌면 그 뒤의 호스트를 확인할 수 있는지도 바뀐다.
      const behind = get().hosts.filter((h) => h.jumpHostId === e.hostId).map((h) => h.id)
      if (e.state !== 'connecting') void checkHealth([e.hostId, ...behind])
      return
    }
    case 'forward': return set((s) => ({ forwardStatus: { ...s.forwardStatus, [e.status.id]: e.status } }))
    case 'prompt': return set((s) => ({ prompts: [...s.prompts, e.prompt] }))
    case 'prompt:cancel': return set((s) => ({ prompts: s.prompts.filter((p) => p.id !== e.id) }))
    case 'term:exit':
      return set((s) => ({ tabs: s.tabs.map((t) => (t.session === e.id ? { ...t, state: 'closed', error: e.error } : t)) }))
    case 'transfer':
      return set((s) => ({
        transfers: s.transfers.some((t) => t.id === e.transfer.id)
          ? s.transfers.map((t) => (t.id === e.transfer.id ? e.transfer : t))
          : [...s.transfers, e.transfer]
      }))
  }
}

export const reloadHosts = async (): Promise<void> => {
  const [hosts, groups] = await Promise.all([api.hostsList(), api.groupsList()])
  set({ hosts, groups })
}

let toastKey = 0
export function toast(text: string, error = false): void {
  const key = ++toastKey
  set({ toast: { text, error, key } })
  setTimeout(() => get().toast?.key === key && set({ toast: null }), error ? 7000 : 3000)
}
/** 실패를 알림으로 보여주고 성공 여부를 돌려준다. */
export async function attempt(work: Promise<unknown>, success?: string): Promise<boolean> {
  try {
    await work
    if (success) toast(success)
    return true
  } catch (err) {
    toast((err as Error).message, true)
    return false
  }
}

const ask = (dialog: Omit<Dialog, 'resolve'>): Promise<string | null> =>
  new Promise((resolve) => set({ dialog: { ...dialog, resolve: (v) => (set({ dialog: null }), resolve(v)) } }))
export const confirm = async (title: string, message: string, action: string): Promise<boolean> =>
  (await ask({ title, message, confirm: action, danger: true })) !== null
export const askText = (title: string, label: string, value: string, action: string): Promise<string | null> =>
  ask({ title, confirm: action, input: { label, value } })

// --- terminal tabs ---
export function openTerminal(hostId: string): void {
  const host = get().hosts.find((h) => h.id === hostId)
  if (!host) return toast('삭제된 호스트입니다.', true)
  const id = crypto.randomUUID()
  set((s) => ({
    tabs: [...s.tabs, { id, hostId, title: host.label, session: crypto.randomUUID(), state: 'connecting' }],
    active: id,
    switcher: false
  }))
}
export const openSftp = (hostId: string): void => set({ active: 'sftp', sftpRequest: hostId })
export function reconnect(tabId: string): void {
  set((s) => ({
    tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, session: crypto.randomUUID(), state: 'connecting', error: undefined } : t))
  }))
}
export function setTab(session: string, patch: Partial<TermTab>): void {
  set((s) => ({ tabs: s.tabs.map((t) => (t.session === session ? { ...t, ...patch } : t)) }))
}
export async function closeTab(id: string): Promise<void> {
  const tab = get().tabs.find((t) => t.id === id)
  if (!tab) return
  if (tab.state === 'open' && !(await confirm(`"${tab.title}" 터미널을 닫을까요?`, '실행 중인 작업이 종료됩니다.', '닫기'))) return
  set((s) => {
    const i = s.tabs.findIndex((t) => t.id === id)
    const tabs = s.tabs.filter((t) => t.id !== id)
    return { tabs, active: s.active === id ? (tabs[Math.min(i, tabs.length - 1)]?.id ?? 'home') : s.active }
  })
}

// --- topologies ---
export function putTopology(topology: Topology): void {
  set((s) => ({
    topologies: s.topologies.some((t) => t.id === topology.id)
      ? s.topologies.map((t) => (t.id === topology.id ? topology : t))
      : [...s.topologies, topology]
  }))
  void attempt(api.topologySave(topology))
}
export function createTopology(): void {
  const topology: Topology = {
    id: crypto.randomUUID(), name: `토폴로지 ${get().topologies.length + 1}`, nodes: [], edges: [], updatedAt: Date.now()
  }
  putTopology(topology)
  set({ topologyId: topology.id })
}
