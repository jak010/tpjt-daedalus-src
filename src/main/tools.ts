import { isIP } from 'node:net'
import type { Client } from 'ssh2'
import { parsePorts, parseTarget, parseUrl, TOOL_KINDS, type ToolInput, type ToolItem, type ToolResult, type ToolState } from '../shared/tools'
import type { AppEvent } from '../shared/types'
import { forwardOut, friendlyError, NeedsLogin, type Connections } from './ssh'

/** 호스트가 많아도 한꺼번에 접속을 쏟아 내지 않는다. */
const PARALLEL = 8
const PORT_TIMEOUT = 5000
const COMMAND_TIMEOUT = 20_000
const MAX_OUTPUT = 65_536

type Outcome = Omit<ToolResult, 'hostId'>
const fail = (summary: string, output?: string): Outcome => ({ state: 'fail', summary, output })

// --- 서버에서 실행하는 명령 ---
// 로그인 셸의 종류를 가리지 않도록 sh에 작은따옴표로 넘긴다. 스크립트에 작은따옴표와 역슬래시, 줄바꿈을 쓰지 않는다.
// 값은 parse* 함수를 거친 것만 인자로 넘긴다.
const SETUP = 'PATH=$PATH:/usr/sbin:/sbin:/usr/local/sbin:/usr/local/bin; LC_ALL=C; export PATH LC_ALL; exec 2>&1; echo @start; has() { command -v "$1" >/dev/null 2>&1; }; '
const script = (body: string, ...args: string[]): string => `sh -c '${SETUP}${body}' sh ${args.map((a) => `'${a}'`).join(' ')}`.trim()

const PORT = 'h=$1; shift; for p; do if has timeout && has bash; then timeout 5 bash -c "exec 3<>/dev/tcp/$h/$p"; elif has nc; then nc -z -w 5 "$h" "$p"; else echo @missing; exit; fi; echo "@port $p $?"; done'
// 전체 제한 시간을 정하는 옵션이 Linux는 -w, BSD와 macOS는 -t다.
const PING = 'case $1 in *:*) if has ping6; then ping6 -c 4 "$1"; exit; fi;; esac; has ping || { echo @missing; exit; }; case $(uname) in Darwin|*BSD) ping -c 4 -t 8 "$1";; *) ping -c 4 -w 8 "$1";; esac'
const DNS = 'if has getent; then getent ahosts "$1" || getent hosts "$1"; elif has dscacheutil; then dscacheutil -q host -a name "$1"; elif has dig; then dig +short +time=3 +tries=2 "$1" A; dig +short +time=3 +tries=2 "$1" AAAA; elif has nslookup; then nslookup "$1"; else echo @missing; fi'
const HTTP = 'if has curl; then curl -g -sS -o /dev/null --max-time 10 -w " @http %{http_code} %{time_total} %{remote_ip} %{redirect_url}" "$1"; elif has wget; then wget -S -O /dev/null -T 10 "$1"; else echo @missing; fi'
const LISTEN = 'if has ss; then ss -ltnp; else case $(uname) in Darwin|*BSD) netstat -an -p tcp | grep -E "Local Address|LISTEN"; if has lsof; then lsof -nP -iTCP -sTCP:LISTEN; fi;; *) if has netstat; then netstat -ltnp; else echo @missing; fi;; esac; fi'

// --- 출력 해석 ---
export function parsePing(out: string): Outcome {
  const loss = /([\d.]+)% packet loss/.exec(out)?.[1]
  if (loss === undefined) {
    if (/unknown host|not known|cannot resolve|bad address|name resolution|No address associated/i.test(out)) return fail('주소를 찾을 수 없습니다')
    if (/not permitted|permission denied/i.test(out)) return fail('이 계정으로는 ping을 쓸 수 없습니다')
    if (/unreachable|no route/i.test(out)) return fail('도달할 수 없습니다')
    return fail('ping 결과를 읽지 못했습니다')
  }
  if (Number(loss) === 100) return fail('응답 없음 (손실 100%)')
  const avg = /=\s*[\d.]+\/([\d.]+)\//.exec(out)?.[1]
  return { state: Number(loss) ? 'warn' : 'ok', summary: `${avg ? `평균 ${Number(avg).toFixed(1)}ms, ` : ''}손실 ${Number(loss)}%` }
}

export function parseDns(out: string): Outcome {
  // nslookup은 앞부분에 물어본 DNS 서버의 주소가 나온다.
  const answers = /^Name:/m.test(out) ? out.slice(out.search(/^Name:/m)) : /^Server:/m.test(out) ? '' : out
  const ips = [...new Set(answers.split(/\s+/).filter((w) => isIP(w)))]
  return ips.length ? { state: 'ok', summary: ips.sort().join(', ') } : fail('주소를 찾을 수 없습니다')
}

const CURL_ERRORS: Record<string, string> = {
  6: '주소를 찾을 수 없습니다', 7: '연결할 수 없습니다', 28: '응답 시간이 초과되었습니다', 35: 'TLS 연결에 실패했습니다', 52: '서버가 빈 응답을 보냈습니다', 56: '연결이 끊어졌습니다', 60: '인증서를 신뢰할 수 없습니다'
}
export function parseHttp(out: string): Outcome {
  const [, code, time, ip, next] = /@http (\d{3}) ([\d.,]+) (\S*) ?(\S*)/.exec(out) ?? []
  const status = code ?? [...out.matchAll(/^\s*HTTP\/[\d.]+ (\d{3})/gm)].at(-1)?.[1]
  if (!status || status === '000') {
    const error = /curl: \((\d+)\)/.exec(out)?.[1]
    const known = (error && CURL_ERRORS[error]) ?? (/bad address|unable to resolve/i.test(out) ? CURL_ERRORS[6] : /refused|can't connect/i.test(out) ? CURL_ERRORS[7] : /timed out/i.test(out) ? CURL_ERRORS[28] : undefined)
    return fail(known || '응답을 받지 못했습니다')
  }
  const detail = [time && `${Math.round(Number(time.replace(',', '.')) * 1000)}ms`, ip, next && `→ ${next}`].filter(Boolean).join(', ')
  return { state: Number(status) < 400 ? 'ok' : 'warn', summary: `HTTP ${status}${detail && ` (${detail})`}` }
}

const loopback = (address: string): boolean => /^\[?(127\.|::1\b|::ffff:127\.)/.test(address) || address.startsWith('localhost')
/** ss, netstat, lsof의 출력에서 포트마다 하나씩 모은다. */
export function parseListen(out: string): Outcome {
  const ports = new Map<number, { open: boolean; names: Set<string> }>()
  const put = (local: string, sep: string, name?: string): void => {
    const at = local.lastIndexOf(sep)
    const port = Number(local.slice(at + 1))
    if (at < 0 || !Number.isInteger(port) || port < 1) return
    const entry = ports.get(port) ?? { open: false, names: new Set() }
    if (!loopback(local.slice(0, at))) entry.open = true
    if (name) entry.names.add(name)
    ports.set(port, entry)
  }
  for (const line of out.split('\n')) {
    const w = line.trim().split(/\s+/)
    if (w[0] === 'LISTEN') {
      // ss: LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=1,fd=3))
      const names = [...line.matchAll(/\("([^"]+)",pid=/g)].map((m) => m[1])
      put(w[3] ?? '', ':')
      for (const name of names) put(w[3], ':', name)
    } else if (/^tcp/.test(w[0]) && w[5] === 'LISTEN') {
      // Linux는 주소:포트, BSD와 macOS는 주소.포트로 적는다.
      put(w[3], /:\d+$/.test(w[3]) ? ':' : '.', /^\d+\/([^:]+)/.exec(w.slice(6).join(' '))?.[1])
    } else if (w.at(-1) === '(LISTEN)') put(w.at(-2)!, ':', w[0].replace(/\\x20/g, ' '))
  }
  if (!ports.size) return /LISTEN|Local Address|Recv-Q/.test(out) ? { state: 'ok', summary: '열린 포트가 없습니다' } : fail('결과를 읽지 못했습니다')
  const items = [...ports].sort(([a], [b]) => a - b).map(([port, { open, names }]): ToolItem =>
    ({ label: String(port), state: open ? 'ok' : 'quiet', note: [...names].join(', ') || undefined }))
  const inner = items.filter((i) => i.state === 'quiet').length
  return { state: 'ok', summary: `포트 ${items.length}개${inner ? `, 그중 ${inner}개는 이 서버 안에서만 접속 가능` : ''}`, items }
}

const summarize = (items: ToolItem[], output?: string): Outcome => {
  const bad = items.filter((i) => i.state === 'fail').length
  const state: ToolState = !bad ? 'ok' : bad === items.length ? 'fail' : 'warn'
  return { state, summary: !bad ? '모두 연결됨' : bad === items.length ? '연결 안 됨' : `${items.length}개 중 ${bad}개 연결 안 됨`, items, output }
}
export function parsePortLines(out: string): ToolItem[] {
  let before = ''
  return out.split('\n').flatMap((line): ToolItem[] => {
    const [, port, code] = /^@port (\d+) (\d+)$/.exec(line.trim()) ?? []
    if (!port) return ((before += line), [])
    const note = code === '0' ? undefined : /refused/i.test(before) ? '거부됨' : code === '124' || /timed out/i.test(before) ? '시간 초과' : /not known|resolve|resolution/i.test(before) ? '주소를 찾을 수 없음' : '연결 안 됨'
    before = ''
    return [{ label: port, state: code === '0' ? 'ok' : 'fail', note }]
  })
}

// --- 실행 ---
function execute(client: Client, command: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    let stop = (): void => {}
    const finish = (act: () => void): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      stop()
      act()
    }
    const onAbort = (): void => finish(() => reject(new Error('중지했습니다')))
    const timer = setTimeout(() => finish(() => reject(new Error('실행 시간이 초과되었습니다'))), COMMAND_TIMEOUT)
    signal.addEventListener('abort', onAbort)
    client.exec(command, (err, stream) => {
      if (err) return finish(() => reject(new Error('이 서버에서는 명령을 실행할 수 없습니다')))
      stop = () => stream.close()
      if (signal.aborted) return stop()
      const chunks: Buffer[] = []
      let size = 0
      const take = (d: Buffer): void => {
        if (size < MAX_OUTPUT) chunks.push(d)
        size += d.length
      }
      stream.on('data', take)
      stream.stderr.on('data', take)
      stream.on('error', () => {})
      stream.on('close', () => finish(() => resolve(Buffer.concat(chunks).subarray(0, MAX_OUTPUT).toString('utf8'))))
      stream.end()
    })
  })
}

/** 화면에 그대로 보여줄 수 있게 색 지정 같은 제어 문자와 내부 표시를 지운다. */
const tidy = (out: string): string => out.replace(/\x1b\[[\d;]*[A-Za-z]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/^@start\n?/m, '').trim()

async function command(client: Client, text: string, signal: AbortSignal, parse: (out: string) => Outcome): Promise<Outcome> {
  const out = await execute(client, text, signal)
  if (!out.includes('@start')) return { state: 'missing', summary: '이 서버의 셸에서는 실행할 수 없습니다', output: tidy(out) }
  if (/^@missing$/m.test(out)) return { state: 'missing', summary: '서버에 필요한 명령이 없습니다' }
  const result = parse(tidy(out))
  return { ...result, output: tidy(out).replace(/^ ?@(http|port) /gm, '') }
}

/** 서버에 명령이 없어도 되도록 SSH 연결을 통해 직접 이어 본다. 막아 둔 서버면 undefined */
async function tunnel(client: Client, target: string, port: number, signal: AbortSignal): Promise<ToolItem | undefined> {
  const label = String(port)
  const opening = forwardOut(client, target, port)
  const late = Symbol()
  let timer: NodeJS.Timeout | undefined
  let onAbort = (): void => {}
  try {
    const won = await Promise.race([opening, new Promise<typeof late>((resolve) => {
      timer = setTimeout(() => resolve(late), PORT_TIMEOUT)
      onAbort = () => resolve(late)
      signal.addEventListener('abort', onAbort)
    })])
    if (won !== late) return { label, state: 'ok' }
    return { label, state: 'fail', note: '시간 초과' }
  } catch (err) {
    const { reason, message } = err as Error & { reason?: number }
    if (reason === 1 || /prohibited/i.test(message)) return undefined
    const note = /refused/i.test(message) ? '거부됨' : /timed out/i.test(message) ? '시간 초과' : /not known|resolve|resolution|nodename/i.test(message) ? '주소를 찾을 수 없음' : /unreachable|no route/i.test(message) ? '도달할 수 없음' : '연결 안 됨'
    return { label, state: 'fail', note }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
    opening.then((s) => (s.on('error', () => {}), s.destroy()), () => {})
  }
}

type Job = (client: Client, signal: AbortSignal) => Promise<Outcome>
/** 값이 잘못되었으면 접속하기 전에 던진다. */
function prepare({ kind, values }: ToolInput): Job {
  switch (kind) {
    case 'port': {
      const [target, ports] = [parseTarget(values.target), parsePorts(values.ports)]
      return async (client, signal) => {
        const items = await Promise.all(ports.map((p) => tunnel(client, target, p, signal)))
        if (items.every((i) => i !== undefined)) return summarize(items)
        // 터널을 막아 둔 서버
        return command(client, script(PORT, target, ...ports.map(String)), signal, (out) => {
          const found = parsePortLines(out)
          return found.length ? summarize(found) : fail('결과를 읽지 못했습니다')
        })
      }
    }
    case 'ping': return simple(script(PING, parseTarget(values.target)), parsePing)
    case 'dns': return simple(script(DNS, parseTarget(values.target)), parseDns)
    case 'http': return simple(script(HTTP, parseUrl(values.url)), parseHttp)
    case 'listen': return simple(script(LISTEN), parseListen)
  }
}
const simple = (text: string, parse: (out: string) => Outcome): Job => (client, signal) => command(client, text, signal, parse)

/** 고른 호스트마다 접속해 점검하고, 끝나는 대로 결과를 알린다. */
export class Tools {
  private runs = new Map<string, AbortController>()
  constructor(private conns: Connections, private emit: (event: AppEvent) => void) {}

  async run(id: string, input: ToolInput): Promise<void> {
    if (!TOOL_KINDS.includes(input.kind) || this.runs.has(id)) throw new Error('실행할 수 없는 도구입니다.')
    const job = prepare(input)
    const abort = new AbortController()
    this.runs.set(id, abort)
    const queue = [...new Set(input.hostIds)]
    const worker = async (): Promise<void> => {
      for (let hostId = queue.shift(); hostId; hostId = queue.shift()) {
        const tell = (result: Outcome): void => this.emit({ t: 'tool', id, result: { ...result, hostId: hostId! } })
        if (!abort.signal.aborted) tell({ state: 'running', summary: '' })
        const result = abort.signal.aborted ? undefined : await this.one(hostId, job, !input.interactive, abort.signal)
        tell(abort.signal.aborted ? { state: 'cancelled', summary: '중지했습니다' } : result!)
      }
    }
    try {
      await Promise.all(Array.from({ length: PARALLEL }, worker))
    } finally {
      this.runs.delete(id)
    }
  }

  private async one(hostId: string, job: Job, quiet: boolean, signal: AbortSignal): Promise<Outcome> {
    try {
      const lease = await this.conns.acquire(hostId, signal, quiet)
      try {
        return await job(lease.client, signal)
      } finally {
        lease.release()
      }
    } catch (err) {
      for (let e: unknown = err; e instanceof Error; e = e.cause) if (e instanceof NeedsLogin) return { state: 'login', summary: e.message }
      return fail(friendlyError(err))
    }
  }

  cancel(id: string): void {
    this.runs.get(id)?.abort()
  }
  cancelAll(): void {
    for (const abort of this.runs.values()) abort.abort()
  }
}
