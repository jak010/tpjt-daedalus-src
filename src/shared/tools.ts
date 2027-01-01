/** 여러 호스트에서 한꺼번에 실행하는 네트워크 점검. 모두 조회만 한다. */
export type ToolKind = 'port' | 'ping' | 'dns' | 'http' | 'listen'
export const TOOL_KINDS: ToolKind[] = ['port', 'ping', 'dns', 'http', 'listen']

/** 사용자가 적은 값. 도구마다 쓰는 것만 본다. */
export interface ToolValues {
  target: string
  ports: string
  url: string
}
export interface ToolInput {
  kind: ToolKind
  hostIds: string[]
  values: ToolValues
  /** 로그인에 입력이 필요하면 묻는다. 없으면 묻지 않고 login으로 끝낸다. */
  interactive?: boolean
}

/** ok: 정상, warn: 살펴볼 것이 있음, fail: 실패, login: 로그인에 입력이 필요함, missing: 서버에 필요한 명령이 없음 */
export type ToolState = 'waiting' | 'running' | 'ok' | 'warn' | 'fail' | 'login' | 'missing' | 'cancelled'
export interface ToolItem {
  label: string
  /** quiet: 정상이지만 덜 중요한 것 */
  state: 'ok' | 'fail' | 'quiet'
  note?: string
}
export interface ToolResult {
  hostId: string
  state: ToolState
  summary: string
  items?: ToolItem[]
  /** 서버가 보낸 출력 그대로 */
  output?: string
}

export const MAX_PORTS = 20

/** 서버의 명령에 그대로 넘기므로 주소에 쓰는 글자만 받는다. */
export function parseTarget(text: string): string {
  let target = text.trim().replace(/^\[(.*)\]$/, '$1')
  if (!target) throw new Error('대상 주소를 입력하세요.')
  if (target.includes('/')) throw new Error('http://나 경로를 빼고 주소만 입력하세요.')
  if (/^[^:]+:\d+$/.test(target)) throw new Error('주소에는 포트를 적지 마세요.')
  if (/[^\x00-\x7f]/.test(target)) {
    try {
      target = new URL(`http://${target}`).hostname // 한글 도메인
    } catch {
      throw new Error('대상 주소가 올바르지 않습니다.')
    }
  }
  if (target.length > 253 || !/^[A-Za-z0-9_:][A-Za-z0-9._:%-]*$/.test(target)) throw new Error('대상 주소가 올바르지 않습니다.')
  return target
}

/** "80, 443 8000-8003" */
export function parsePorts(text: string): number[] {
  const ports = new Set<number>()
  for (const part of text.split(/[\s,]+/).filter(Boolean)) {
    const [, from, to = from] = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(part) ?? []
    const [low, high] = [Number(from), Number(to)]
    if (!(low >= 1 && high <= 65535 && low <= high)) throw new Error(`포트가 올바르지 않습니다: ${part}`)
    for (let p = low; p <= high && ports.size <= MAX_PORTS; p++) ports.add(p)
  }
  if (!ports.size) throw new Error('포트를 입력하세요.')
  if (ports.size > MAX_PORTS) throw new Error(`포트는 한 번에 ${MAX_PORTS}개까지 확인할 수 있습니다.`)
  return [...ports]
}

export function parseUrl(text: string): string {
  const typed = text.trim()
  if (!typed) throw new Error('URL을 입력하세요.')
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `http://${typed}`)
  } catch {
    throw new Error('URL이 올바르지 않습니다.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('http나 https 주소만 확인할 수 있습니다.')
  // 명령줄에 남아 서버의 다른 사용자에게 보일 수 있다.
  if (url.username || url.password) throw new Error('URL에 사용자 이름이나 비밀번호를 넣지 마세요.')
  url.hash = ''
  return url.href.replace(/'/g, '%27').replace(/\\/g, '%5C')
}

/** 잘못된 값이면 사용자에게 보여줄 설명을 던진다. 결과 제목에 쓸 글자를 돌려준다. */
export function describeTool(kind: ToolKind, v: ToolValues): string {
  switch (kind) {
    case 'port': return `${parseTarget(v.target)} 포트 ${parsePorts(v.ports).join(', ')}`
    case 'ping':
    case 'dns': return parseTarget(v.target)
    case 'http': return parseUrl(v.url)
    case 'listen': return ''
  }
}
