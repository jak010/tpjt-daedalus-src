import { useMemo } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { Api } from '../../shared/api'
import type {
  AppEvent, AuthTemplateView, ConnState, Health, Forward, ForwardStatus, HostGroup, HostView, KnownHost, Prompt, Topology, Transfer, Order
} from '../../shared/types'
import { byOrder, moved } from './order'
import { paneIds, removePane, setRatio, splitPane, type Layout, type Split } from './layout'

declare global {
  interface Window {
    api: Api
  }
}
export const api = window.api

/** 터미널 하나. 탭을 나누면 한 탭에 여러 개가 들어간다. */
export interface TermPane {
  id: string
  hostId: string
  title: string
  /** 다시 연결할 때마다 새 값이 되어 터미널을 새로 연다. */
  session: string
  state: 'connecting' | 'open' | 'closed'
  error?: string
}
export interface TermTab {
  id: string
  layout: Layout
  /** 입력을 받는 화면 */
  focus: string
}
export type View = 'hosts' | 'groups' | 'topology' | 'forwards' | 'auths' | 'known' | 'sftp' | 'tools'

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
  auths: AuthTemplateView[]
  order?: Order
  topologies: Topology[]
  forwards: Forward[]
  forwardStatus: Record<string, ForwardStatus>
  knownHosts: KnownHost[]
  connections: Record<string, ConnState>
  transfers: Transfer[]
  prompts: Prompt[]
  canStoreSecrets: boolean
  mac: boolean

  /** 'home' 또는 터미널 탭 id */
  active: string
  view: View
  /** 편집 중인 토폴로지. 없으면 갤러리를 보여준다. */
  topologyId: string | null
  /** 앱을 켠 뒤로 고친 토폴로지 */
  worked: string[]
  /** 이번에 저장한 토폴로지의 결과. saved는 파일에 쓴 것을 확인한 뒤에만 된다. */
  saves: Record<string, { state: 'saving' | 'saved' | 'failed'; at: number }>
  /** 고쳤지만 아직 저장을 시작하지 않은, 편집 중인 토폴로지 */
  unsaved: string | null
  tabs: TermTab[]
  panes: TermPane[]
  switcher: boolean
  health: Record<string, Health>
  /** 호스트 상태를 주기적으로 확인할지 */
  healthOn: boolean
  healthBusy: boolean
  /** 호스트 카드와 토폴로지 그림에 메모를 보여줄지. 화면마다 따로 정한다. */
  hostMemo: boolean
  topoMemo: boolean
  /** 화면 전체의 크기. 1이 100% */
  zoom: number
  /** 다른 화면에서 SFTP로 열어 달라고 한 호스트. SFTP 화면이 처리하고 비운다. */
  sftpRequest: string | null
  dialog: Dialog | null
  toast: { text: string; error: boolean; key: number } | null
}

export const useApp = create<State>(() => ({
  hosts: [], groups: [], auths: [], topologies: [], forwards: [], forwardStatus: {}, knownHosts: [], connections: {}, transfers: [], prompts: [],
  canStoreSecrets: true, mac: true,
  active: 'home', view: 'hosts', topologyId: null, worked: [], saves: {}, unsaved: null, tabs: [], panes: [], switcher: false, health: {}, healthOn: localStorage.getItem('health') !== 'off', healthBusy: false, hostMemo: localStorage.getItem('hostMemo') !== 'off', topoMemo: localStorage.getItem('topoMemo') !== 'off', zoom: 1, sftpRequest: null, dialog: null, toast: null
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

// --- 메모 표시 ---
export function setMemoShown(where: 'hostMemo' | 'topoMemo', on: boolean): void {
  localStorage.setItem(where, on ? 'on' : 'off')
  set({ [where]: on })
}
const forDrawing = (hosts: HostView[], memo: boolean): HostView[] => (memo ? hosts : hosts.map((h) => (h.memo ? { ...h, memo: undefined } : h)))
/** 그림에 놓을 호스트. 메모를 숨기면 메모가 없는 것으로 보고 카드 크기와 배치를 정한다. */
export const drawnHosts = (): HostView[] => forDrawing(get().hosts, get().topoMemo)
export function useDrawnHosts(): HostView[] {
  const { hosts, topoMemo } = usePick('hosts', 'topoMemo')
  return useMemo(() => forDrawing(hosts, topoMemo), [hosts, topoMemo])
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
    auths: b.auths,
    order: b.order,
    topologies: b.topologies,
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
      return set((s) => ({ panes: s.panes.map((p) => (p.session === e.id ? { ...p, state: 'closed', error: e.error } : p)) }))
    case 'transfer':
      return set((s) => ({
        transfers: s.transfers.some((t) => t.id === e.transfer.id)
          ? s.transfers.map((t) => (t.id === e.transfer.id ? e.transfer : t))
          : [...s.transfers, e.transfer]
      }))
  }
}

export const reloadHosts = async (): Promise<void> => {
  const [hosts, groups, auths] = await Promise.all([api.hostsList(), api.groupsList(), api.authsList()])
  set({ hosts, groups, auths })
}

/** 정렬 방식을 바꾼다. 처음 직접 정렬로 바꿀 때는 보던 이름순에서 시작한다. */
export function setOrder(order: Order): void {
  const { hosts, groups, order: before } = get()
  const seed = order === 'manual' && !before ? { hosts: byOrder(hosts, (h) => h.label), groups: byOrder(groups, (g) => g.name) } : {}
  set({ ...seed, order })
  void attempt(api.orderSave({ order, hosts: seed.hosts?.map((h) => h.id), groups: seed.groups?.map((g) => g.id) }))
}
/** 호스트나 그룹을 target의 앞이나 뒤로 옮긴다. */
export async function moveItem(kind: 'hosts' | 'groups', id: string, target: string, after: boolean): Promise<void> {
  const ids = moved(get()[kind].map((x) => x.id), id, target, after)
  const arrange = <T extends { id: string }>(items: T[]): T[] => {
    const byId = new Map(items.map((x) => [x.id, x]))
    return ids.map((x) => byId.get(x)!)
  }
  set((s) => (kind === 'hosts' ? { hosts: arrange(s.hosts) } : { groups: arrange(s.groups) }))
  if (!(await attempt(api.orderSave({ [kind]: ids })))) await reloadHosts()
}

/** 설정 파일을 적용한 뒤 저장된 데이터를 모두 다시 읽는다. */
export const reloadSetup = async (): Promise<void> => {
  const { hosts, groups, auths, order, topologies, forwards } = await api.bootstrap()
  set((s) => ({ hosts, groups, auths, order, topologies, forwards, topologyId: topologies.some((t) => t.id === s.topologyId) ? s.topologyId : null }))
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
/** 새 탭으로 열거나, 보고 있는 터미널을 나눠 그 옆이나 아래에 연다. */
export type Where = 'tab' | Split['dir']
const MIN_PANE = { row: 200, col: 120 }

export function openTerminal(hostId: string, where: Where = 'tab'): void {
  const host = get().hosts.find((h) => h.id === hostId)
  if (!host) return toast('삭제된 호스트입니다.', true)
  const id = crypto.randomUUID()
  const pane: TermPane = { id, hostId, title: host.label, session: crypto.randomUUID(), state: 'connecting' }
  const tab = where === 'tab' ? undefined : activeTab()
  if (!tab || where === 'tab') {
    const tabId = crypto.randomUUID()
    set((s) => ({ panes: [...s.panes, pane], tabs: [...s.tabs, { id: tabId, layout: id, focus: id }], active: tabId, switcher: false }))
    return
  }
  const box = document.querySelector(`[data-pane="${tab.focus}"]`)
  if (box && (where === 'row' ? box.clientWidth : box.clientHeight) / 2 < MIN_PANE[where]) return toast('화면이 좁아 더 나눌 수 없습니다.', true)
  set((s) => ({ panes: [...s.panes, pane], switcher: false }))
  patchTab(tab.id, (t) => ({ layout: splitPane(t.layout, t.focus, where, id, crypto.randomUUID()), focus: id }))
}
export const activeTab = (): TermTab | undefined => get().tabs.find((t) => t.id === get().active)
const patchTab = (id: string, change: (tab: TermTab) => Partial<TermTab>): void =>
  set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...change(t) } : t)) }))

/** 보고 있는 화면과 같은 호스트로 나눈다. 연결을 함께 쓰므로 다시 로그인하지 않는다. */
export function splitActive(dir: Split['dir']): void {
  const pane = get().panes.find((p) => p.id === activeTab()?.focus)
  if (pane) openTerminal(pane.hostId, dir)
}
export function focusPane(tabId: string, paneId: string): void {
  if (get().tabs.find((t) => t.id === tabId)?.focus !== paneId) patchTab(tabId, () => ({ focus: paneId }))
}
export function stepPane(step: 1 | -1): void {
  const tab = activeTab()
  if (!tab) return
  const ids = paneIds(tab.layout)
  focusPane(tab.id, ids[(ids.indexOf(tab.focus) + step + ids.length) % ids.length])
}
export const resizeSplit = (tabId: string, splitId: string, ratio: number): void =>
  patchTab(tabId, (t) => ({ layout: setRatio(t.layout, splitId, ratio) }))

export const openSftp = (hostId: string): void => set({ active: 'home', view: 'sftp', sftpRequest: hostId })
export function reconnect(paneId: string): void {
  set((s) => ({
    panes: s.panes.map((p) => (p.id === paneId ? { ...p, session: crypto.randomUUID(), state: 'connecting', error: undefined } : p))
  }))
}
export function setPane(session: string, patch: Partial<TermPane>): void {
  set((s) => ({ panes: s.panes.map((p) => (p.session === session ? { ...p, ...patch } : p)) }))
}
export async function closePane(id: string): Promise<void> {
  const pane = get().panes.find((p) => p.id === id)
  if (!pane) return
  if (pane.state === 'open' && !(await confirm(`"${pane.title}" 터미널을 닫을까요?`, '실행 중인 작업이 종료됩니다.', '닫기'))) return
  drop([id])
}
export async function closeTab(id: string): Promise<void> {
  const tab = get().tabs.find((t) => t.id === id)
  if (!tab) return
  const ids = paneIds(tab.layout)
  if (ids.length === 1) return closePane(ids[0])
  const open = get().panes.filter((p) => ids.includes(p.id) && p.state === 'open').length
  if (open && !(await confirm(`나눠 연 터미널 ${ids.length}개를 모두 닫을까요?`, '실행 중인 작업이 종료됩니다.', '모두 닫기'))) return
  drop(ids)
}
function drop(ids: string[]): void {
  set((s) => {
    let active = s.active
    const tabs = s.tabs.flatMap((t, i) => {
      let layout: Layout | null = t.layout
      for (const id of ids) layout = layout && removePane(layout, id)
      if (layout) {
        if (!ids.includes(t.focus)) return [{ ...t, layout }]
        // 닫은 화면 다음 자리의 화면으로 옮겨 간다.
        const left = paneIds(layout)
        return [{ ...t, layout, focus: left[Math.min(paneIds(t.layout).indexOf(t.focus), left.length - 1)] }]
      }
      if (active === t.id) active = (s.tabs[i + 1] ?? s.tabs[i - 1])?.id ?? 'home'
      return []
    })
    return { tabs, active, panes: s.panes.filter((p) => !ids.includes(p.id)) }
  })
}

// --- topologies ---
/** byUser: 사용자가 고쳤는지. 열 때 카드 크기를 맞추는 것처럼 앱이 고친 것은 '최근 수정'으로 보지 않는다. */
let saveCount = 0
const lastSave = new Map<string, number>()
export function putTopology(topology: Topology, byUser = true): void {
  set((s) => ({
    worked: !byUser || s.worked.includes(topology.id) ? s.worked : [...s.worked, topology.id],
    topologies: s.topologies.some((t) => t.id === topology.id)
      ? s.topologies.map((t) => (t.id === topology.id ? topology : t))
      : [...s.topologies, topology]
  }))
  const turn = ++saveCount
  const { id } = topology
  lastSave.set(id, turn)
  const mark = (state: 'saving' | 'saved' | 'failed'): void => set((s) => ({ saves: { ...s.saves, [id]: { state, at: Date.now() } } }))
  mark('saving')
  // 잇달아 저장하면 마지막 저장의 결과만 남긴다.
  void attempt(api.topologySave(topology)).then((ok) => lastSave.get(id) === turn && mark(ok ? 'saved' : 'failed'))
}
export async function renameTopology({ id, name: old }: Topology): Promise<void> {
  const name = await askText('토폴로지 이름 바꾸기', '이름', old, '바꾸기')
  const latest = get().topologies.find((t) => t.id === id)
  if (name && latest) putTopology({ ...latest, name, updatedAt: Date.now() })
}
export async function removeTopology({ id, name }: Topology): Promise<void> {
  if (!(await confirm(`"${name}" 토폴로지를 삭제할까요?`, '그림만 지워지고 호스트 정보는 그대로 남습니다. 되돌릴 수 없습니다.', '삭제'))) return
  set((s) => ({ topologies: s.topologies.filter((t) => t.id !== id), topologyId: s.topologyId === id ? null : s.topologyId }))
  await attempt(api.topologyDelete(id))
}
/** 빈 토폴로지를 만들고 편집 화면을 연다. */
export function createTopology(name: string, groupId?: string): void {
  const topology: Topology = {
    id: crypto.randomUUID(), name, groupId, nodes: [], edges: [], updatedAt: Date.now()
  }
  putTopology(topology)
  set({ topologyId: topology.id, view: 'topology' })
}
