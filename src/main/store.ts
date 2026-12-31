import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Forward, ForwardInput, Host, HostGroup, HostGroupInput, HostInput, HostView, SetupCounts, Topology } from '../shared/types'
import type { Setup } from './setup'

export interface Cipher {
  available(): boolean
  encrypt(text: string): string
  decrypt(data: string): string
}

export interface StoredKnownHost {
  id: string
  address: string
  port: number
  viaHostId?: string
  keyType: string
  key: string
  fingerprint: string
  addedAt: number
}

type SecretKind = 'password' | 'passphrase'

interface Data {
  version: 1
  hosts: Host[]
  groups: HostGroup[]
  secrets: Record<string, Partial<Record<SecretKind, string>>>
  topologies: Topology[]
  forwards: Forward[]
  knownHosts: StoredKnownHost[]
}

const empty = (): Data => ({ version: 1, hosts: [], groups: [], secrets: {}, topologies: [], forwards: [], knownHosts: [] })

/** 색을 정하지 않고 만들어진 그룹에 차례로 배정한다. */
const GROUP_COLORS = ['blue', 'green', 'violet', 'amber', 'teal', 'pink', 'orange', 'cyan']

const validPort = (port: unknown): port is number => Number.isInteger(port) && (port as number) > 0 && (port as number) < 65536

/**
 * 앱 이름이 thirdeye였을 때의 데이터를 처음 한 번 복사해 온다. 원본은 그대로 둔다.
 * OS 키체인의 암호화 키는 앱 이름별로 만들어져 이전 비밀번호를 풀 수 없으므로, 비밀번호는 빼고 다시 입력받는다.
 */
export function importFromOldName(oldDir: string, dir: string): void {
  const from = join(oldDir, 'thirdeye.json')
  const to = join(dir, 'daedalus.json')
  if (existsSync(to) || !existsSync(from)) return
  let text = readFileSync(from, 'utf8')
  try {
    text = JSON.stringify({ ...JSON.parse(text), secrets: {} }, null, 2)
  } catch {
    // 손상된 파일은 그대로 옮겨 Store가 보관하고 안내하게 한다.
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${to}.tmp`, text, { mode: 0o600 })
  renameSync(`${to}.tmp`, to)
}

export class Store {
  private data: Data
  private file: string
  /** 저장 파일을 읽지 못해 새로 시작한 경우의 안내 문구 */
  warning?: string

  constructor(dir: string, private cipher: Cipher) {
    mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'daedalus.json')
    this.data = this.load()
    // 그룹이 별도 항목이 되기 전에 저장된 데이터는 호스트의 그룹 이름으로 목록을 만든다.
    const before = this.data.groups
    for (const h of this.data.hosts) this.ensureGroup(h.group)
    if (this.data.groups !== before) this.save() // 저장하지 않으면 켤 때마다 그룹 id가 바뀐다.
  }

  private load(): Data {
    if (!existsSync(this.file)) return empty()
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'))
      if (parsed?.version !== 1 || !Array.isArray(parsed.hosts)) throw new Error('unsupported format')
      return { ...empty(), ...parsed }
    } catch {
      // 원본을 덮어쓰지 않도록 옆으로 옮겨 둔다.
      const backup = `${this.file}.broken-${Date.now()}`
      renameSync(this.file, backup)
      this.warning = `저장 파일을 읽을 수 없어 새로 시작했습니다. 기존 파일은 ${backup}에 있습니다.`
      return empty()
    }
  }

  private save(): void {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  canStoreSecrets(): boolean {
    return this.cipher.available()
  }

  // --- hosts ---
  hosts(): HostView[] {
    return this.data.hosts.map((h) => this.view(h))
  }
  host(id: string): Host {
    const host = this.data.hosts.find((h) => h.id === id)
    if (!host) throw new Error('호스트를 찾을 수 없습니다.')
    return host
  }
  private view(h: Host): HostView {
    const s = this.data.secrets[h.id]
    return { ...h, hasPassword: !!s?.password, hasPassphrase: !!s?.passphrase }
  }

  saveHost(input: HostInput): HostView {
    const address = input.address.trim()
    const username = input.username.trim()
    if (!address) throw new Error('주소를 입력하세요.')
    if (!username) throw new Error('사용자 이름을 입력하세요.')
    if (!validPort(input.port)) throw new Error('포트는 1~65535 사이의 숫자여야 합니다.')
    if (input.auth === 'key' && !input.keyPath?.trim()) throw new Error('개인 키 파일을 선택하세요.')

    const prev = input.id ? this.host(input.id) : undefined
    const id = prev?.id ?? randomUUID()
    this.assertNoJumpCycle(id, input.jumpHostId)

    // 접속 대상이 바뀌면 예전 서버에서 알아낸 값은 버린다.
    const sameServer = prev && prev.address === address && prev.port === input.port && prev.jumpHostId === (input.jumpHostId || undefined)
    const host: Host = {
      id,
      label: input.label.trim() || address,
      address,
      port: input.port,
      username,
      auth: input.auth,
      keyPath: input.auth === 'key' ? input.keyPath?.trim() : undefined,
      jumpHostId: input.jumpHostId || undefined,
      group: input.group?.trim() || undefined,
      tags: [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))],
      os: input.os?.trim() || undefined,
      memo: input.memo?.trim() || undefined,
      osDetected: sameServer ? prev.osDetected : undefined,
      createdAt: prev?.createdAt ?? Date.now(),
      lastConnectedAt: prev?.lastConnectedAt
    }
    for (const kind of ['password', 'passphrase'] as const) {
      const value = input[kind]
      if (value !== undefined) this.putSecret(id, kind, value || null)
    }
    this.ensureGroup(host.group)
    if (prev) this.data.hosts = this.data.hosts.map((h) => (h.id === id ? host : h))
    else this.data.hosts.push(host)
    this.save()
    return this.view(host)
  }

  // --- groups ---
  groups(): HostGroup[] {
    return this.data.groups
  }
  private ensureGroup(name?: string): void {
    if (!name || this.data.groups.some((g) => g.name === name)) return
    const color = GROUP_COLORS[this.data.groups.length % GROUP_COLORS.length]
    this.data.groups = [...this.data.groups, { id: randomUUID(), name, color }]
  }
  saveGroup(input: HostGroupInput): HostGroup {
    const name = input.name.trim()
    if (!name) throw new Error('그룹 이름을 입력하세요.')
    const prev = this.data.groups.find((g) => g.id === input.id)
    if (input.id && !prev) throw new Error('그룹을 찾을 수 없습니다.')
    if (this.data.groups.some((g) => g.name === name && g.id !== input.id)) throw new Error(`"${name}" 그룹이 이미 있습니다.`)
    const group: HostGroup = { id: prev?.id ?? randomUUID(), name, color: input.color }
    this.data.groups = prev ? this.data.groups.map((g) => (g.id === group.id ? group : g)) : [...this.data.groups, group]
    const members = new Set(input.hostIds)
    this.data.hosts = this.data.hosts.map((h) =>
      members.has(h.id) ? { ...h, group: name } : prev && h.group === prev.name ? { ...h, group: undefined } : h
    )
    this.save()
    return group
  }
  /** 호스트는 남기고 소속만 없앤다. 토폴로지의 그림도 그대로 두고 연관만 끊는다. */
  deleteGroup(id: string): void {
    const group = this.data.groups.find((g) => g.id === id)
    if (!group) return
    this.data.groups = this.data.groups.filter((g) => g.id !== id)
    this.data.hosts = this.data.hosts.map((h) => (h.group === group.name ? { ...h, group: undefined } : h))
    this.data.topologies = this.data.topologies.map((t) =>
      t.groupIds?.includes(id) ? { ...t, groupIds: t.groupIds.filter((g) => g !== id) } : t
    )
    this.save()
  }

  private assertNoJumpCycle(id: string, jumpId?: string): void {
    for (let cur = jumpId; cur; cur = this.host(cur).jumpHostId) {
      if (cur === id) throw new Error('점프 호스트가 서로를 가리켜 순환합니다.')
    }
  }

  deleteHost(id: string): void {
    const user = this.data.hosts.find((h) => h.jumpHostId === id)
    if (user) throw new Error(`"${user.label}"이(가) 점프 호스트로 사용 중이라 삭제할 수 없습니다.`)
    this.data.hosts = this.data.hosts.filter((h) => h.id !== id)
    this.data.forwards = this.data.forwards.filter((f) => f.hostId !== id)
    delete this.data.secrets[id]
    this.save()
  }

  /** 바뀐 것이 있으면 저장하고 true를 돌려준다. */
  setMemo(id: string, memo: string): void {
    this.host(id)
    this.data.hosts = this.data.hosts.map((h) => (h.id === id ? { ...h, memo: memo.trim() || undefined } : h))
    this.save()
  }
  setDetectedOs(id: string, os: string): boolean {
    if (!this.data.hosts.some((h) => h.id === id && h.osDetected !== os)) return false
    this.data.hosts = this.data.hosts.map((h) => (h.id === id ? { ...h, osDetected: os } : h))
    this.save()
    return true
  }

  touchHost(id: string): void {
    this.data.hosts = this.data.hosts.map((h) => (h.id === id ? { ...h, lastConnectedAt: Date.now() } : h))
    this.save()
  }

  secret(id: string, kind: SecretKind): string | undefined {
    const value = this.data.secrets[id]?.[kind]
    if (!value || !this.cipher.available()) return undefined
    try {
      return this.cipher.decrypt(value)
    } catch {
      return undefined // 키체인이 바뀐 경우: 다시 입력받는다.
    }
  }
  setSecret(id: string, kind: SecretKind, value: string): void {
    this.putSecret(id, kind, value)
    this.save()
  }
  private putSecret(id: string, kind: SecretKind, value: string | null): void {
    const entry = { ...this.data.secrets[id] }
    if (value === null) delete entry[kind]
    else {
      if (!this.cipher.available()) throw new Error('이 시스템에서는 안전한 저장소를 쓸 수 없어 비밀번호를 저장하지 않습니다.')
      entry[kind] = this.cipher.encrypt(value)
    }
    this.data.secrets[id] = entry
  }

  // --- 설정 옮기기 ---
  setup(): Setup {
    const { hosts, groups, topologies, forwards } = this.data
    return { hosts, groups, topologies, forwards }
  }

  /**
   * 설정 파일의 내용을 지금 데이터에 합친 결과를 만든다. 저장하지는 않는다.
   * 같은 항목은 파일의 내용으로 바꾸고, 파일에 없는 항목은 그대로 둔다.
   */
  planSetup(setup: Setup): { next: Data; counts: SetupCounts; changedHosts: string[] } {
    const { data } = this
    // 두 환경에서 따로 등록해 id가 다르더라도 이름과 접속 대상이 같으면 같은 호스트로 본다.
    const sameKey = (h: Host): string => JSON.stringify([h.label, h.address, h.port, h.username])
    const incoming = new Set(setup.hosts.map((h) => h.id))
    const byKey = new Map(data.hosts.filter((h) => !incoming.has(h.id)).map((h) => [sameKey(h), h.id]))
    const known = new Set(data.hosts.map((h) => h.id))
    const hostId = new Map<string, string>()
    for (const h of setup.hosts) {
      const twin = known.has(h.id) ? undefined : byKey.get(sameKey(h))
      if (twin) byKey.delete(sameKey(h))
      hostId.set(h.id, twin ?? h.id)
    }
    const toHost = (id: string): string => hostId.get(id) ?? id

    // 그룹은 이름이 소속을 나타내므로 이름이 같으면 같은 그룹이다. id만 같으면 이름이 바뀐 것이다.
    const groupId = new Map<string, string>()
    const renamed = new Map<string, string>()
    let groups = data.groups
    const counts: SetupCounts = { hosts: { add: 0, update: 0 }, groups: { add: 0, update: 0 }, topologies: { add: 0, update: 0 }, forwards: { add: 0, update: 0 } }
    const count = (kind: keyof SetupCounts, exists: boolean): void => void counts[kind][exists ? 'update' : 'add']++
    const incomingNames = new Set(setup.groups.map((g) => g.name))
    for (const g of setup.groups) {
      const named = groups.find((x) => x.name === g.name)
      const sameId = groups.find((x) => x.id === g.id)
      count('groups', !!(named ?? sameId))
      if (named) {
        groupId.set(g.id, named.id)
        groups = groups.map((x) => (x === named ? { ...named, color: g.color } : x))
      } else if (sameId && !incomingNames.has(sameId.name)) {
        renamed.set(sameId.name, g.name)
        groups = groups.map((x) => (x === sameId ? g : x))
      } else {
        const id = sameId ? randomUUID() : g.id
        groupId.set(g.id, id)
        groups = [...groups, { ...g, id }]
      }
    }
    const toGroup = (id: string): string => groupId.get(id) ?? id

    const merge = <T extends { id: string }>(kind: keyof SetupCounts, mine: T[], theirs: T[]): T[] => {
      const map = new Map(mine.map((x) => [x.id, x]))
      for (const x of theirs) {
        count(kind, map.has(x.id))
        map.set(x.id, x)
      }
      return [...map.values()]
    }
    const before = new Map(data.hosts.map((h) => [h.id, h]))
    const hosts = merge(
      'hosts',
      data.hosts.map((h) => (h.group && renamed.has(h.group) ? { ...h, group: renamed.get(h.group) } : h)),
      setup.hosts.map((h) => {
        const id = toHost(h.id)
        return { ...h, id, jumpHostId: h.jumpHostId && toHost(h.jumpHostId), lastConnectedAt: before.get(id)?.lastConnectedAt }
      })
    )
    const jumps = new Map(hosts.map((h) => [h.id, h.jumpHostId]))
    for (const h of hosts) {
      const seen = new Set([h.id])
      for (let cur = h.jumpHostId; cur; cur = jumps.get(cur)) {
        if (seen.has(cur)) throw new Error(`"${h.label}"의 점프 호스트가 서로를 가리켜 순환합니다.`)
        seen.add(cur)
      }
    }

    // 접속 대상이 달라졌으면 저장된 비밀번호를 버린다. 남겨 두면 파일이 가리키는 다른 서버로 비밀번호가 전송된다.
    const target = (h: Host): string => JSON.stringify([h.address, h.port, h.username, h.jumpHostId ?? null])
    const secrets = { ...data.secrets }
    const changedHosts: string[] = []
    for (const h of hosts) {
      const old = before.get(h.id)
      if (!old || JSON.stringify(old) === JSON.stringify(h)) continue
      changedHosts.push(h.id)
      if (target(old) !== target(h)) delete secrets[h.id]
    }

    const topologies = merge('topologies', data.topologies, setup.topologies.map((t) => ({
      ...t,
      groupIds: [...new Set(t.groupIds?.map(toGroup))],
      nodes: t.nodes.map((n) =>
        n.type === 'host' ? { ...n, data: { ...n.data, hostId: toHost(n.data.hostId) } }
        : n.type === 'group' && n.data.hostGroupId ? { ...n, data: { ...n.data, hostGroupId: toGroup(n.data.hostGroupId) } }
        : n)
    })))
    const forwards = merge('forwards', data.forwards, setup.forwards.map((f) => ({ ...f, hostId: toHost(f.hostId) })))
    return { next: { ...data, hosts, groups, secrets, topologies, forwards }, counts, changedHosts }
  }

  /** 되돌릴 수 있게 지금 파일을 옆에 복사해 두고 적용한다. 바뀐 기존 호스트의 id를 돌려준다. */
  applySetup(setup: Setup): string[] {
    const { next, changedHosts } = this.planSetup(setup)
    if (existsSync(this.file)) copyFileSync(this.file, join(dirname(this.file), 'daedalus.before-import.json'))
    this.data = next
    for (const h of this.data.hosts) this.ensureGroup(h.group)
    this.save()
    return changedHosts
  }

  // --- topologies ---
  topologies(): Topology[] {
    return this.data.topologies
  }
  saveTopology(topology: Topology): void {
    const exists = this.data.topologies.some((t) => t.id === topology.id)
    this.data.topologies = exists
      ? this.data.topologies.map((t) => (t.id === topology.id ? topology : t))
      : [...this.data.topologies, topology]
    this.save()
  }
  deleteTopology(id: string): void {
    this.data.topologies = this.data.topologies.filter((t) => t.id !== id)
    this.save()
  }

  // --- forwards ---
  forwards(): Forward[] {
    return this.data.forwards
  }
  forward(id: string): Forward {
    const forward = this.data.forwards.find((f) => f.id === id)
    if (!forward) throw new Error('포워딩 규칙을 찾을 수 없습니다.')
    return forward
  }
  saveForward(input: ForwardInput): Forward {
    this.host(input.hostId)
    if (!validPort(input.bindPort) || !validPort(input.targetPort)) throw new Error('포트는 1~65535 사이의 숫자여야 합니다.')
    if (!input.targetHost.trim()) throw new Error('대상 주소를 입력하세요.')
    const forward: Forward = {
      ...input,
      id: input.id ?? randomUUID(),
      label: input.label.trim() || `${input.bindPort} → ${input.targetHost.trim()}:${input.targetPort}`,
      bindAddr: input.bindAddr.trim() || '127.0.0.1',
      targetHost: input.targetHost.trim()
    }
    this.data.forwards = this.data.forwards.some((f) => f.id === forward.id)
      ? this.data.forwards.map((f) => (f.id === forward.id ? forward : f))
      : [...this.data.forwards, forward]
    this.save()
    return forward
  }
  deleteForward(id: string): void {
    this.data.forwards = this.data.forwards.filter((f) => f.id !== id)
    this.save()
  }

  // --- known hosts ---
  knownHosts(): StoredKnownHost[] {
    return this.data.knownHosts
  }
  trustHost(entry: Omit<StoredKnownHost, 'addedAt'>): void {
    this.data.knownHosts = [...this.data.knownHosts.filter((k) => k.id !== entry.id), { ...entry, addedAt: Date.now() }]
    this.save()
  }
  deleteKnownHost(id: string): void {
    this.data.knownHosts = this.data.knownHosts.filter((k) => k.id !== id)
    this.save()
  }
}
