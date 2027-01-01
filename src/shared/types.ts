import type { ToolResult } from './tools'

export type AuthKind = 'auto' | 'password' | 'key'

export interface Host {
  id: string
  label: string
  address: string
  port: number
  username: string
  auth: AuthKind
  keyPath?: string
  /** 연결한 인증 템플릿. 있으면 username, auth, keyPath는 템플릿에서 베껴 온 값이다. */
  authId?: string
  jumpHostId?: string
  group?: string
  tags: string[]
  /** 사용자가 직접 적은 OS. 있으면 알아낸 값보다 우선한다. */
  os?: string
  /** 접속했을 때 서버에서 알아낸 OS */
  osDetected?: string
  /** 자유롭게 적는 메모. 암호화하지 않으며 내보낸 파일에도 들어간다. */
  memo?: string
  /** 메모 글자색. 없으면 기본색 */
  memoColor?: Color
  createdAt: number
  lastConnectedAt?: number
}

export const osOf = (h: Pick<Host, 'os' | 'osDetected'>): string | undefined => h.os ?? h.osDetected
/** 사용자@주소:포트. IPv6 주소는 포트와 헷갈리지 않게 대괄호로 묶는다. */
export const hostAddress = (h: Pick<Host, 'username' | 'address' | 'port'>): string => `${h.username}@${h.address.includes(':') ? `[${h.address}]` : h.address}:${h.port}`

/** 렌더러에는 비밀번호 자체가 아니라 저장 여부와 가린 모양만 전달한다. */
export interface HostView extends Host {
  hasPassword: boolean
  hasPassphrase: boolean
  /** 비밀번호로 접속하는 호스트에 저장된 비밀번호를 가운데를 가려 보여주는 글자. 연결한 로그인 정보의 것도 포함한다. */
  passwordHint?: string
}

export interface HostInput extends Omit<Host, 'id' | 'createdAt' | 'lastConnectedAt' | 'osDetected'> {
  id?: string
  /** undefined: 유지, null: 삭제, string: 교체 */
  password?: string | null
  passphrase?: string | null
}

/** 여러 호스트가 함께 쓰는 인증 정보. 고치면 연결된 호스트에 모두 반영된다. */
export interface AuthTemplate {
  id: string
  name: string
  /** 없으면 호스트마다 정한 사용자 이름을 쓴다. */
  username?: string
  auth: AuthKind
  keyPath?: string
}
export interface AuthTemplateView extends AuthTemplate {
  hasPassword: boolean
  hasPassphrase: boolean
}
export interface AuthTemplateInput extends Omit<AuthTemplate, 'id'> {
  id?: string
  /** undefined: 유지, null: 삭제, string: 교체 */
  password?: string | null
  passphrase?: string | null
}

/** 호스트와 그룹을 늘어놓는 방식. manual이면 저장된 배열의 순서를 따른다. */
export type Order = 'name' | 'manual'
export interface OrderInput {
  order?: Order
  /** 새 순서로 늘어놓은 id */
  hosts?: string[]
  groups?: string[]
}

/** 호스트 그룹. 호스트는 고유한 그룹 이름(Host.group)으로 소속을 나타낸다. */
export interface HostGroup {
  id: string
  name: string
  color: Color
}
export interface HostGroupInput extends Omit<HostGroup, 'id'> {
  id?: string
  /** 저장 후 이 그룹에 속할 호스트 전체 */
  hostIds: string[]
}

/** 프리셋 이름 또는 사용자가 고른 '#rrggbb' */
export type Color = string
export const PRESETS: Record<string, [label: string, hex: string]> = {
  slate: ['회색', '#8793aa'],
  white: ['흰색', '#e5e9f1'],
  red: ['빨강', '#ee6d6d'],
  orange: ['주황', '#f0905a'],
  amber: ['호박색', '#eaa83f'],
  yellow: ['노랑', '#e8d44d'],
  lime: ['연두', '#a9d15a'],
  green: ['초록', '#5fc992'],
  teal: ['청록', '#3fbfae'],
  cyan: ['하늘색', '#5cc5df'],
  blue: ['파랑', '#6ea3f2'],
  indigo: ['남색', '#8088f5'],
  violet: ['보라', '#b08cf0'],
  magenta: ['자주', '#dc7fe0'],
  pink: ['분홍', '#f283b0'],
  brown: ['갈색', '#b98a68']
}

export type ShapeIcon = 'server' | 'internet' | 'loadbalancer' | 'database' | 'storage' | 'firewall' | 'user' | 'service' | 'note'

export interface NodeBaseDoc {
  id: string
  position: { x: number; y: number }
  width?: number
  height?: number
  parentId?: string
}
export interface HostNodeDoc extends NodeBaseDoc {
  type: 'host'
  data: { hostId: string; label: string; color?: Color }
}
export interface GroupNodeDoc extends NodeBaseDoc {
  type: 'group'
  /** hostGroupId: 호스트 그룹에서 만들어진 경우 그 그룹 */
  data: { label: string; color: Color; hostGroupId?: string }
}
export interface ShapeNodeDoc extends NodeBaseDoc {
  type: 'shape'
  data: { label: string; icon: ShapeIcon; color?: Color }
}
export type TopoNode = HostNodeDoc | GroupNodeDoc | ShapeNodeDoc

export type EdgeStyle = {
  label: string
  /** flow: 시작에서 끝으로 흐르는 점선 */
  line: 'solid' | 'dashed' | 'dotted' | 'flow'
  glow?: 'glow' | 'neon'
  /** 선을 따라 시작에서 끝으로 지나가는 표시 */
  motion?: 'pulse' | 'particle'
  arrow: 'none' | 'end' | 'both'
  path: 'curve' | 'step' | 'straight'
  /** 정렬한 직각 선이 꺾이는 자리. 있으면 배치가 바뀔 때 길을 다시 정한다. */
  bend?: number
  color: Color
}
export interface TopoEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
  data: EdgeStyle
}

export interface Topology {
  id: string
  name: string
  /** 이 그림이 속한 호스트 그룹. 그림에는 다른 그룹의 호스트도 놓을 수 있다. */
  groupId?: string
  nodes: TopoNode[]
  edges: TopoEdge[]
  updatedAt: number
}

export interface Forward {
  id: string
  label: string
  hostId: string
  type: 'local' | 'remote'
  bindAddr: string
  bindPort: number
  targetHost: string
  targetPort: number
}
export type ForwardInput = Omit<Forward, 'id'> & { id?: string }
export interface ForwardStatus {
  id: string
  state: 'stopped' | 'starting' | 'active' | 'error'
  error?: string
}

export interface KnownHost {
  id: string
  address: string
  port: number
  via?: string
  keyType: string
  fingerprint: string
  addedAt: number
}

export interface FileEntry {
  name: string
  path: string
  kind: 'file' | 'dir' | 'link' | 'other'
  size: number
  mtime: number
}
export interface Listing {
  path: string
  parent: string | null
  entries: FileEntry[]
}

export interface Transfer {
  id: string
  sessionId: string
  direction: 'upload' | 'download'
  name: string
  total: number
  done: number
  state: 'queued' | 'running' | 'done' | 'error' | 'cancelled'
  error?: string
}

export interface ConfigCandidate {
  alias: string
  address: string
  port: number
  username: string
  keyPath?: string
  /** ProxyJump 순서(앞쪽이 먼저 거치는 호스트) */
  jumps: string[]
  exists: boolean
}

/** 설정 파일을 적용하면 더해지거나 바뀌는 항목의 수 */
export type SetupCounts = Record<'hosts' | 'groups' | 'auths' | 'topologies' | 'forwards', { add: number; update: number }>
export interface SetupPreview {
  file: string
  counts: SetupCounts
  /** 비밀번호를 다시 입력해야 하는 호스트의 이름 */
  needPassword: string[]
  /** 저장된 비밀번호가 다른 서버로 가지 않도록 인증 템플릿과의 연결을 푼 호스트의 이름 */
  unlinked: string[]
  /** 이 컴퓨터에 개인 키 파일이 없는 호스트의 이름 */
  missingKey: string[]
}

export type Prompt =
  | {
      id: string
      kind: 'hostkey'
      hostLabel: string
      address: string
      keyType: string
      fingerprint: string
      previous?: string
    }
  | {
      id: string
      kind: 'input'
      hostLabel: string
      title: string
      message?: string
      fields: { label: string; echo: boolean }[]
      canRemember: boolean
      /** 기억하면 여러 호스트가 함께 쓰게 되는 인증 템플릿의 이름 */
      rememberIn?: string
    }
export interface PromptReply {
  values: string[]
  remember: boolean
}

export type ConnState = 'connecting' | 'connected' | 'idle'

/** SSH 포트가 응답하는지 확인한 결과 */
export interface Health {
  state: 'up' | 'down' | 'unknown'
  /** 응답까지 걸린 시간 */
  ms?: number
  reason?: string
}

export type AppEvent =
  | { t: 'health'; hostId: string; health: Health }
  | { t: 'hosts' }
  | { t: 'knownHosts' }
  | { t: 'conn'; hostId: string; state: ConnState }
  | { t: 'term:data'; id: string; data: Uint8Array }
  | { t: 'term:exit'; id: string; error?: string }
  | { t: 'sftp:exit'; id: string; error?: string }
  | { t: 'prompt'; prompt: Prompt }
  | { t: 'prompt:cancel'; id: string }
  | { t: 'transfer'; transfer: Transfer }
  | { t: 'forward'; status: ForwardStatus }
  /** 메뉴에서 고른 화면 크기 조절. 1: 크게, -1: 작게, 0: 100% */
  | { t: 'zoom'; step: 1 | -1 | 0 }
  /** 도구를 실행한 호스트 하나의 진행 상황이나 결과 */
  | { t: 'tool'; id: string; result: ToolResult }
