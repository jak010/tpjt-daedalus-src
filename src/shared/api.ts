import type {
  AuthTemplateInput, AuthTemplateView, Color, Order, OrderInput, AppEvent, ConfigCandidate, ConnState, Forward, ForwardInput, ForwardStatus, HostGroup, HostGroupInput, HostInput, HostView,
  KnownHost, Listing, PromptReply, SetupPreview, Topology
} from './types'
import type { ToolInput } from './tools'

export interface Bootstrap {
  hosts: HostView[]
  groups: HostGroup[]
  auths: AuthTemplateView[]
  /** 한 번도 고르지 않았으면 undefined */
  order?: Order
  topologies: Topology[]
  forwards: Forward[]
  forwardStatus: ForwardStatus[]
  knownHosts: KnownHost[]
  connections: Record<string, ConnState>
  canStoreSecrets: boolean
  platform: string
  warning?: string
}

/** 렌더러가 호출할 수 있는 메인 프로세스 기능 전체 목록 */
export interface Invokes {
  bootstrap(): Promise<Bootstrap>
  hostsList(): Promise<HostView[]>
  hostSave(input: HostInput): Promise<HostView>
  /** 메모만 바꾼다. 맺어 둔 연결은 그대로 쓴다. */
  hostMemo(id: string, memo: string, color?: Color): Promise<void>
  hostDelete(id: string): Promise<void>
  groupsList(): Promise<HostGroup[]>
  groupSave(input: HostGroupInput): Promise<HostGroup>
  groupDelete(id: string): Promise<void>
  authsList(): Promise<AuthTemplateView[]>
  authSave(input: AuthTemplateInput): Promise<void>
  /** 연결된 호스트에는 지금의 인증 정보를 남긴다. */
  authDelete(id: string): Promise<void>
  orderSave(input: OrderInput): Promise<void>
  hostTest(id: string): Promise<void>
  configScan(): Promise<ConfigCandidate[]>
  configImport(aliases: string[]): Promise<number>
  pickKeyFile(): Promise<string | null>
  /** 호스트, 그룹, 토폴로지, 포워딩 규칙을 JSON 파일로 저장한다. 취소하면 null */
  setupExport(): Promise<string | null>
  /** 설정 파일을 골라 무엇이 바뀌는지 돌려준다. 아직 적용하지 않는다. 취소하면 null */
  setupPick(): Promise<SetupPreview | null>
  /** 마지막으로 고른 설정 파일을 적용한다. */
  setupApply(): Promise<void>
  topologySave(topology: Topology): Promise<void>
  topologyDelete(id: string): Promise<void>
  /** 호스트의 SSH 포트가 응답하는지 확인한다. 결과는 health 이벤트로 온다. ids가 없으면 전부 */
  healthCheck(ids?: string[]): Promise<void>
  /** 화면 전체의 크기를 정한다. 1이 100% */
  zoomSet(factor: number): Promise<void>
  /** 저장 위치를 물어 이미지를 쓴다. 취소하면 null */
  imageSave(name: string, format: 'png' | 'jpeg', data: Uint8Array): Promise<string | null>
  knownHostsList(): Promise<KnownHost[]>
  knownHostDelete(id: string): Promise<void>
  termOpen(id: string, hostId: string, cols: number, rows: number): Promise<void>
  termWrite(id: string, data: string): Promise<void>
  termResize(id: string, cols: number, rows: number): Promise<void>
  termAck(id: string, bytes: number): Promise<void>
  termClose(id: string): Promise<void>
  promptReply(id: string, reply: PromptReply | null): Promise<void>
  localList(path?: string): Promise<Listing>
  sftpOpen(id: string, hostId: string): Promise<Listing>
  sftpClose(id: string): Promise<void>
  sftpList(id: string, path: string): Promise<Listing>
  sftpMkdir(id: string, path: string): Promise<void>
  sftpRename(id: string, from: string, to: string): Promise<void>
  sftpDelete(id: string, paths: string[]): Promise<void>
  sftpUpload(id: string, localPaths: string[], remoteDir: string): Promise<void>
  sftpDownload(id: string, remotePaths: string[], localDir: string): Promise<void>
  transferCancel(id: string): Promise<void>
  forwardSave(input: ForwardInput): Promise<Forward>
  forwardDelete(id: string): Promise<void>
  forwardStart(id: string): Promise<void>
  forwardStop(id: string): Promise<void>
  /** 고른 호스트에서 점검을 실행한다. 결과는 tool 이벤트로 오고, 모두 끝나면 돌아온다. */
  toolRun(id: string, input: ToolInput): Promise<void>
  toolCancel(id: string): Promise<void>
}

export const METHODS: (keyof Invokes)[] = [
  'bootstrap', 'hostsList', 'hostSave', 'hostMemo', 'hostDelete', 'hostTest', 'groupsList', 'groupSave', 'groupDelete', 'authsList', 'authSave', 'authDelete', 'orderSave', 'configScan', 'configImport', 'pickKeyFile', 'setupExport', 'setupPick', 'setupApply',
  'topologySave', 'topologyDelete', 'imageSave', 'zoomSet', 'healthCheck', 'knownHostsList', 'knownHostDelete',
  'termOpen', 'termWrite', 'termResize', 'termAck', 'termClose', 'promptReply', 'localList',
  'sftpOpen', 'sftpClose', 'sftpList', 'sftpMkdir', 'sftpRename', 'sftpDelete', 'sftpUpload', 'sftpDownload',
  'transferCancel', 'forwardSave', 'forwardDelete', 'forwardStart', 'forwardStop', 'toolRun', 'toolCancel'
]

export type Api = Invokes & { on(listener: (event: AppEvent) => void): () => void }
