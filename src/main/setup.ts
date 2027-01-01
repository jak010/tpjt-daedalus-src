import { homedir } from 'node:os'
import type { AuthTemplate, Forward, Host, HostGroup, Order, ShapeIcon, Topology } from '../shared/types'

/** 다른 환경으로 옮길 수 있는 설정. 비밀번호와 신뢰한 호스트 키는 담지 않는다. */
export interface Setup {
  hosts: Host[]
  groups: HostGroup[]
  auths: AuthTemplate[]
  order?: Order
  topologies: Topology[]
  forwards: Forward[]
}

const FORMAT = 'daedalus-setup'
const ICONS: ShapeIcon[] = ['server', 'internet', 'loadbalancer', 'database', 'storage', 'firewall', 'user', 'service', 'note']

/** 홈 폴더의 위치는 환경마다 다르므로 ~로 적는다. */
const portable = (path: string, home: string): string => (path.startsWith(`${home}/`) || path.startsWith(`${home}\\`) ? `~/${path.slice(home.length + 1).replaceAll('\\', '/')}` : path)

export function writeSetup(setup: Setup, home = homedir()): string {
  const hosts = setup.hosts.map(({ lastConnectedAt: _last, ...h }) => ({ ...h, keyPath: h.keyPath && portable(h.keyPath, home) }))
  const auths = setup.auths.map((a) => ({ ...a, keyPath: a.keyPath && portable(a.keyPath, home) }))
  return JSON.stringify({ format: FORMAT, version: 1, exportedAt: new Date().toISOString(), hosts, groups: setup.groups, auths, order: setup.order, topologies: setup.topologies, forwards: setup.forwards }, null, 2)
}

type Raw = Record<string, unknown>

/** 파일은 사람이 고쳤거나 남이 준 것일 수 있다. 아는 항목만 형식을 확인해 옮기고, 하나라도 어긋나면 전체를 거절한다. */
export function readSetup(text: string): Setup {
  let root: Raw
  try {
    root = JSON.parse(text)
  } catch {
    throw new Error('JSON 형식이 아니라 읽을 수 없습니다.')
  }
  if (root?.format !== FORMAT) throw new Error('daedalus에서 내보낸 설정 파일이 아닙니다.')
  if (root.version !== 1) throw new Error('더 새로운 버전의 앱에서 만든 파일입니다. 앱을 업데이트하세요.')

  const fail = (where: string): never => {
    throw new Error(`설정 파일의 내용이 올바르지 않습니다: ${where}`)
  }
  const list = (value: unknown, where: string): Raw[] => {
    if (!Array.isArray(value) || value.some((v) => !v || typeof v !== 'object' || Array.isArray(v))) return fail(where)
    return value as Raw[]
  }
  const str = (value: unknown, where: string): string => (typeof value === 'string' && value.trim() ? value : fail(where))
  const text_ = (value: unknown, where: string): string => (typeof value === 'string' ? value : fail(where))
  const opt = (value: unknown, where: string): string | undefined => (value === undefined || value === null || value === '' ? undefined : str(value, where))
  const num = (value: unknown, where: string): number => (Number.isFinite(value) ? (value as number) : fail(where))
  const optNum = (value: unknown, where: string): number | undefined => (value === undefined || value === null ? undefined : num(value, where))
  const port = (value: unknown, where: string): number => (Number.isInteger(value) && (value as number) > 0 && (value as number) < 65536 ? (value as number) : fail(where))
  const one = <T extends string>(value: unknown, of: readonly T[], where: string): T => (of.includes(value as T) ? (value as T) : fail(where))
  const id = (value: unknown, where: string): string => (typeof value === 'string' && /^[A-Za-z0-9][\w.-]{0,99}$/.test(value) ? value : fail(where))
  const unique = <T extends { id: string }>(items: T[], where: string): T[] => (new Set(items.map((i) => i.id)).size === items.length ? items : fail(`${where}의 id가 겹칩니다`))
  const strings = (value: unknown, where: string): string[] => (Array.isArray(value) ? value.map((v) => str(v, where)) : value === undefined ? [] : fail(where))

  // 인증 템플릿이 생기기 전에 내보낸 파일에는 없다.
  const auths = unique(list(root.auths ?? [], 'auths').map((a, i): AuthTemplate => {
    const at = `로그인 정보 ${i + 1}`
    const auth = one(a.auth, ['auto', 'password', 'key'] as const, `${at}의 인증 방식`)
    return {
      id: id(a.id, `${at}의 id`), name: str(a.name, `${at}의 이름`).trim(), username: opt(a.username, `${at}의 사용자 이름`)?.trim(),
      auth, keyPath: auth === 'key' ? str(a.keyPath, `${at}의 개인 키 경로`) : undefined
    }
  }), '로그인 정보')
  if (new Set(auths.map((a) => a.name)).size !== auths.length) fail('로그인 정보 이름이 겹칩니다')

  const hosts = unique(list(root.hosts, 'hosts').map((h, i): Host => {
    const at = `호스트 ${i + 1}`
    const auth = one(h.auth, ['auto', 'password', 'key'] as const, `${at}의 인증 방식`)
    return {
      id: id(h.id, `${at}의 id`), label: str(h.label, `${at}의 이름`), address: str(h.address, `${at}의 주소`).trim(), port: port(h.port, `${at}의 포트`),
      username: str(h.username, `${at}의 사용자 이름`).trim(), auth, keyPath: auth === 'key' ? str(h.keyPath, `${at}의 개인 키 경로`) : undefined,
      authId: opt(h.authId, `${at}의 로그인 정보`), jumpHostId: opt(h.jumpHostId, `${at}의 점프 호스트`), group: opt(h.group, `${at}의 그룹`)?.trim(), tags: strings(h.tags, `${at}의 태그`),
      os: opt(h.os, `${at}의 OS`), osDetected: opt(h.osDetected, `${at}의 OS`), memo: opt(h.memo, `${at}의 메모`), memoColor: opt(h.memoColor, `${at}의 메모 색`),
      createdAt: optNum(h.createdAt, `${at}의 생성 시각`) ?? Date.now()
    }
  }), '호스트')
  const hostIds = new Set(hosts.map((h) => h.id))
  for (const h of hosts) if (h.jumpHostId && !hostIds.has(h.jumpHostId)) fail(`"${h.label}"의 점프 호스트가 파일에 없습니다`)

  const authIds = new Set(auths.map((a) => a.id))
  for (const h of hosts) if (h.authId && !authIds.has(h.authId)) fail(`"${h.label}"의 로그인 정보가 파일에 없습니다`)

  const groups = unique(list(root.groups, 'groups').map((g, i): HostGroup => {
    const at = `그룹 ${i + 1}`
    return { id: id(g.id, `${at}의 id`), name: str(g.name, `${at}의 이름`).trim(), color: str(g.color, `${at}의 색`) }
  }), '그룹')
  if (new Set(groups.map((g) => g.name)).size !== groups.length) fail('그룹 이름이 겹칩니다')

  const forwards = unique(list(root.forwards, 'forwards').map((f, i): Forward => {
    const at = `포워딩 규칙 ${i + 1}`
    const hostId = id(f.hostId, `${at}의 호스트`)
    if (!hostIds.has(hostId)) fail(`${at}의 호스트가 파일에 없습니다`)
    return {
      id: id(f.id, `${at}의 id`), label: str(f.label, `${at}의 이름`), hostId, type: one(f.type, ['local', 'remote'] as const, `${at}의 종류`),
      bindAddr: str(f.bindAddr, `${at}의 주소`), bindPort: port(f.bindPort, `${at}의 포트`), targetHost: str(f.targetHost, `${at}의 대상`), targetPort: port(f.targetPort, `${at}의 대상 포트`)
    }
  }), '포워딩 규칙')

  const topologies = unique(list(root.topologies, 'topologies').map((t, i): Topology => {
    const at = `토폴로지 ${i + 1}`
    const nodes = unique(list(t.nodes, `${at}의 노드`).map((n) => {
      const position = (n.position ?? {}) as Raw
      const data = (n.data ?? {}) as Raw
      const base = {
        id: str(n.id, `${at}의 노드 id`), position: { x: num(position.x, `${at}의 노드 위치`), y: num(position.y, `${at}의 노드 위치`) },
        width: optNum(n.width, `${at}의 노드 크기`), height: optNum(n.height, `${at}의 노드 크기`), parentId: opt(n.parentId, `${at}의 노드`)
      }
      const label = text_(data.label, `${at}의 노드 이름`)
      const color = opt(data.color, `${at}의 노드 색`)
      switch (one(n.type, ['host', 'group', 'shape'] as const, `${at}의 노드 종류`)) {
        case 'host': return { ...base, type: 'host' as const, data: { hostId: str(data.hostId, `${at}의 호스트 노드`), label, color } }
        case 'group': return { ...base, type: 'group' as const, data: { label, color: color ?? 'slate', hostGroupId: opt(data.hostGroupId, `${at}의 묶음`) } }
        case 'shape': return { ...base, type: 'shape' as const, data: { label, icon: one(data.icon, ICONS, `${at}의 도형`), color } }
      }
    }), `${at}의 노드`)
    const parents = new Map(nodes.map((n) => [n.id, n.parentId]))
    for (const n of nodes) {
      const seen = new Set([n.id])
      for (let p = n.parentId; p; p = parents.get(p)) {
        if (!parents.has(p) || seen.has(p)) fail(`${at}의 묶음 관계`)
        seen.add(p)
      }
    }
    const edges = unique(list(t.edges, `${at}의 연결선`).map((e) => {
      const data = (e.data ?? {}) as Raw
      const [source, target] = [str(e.source, `${at}의 연결선`), str(e.target, `${at}의 연결선`)]
      if (!parents.has(source) || !parents.has(target)) fail(`${at}의 연결선이 없는 노드를 가리킵니다`)
      return {
        id: str(e.id, `${at}의 연결선 id`), source, target, sourceHandle: opt(e.sourceHandle, `${at}의 연결선`), targetHandle: opt(e.targetHandle, `${at}의 연결선`),
        data: {
          label: text_(data.label ?? '', `${at}의 연결선 이름`), line: one(data.line ?? 'solid', ['solid', 'dashed', 'dotted', 'flow'] as const, `${at}의 연결선`),
          glow: data.glow === undefined ? undefined : one(data.glow, ['glow', 'neon'] as const, `${at}의 연결선`),
          motion: data.motion === undefined ? undefined : one(data.motion, ['pulse', 'particle'] as const, `${at}의 연결선`),
          arrow: one(data.arrow ?? 'none', ['none', 'end', 'both'] as const, `${at}의 연결선`), path: one(data.path ?? 'curve', ['curve', 'step', 'straight'] as const, `${at}의 연결선`),
          bend: optNum(data.bend, `${at}의 연결선`), color: opt(data.color, `${at}의 연결선 색`) ?? 'slate'
        }
      }
    }), `${at}의 연결선`)
    return { id: id(t.id, `${at}의 id`), name: str(t.name, `${at}의 이름`), groupId: opt(t.groupId, `${at}의 그룹`) ?? strings(t.groupIds, `${at}의 그룹`)?.[0] /* 여러 그룹을 지정하던 때의 파일 */, nodes, edges, updatedAt: optNum(t.updatedAt, `${at}의 수정 시각`) ?? Date.now() }
  }), '토폴로지')

  const order = root.order === undefined ? undefined : one(root.order, ['name', 'manual'] as const, '정렬 방식')
  return { hosts, groups, auths, order, topologies, forwards }
}
