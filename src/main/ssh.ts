import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import ssh2, { type AnyAuthMethod, type AuthenticationType, type Client } from 'ssh2'
import type { AppEvent, ConnState, Host } from '../shared/types'
import { detectOs } from './osinfo'
import type { Ask, PromptRequest } from './prompts'
import type { Store } from './store'

// ssh2는 CommonJS라서 Electron의 ESM 로더에서는 기본 내보내기로만 가져올 수 있다.
const { utils } = ssh2

const HANDSHAKE_TIMEOUT = 20_000
/** OpenSSH 서버의 기본 MaxSessions(10)를 넘지 않도록 연결 하나를 나눠 쓰는 최대 수 */
const MAX_SHARED = 8

export const expandHome = (path: string): string => (path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path)

export function friendlyError(err: unknown): string {
  const e = err as NodeJS.ErrnoException & { level?: string }
  switch (e?.code) {
    case 'ECONNREFUSED': return '서버가 연결을 거부했습니다. 주소와 포트를 확인하세요.'
    case 'ENOTFOUND': return '주소를 찾을 수 없습니다. 호스트 이름을 확인하세요.'
    case 'ETIMEDOUT':
    case 'EHOSTUNREACH':
    case 'ENETUNREACH': return '서버에 도달할 수 없습니다. 네트워크 상태를 확인하세요.'
    case 'ECONNRESET': return '서버가 연결을 끊었습니다.'
    case 'EADDRINUSE': return '이미 사용 중인 포트입니다.'
    case 'EACCES': return '권한이 없습니다.'
  }
  if (e?.level === 'client-authentication') return '인증에 실패했습니다. 사용자 이름과 인증 정보를 확인하세요.'
  return e?.message || String(err)
}

/** 묻지 않기로 한 접속에서 사용자의 입력이 필요해진 경우 */
export class NeedsLogin extends Error {}
const needs = (r: PromptRequest): NeedsLogin =>
  new NeedsLogin(r.kind === 'input' ? '로그인에 입력이 필요합니다' : r.previous ? '호스트 키가 바뀌어 확인이 필요합니다' : '처음 접속하는 서버라 확인이 필요합니다')

interface Conn {
  hostId: string
  client: Client
  refs: number
  state: ConnState
  stale: boolean
  /** 사용자에게 묻지 않고, 물어야 하면 접속을 포기한다. */
  quiet: boolean
  abort: AbortController
  ready: Promise<void>
  parent?: Lease
  onClose: Set<() => void>
}

export interface Lease {
  client: Client
  release(): void
  /** 연결이 끊어지면 호출된다. 반환값으로 구독을 해제한다. */
  onClose(listener: () => void): () => void
}

export function forwardOut(client: Client, host: string, port: number): Promise<Duplex> {
  return new Promise((resolve, reject) =>
    client.forwardOut('127.0.0.1', 0, host, port, (err, stream) => (err ? reject(err) : resolve(stream)))
  )
}

/** 호스트별 SSH 연결을 만들고 터미널, SFTP, 포워딩이 공유하게 한다. */
export class Connections {
  private conns = new Map<string, Conn[]>()

  constructor(private store: Store, private ask: Ask, private emit: (event: AppEvent) => void) {}

  states(): Record<string, ConnState> {
    return Object.fromEntries([...this.conns.keys()].map((id) => [id, this.stateOf(id)]))
  }
  private stateOf(hostId: string): ConnState {
    const states = (this.conns.get(hostId) ?? []).map((c) => c.state)
    return states.includes('connected') ? 'connected' : states.includes('connecting') ? 'connecting' : 'idle'
  }
  private publish(hostId: string): void {
    this.emit({ t: 'conn', hostId, state: this.stateOf(hostId) })
  }

  /** 이미 연결되어 있으면 그 연결을 돌려준다. 새로 접속하지는 않는다. */
  connected(hostId: string): Client | undefined {
    return this.conns.get(hostId)?.find((c) => c.state === 'connected' && !c.stale)?.client
  }

  /** 접속 정보가 바뀌면 기존 연결은 유지하되 새 요청에는 재사용하지 않는다. */
  invalidate(hostId: string): void {
    for (const c of this.conns.get(hostId) ?? []) c.stale = true
  }

  async acquire(hostId: string, signal?: AbortSignal, quiet = false): Promise<Lease> {
    // 묻지 않고 맺는 중인 연결은 포기할 수 있으므로, 물어도 되는 쪽에서는 기다리지 않는다.
    let conn = this.conns.get(hostId)?.find((c) => !c.stale && c.refs < MAX_SHARED && (quiet || !c.quiet || c.state === 'connected'))
    if (!conn) {
      conn = this.open(this.store.host(hostId), quiet)
      this.conns.set(hostId, [...(this.conns.get(hostId) ?? []), conn])
      this.publish(hostId)
    }
    const c = conn
    c.refs++
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      if (--c.refs === 0) this.shutdown(c)
    }
    try {
      await (signal ? Promise.race([c.ready, aborted(signal)]) : c.ready)
    } catch (err) {
      release()
      throw err
    }
    return {
      client: c.client,
      release,
      onClose: (listener) => {
        if (c.state === 'idle') queueMicrotask(listener) // 구독하기 전에 이미 끊어진 경우
        c.onClose.add(listener)
        return () => c.onClose.delete(listener)
      }
    }
  }

  closeAll(): void {
    for (const c of [...this.conns.values()].flat()) this.shutdown(c)
  }

  private shutdown(c: Conn): void {
    c.abort.abort()
    c.client.end()
    this.drop(c)
  }

  private drop(c: Conn): void {
    const list = this.conns.get(c.hostId)
    if (!list?.includes(c)) return
    const rest = list.filter((x) => x !== c)
    if (rest.length) this.conns.set(c.hostId, rest)
    else this.conns.delete(c.hostId)
    c.state = 'idle'
    this.publish(c.hostId)
    c.parent?.release()
    c.parent = undefined
    for (const listener of [...c.onClose]) listener()
  }

  private open(host: Host, quiet: boolean): Conn {
    const conn: Conn = {
      hostId: host.id,
      client: new ssh2.Client(),
      refs: 0,
      state: 'connecting',
      stale: false,
      quiet,
      abort: new AbortController(),
      ready: Promise.resolve(),
      onClose: new Set()
    }
    conn.ready = this.handshake(conn, host).then(
      () => {
        conn.state = 'connected'
        this.publish(host.id)
        try {
          this.store.touchHost(host.id)
          this.emit({ t: 'hosts' })
        } catch {
          // 최근 접속 시각을 저장하지 못해도 접속은 유효하다.
        }
        void this.recordOs(conn, host)
      },
      (err) => {
        conn.client.destroy()
        this.drop(conn)
        throw new Error(friendlyError(err), { cause: err })
      }
    )
    conn.ready.catch(() => {}) // 대기자가 먼저 떠난 경우의 unhandled rejection 방지
    return conn
  }

  /** 직접 적은 OS가 있으면 서버에 묻지 않는다. 알아내지 못해도 접속에는 영향이 없다. */
  private async recordOs(conn: Conn, host: Host): Promise<void> {
    if (host.os) return
    try {
      const os = await detectOs(conn.client)
      // 묻는 사이 접속 정보가 바뀌었다면 다른 서버의 값일 수 있다.
      if (os && !conn.stale && this.store.setDetectedOs(host.id, os)) this.emit({ t: 'hosts' })
    } catch {
      // 명령 실행을 막아 둔 서버
    }
  }

  private async handshake(conn: Conn, host: Host): Promise<void> {
    const { client, abort: { signal } } = conn
    let sock: Duplex | undefined
    if (host.jumpHostId) {
      try {
        const parent = await this.acquire(host.jumpHostId, signal, conn.quiet)
        if (signal.aborted) {
          parent.release()
          throw new Error('접속을 취소했습니다.')
        }
        conn.parent = parent
        sock = await forwardOut(parent.client, host.address, host.port)
      } catch (err) {
        const jump = this.store.host(host.jumpHostId).label
        throw new Error(`점프 호스트 "${jump}" 경유 실패: ${friendlyError(err)}`, { cause: err })
      }
    }
    if (signal.aborted) throw new Error('접속을 취소했습니다.')

    await new Promise<void>((resolve, reject) => {
      // 사용자가 입력하는 시간은 제한 시간에서 제외한다.
      let timer: NodeJS.Timeout | undefined
      const arm = (): void => {
        clearTimeout(timer)
        timer = setTimeout(() => fail(new Error('응답 시간이 초과되었습니다.')), HANDSHAKE_TIMEOUT)
      }
      const ask = async (request: PromptRequest) => {
        if (conn.quiet) return (fail(needs(request)), null)
        clearTimeout(timer)
        const reply = await this.ask(request, signal)
        if (!settled) arm()
        return reply
      }
      let settled = false
      const fail = (err: unknown): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      }
      signal.addEventListener('abort', () => fail(new Error('접속을 취소했습니다.')), { once: true })

      const remember: { password?: string; passphrase?: string } = {}
      const auth = authenticate(host, this.store, ask, remember)

      client.on('ready', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try {
          // 접속하는 사이 인증 정보를 고쳤으면 방금 쓴 값이 어디에 속하는지 알 수 없다.
          if (conn.stale) return resolve()
          if (remember.password) this.store.setSecret(host.id, 'password', remember.password)
          if (remember.passphrase) this.store.setSecret(host.id, 'passphrase', remember.passphrase)
        } catch {
          // 저장에 실패해도 접속 자체는 유효하다.
        }
        resolve()
      })
      client.on('error', (err: Error & { level?: string }) => {
        // 에이전트 오류는 치명적이지 않으며 ssh2가 다음 인증 방식으로 넘어간다.
        if (err.level === 'agent' || err.message.startsWith('Error while signing')) return
        fail(err)
      })
      client.on('close', () => {
        fail(new Error('서버가 연결을 끊었습니다.'))
        this.drop(conn)
      })

      arm()
      client.connect({
        host: host.address,
        port: host.port,
        username: host.username,
        sock,
        readyTimeout: 0,
        keepaliveInterval: 15_000,
        keepaliveCountMax: 3,
        hostVerifier: (key: Buffer, verify: (ok: boolean) => void) => {
          this.verifyHostKey(host, key, ask).then(
            (ok) => {
              if (!ok) fail(new Error('호스트 키를 신뢰하지 않아 접속을 중단했습니다.'))
              verify(ok)
            },
            (err) => {
              fail(err)
              verify(false)
            }
          )
        },
        authHandler: ((left: AuthenticationType[] | null, _partial: boolean, next: (m: AnyAuthMethod | false) => void) => {
          auth.next(left ?? []).then(
            (r) => next(r.done ? false : r.value),
            (err) => {
              fail(err)
              next(false)
            }
          )
        }) as never
      })
    })
  }

  private async verifyHostKey(host: Host, key: Buffer, ask: (r: PromptRequest) => ReturnType<Ask>): Promise<boolean> {
    // 사설망 주소는 경유지마다 다른 서버일 수 있으므로 점프 호스트까지 포함해 구분한다.
    const id = `${host.address}:${host.port}${host.jumpHostId ? `@${host.jumpHostId}` : ''}`
    const encoded = key.toString('base64')
    const known = this.store.knownHosts().find((k) => k.id === id)
    if (known?.key === encoded) return true

    const keyType = key.subarray(4, 4 + key.readUInt32BE(0)).toString('ascii')
    const fingerprint = `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
    const reply = await ask({
      kind: 'hostkey',
      hostLabel: host.label,
      address: `${host.address}:${host.port}`,
      keyType,
      fingerprint,
      previous: known?.fingerprint
    })
    if (!reply) return false
    this.store.trustHost({
      id, address: host.address, port: host.port, viaHostId: host.jumpHostId, keyType, key: encoded, fingerprint
    })
    this.emit({ t: 'knownHosts' })
    return true
  }
}

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const fail = (): void => reject(new Error('접속을 취소했습니다.'))
    if (signal.aborted) fail()
    else signal.addEventListener('abort', fail, { once: true })
  })
}

/**
 * 시도할 인증 방식을 순서대로 내놓는다. next(left)의 left는 서버가 아직 허용하는 방식 목록이다.
 * 먼저 none을 보내 허용 목록을 받아, 서버가 받지 않는 방식을 사용자에게 묻지 않게 한다.
 */
async function* authenticate(
  host: Host,
  store: Store,
  ask: (r: PromptRequest) => ReturnType<Ask>,
  remember: { password?: string; passphrase?: string }
): AsyncGenerator<AnyAuthMethod, void, AuthenticationType[]> {
  const username = host.username
  const cancelled = new Error('인증을 취소했습니다.')
  const passphraseMemory = store.memory(host.id, 'passphrase')
  const passwordMemory = store.memory(host.id, 'password')
  let left = yield { type: 'none', username }

  if (host.auth === 'key') {
    const path = expandHome(host.keyPath ?? '')
    let key: Buffer
    try {
      key = readFileSync(path)
    } catch {
      throw new Error(`개인 키 파일을 읽을 수 없습니다: ${path}`)
    }
    let passphrase = store.secret(host.id, 'passphrase')
    for (let tries = 0; ; tries++) {
      const parsed = utils.parseKey(key, passphrase)
      if (!(parsed instanceof Error)) break
      if (!/encrypted|passphrase|decrypt/i.test(parsed.message)) throw new Error(`지원하지 않는 개인 키 형식입니다: ${path}`)
      if (tries === 3) throw new Error('개인 키 암호가 올바르지 않습니다.')
      const reply = await ask({
        kind: 'input',
        hostLabel: host.label,
        title: '개인 키 암호',
        message: tries ? '암호가 올바르지 않습니다. 다시 입력하세요.' : path,
        fields: [{ label: '암호', echo: false }],
        ...passphraseMemory
      })
      if (!reply) throw cancelled
      passphrase = reply.values[0] ?? ''
      remember.passphrase = reply.remember ? passphrase : undefined
    }
    if (left.includes('publickey')) left = yield { type: 'publickey', username, key, passphrase }
  }

  if (host.auth === 'auto') {
    const agent = process.env.SSH_AUTH_SOCK ?? (process.platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : undefined)
    if (agent && left.includes('publickey')) left = yield { type: 'agent', username, agent }
    for (const name of ['id_ed25519', 'id_ecdsa', 'id_rsa']) {
      const path = join(homedir(), '.ssh', name)
      if (!left.includes('publickey') || !existsSync(path)) continue
      const key = readFileSync(path)
      // 암호가 걸린 기본 키는 에이전트에 맡기고 여기서는 묻지 않는다.
      if (utils.parseKey(key) instanceof Error) continue
      left = yield { type: 'publickey', username, key }
    }
  }

  const saved = store.secret(host.id, 'password')
  let triedPassword = false
  for (let tries = 0; tries < 3 && left.includes('password'); tries++) {
    let password = tries === 0 ? saved : undefined
    if (password === undefined) {
      const reply = await ask({
        kind: 'input',
        hostLabel: host.label,
        title: '비밀번호',
        message: triedPassword ? '비밀번호가 올바르지 않습니다. 다시 입력하세요.' : `${username}@${host.address}`,
        fields: [{ label: '비밀번호', echo: false }],
        ...passwordMemory
      })
      if (!reply) throw cancelled
      password = reply.values[0] ?? ''
      remember.password = reply.remember ? password : undefined
    }
    triedPassword = true
    left = yield { type: 'password', username, password }
  }

  // 비밀번호가 이미 거절된 서버에서는 같은 질문을 반복하지 않는다(추가 인증 단계일 때만 진행).
  let useSaved = saved !== undefined && !triedPassword
  for (let tries = 0; tries < 3 && left.includes('keyboard-interactive'); tries++) {
    if (triedPassword && left.includes('password')) return
    let stop = false
    left = yield {
      type: 'keyboard-interactive',
      username,
      prompt: (name, instructions, _lang, prompts, finish) => {
        if (!prompts.length) return finish([])
        if (useSaved && prompts.length === 1 && !prompts[0].echo && /password|암호/i.test(prompts[0].prompt)) {
          useSaved = false
          return finish([saved!])
        }
        void ask({
          kind: 'input',
          hostLabel: host.label,
          title: name || '추가 인증',
          message: instructions || undefined,
          fields: prompts.map((p) => ({ label: p.prompt.replace(/:\s*$/, ''), echo: !!p.echo })),
          canRemember: false
        }).then((reply) => {
          if (!reply) stop = true
          finish(reply?.values ?? prompts.map(() => ''))
        })
      }
    }
    if (stop) throw cancelled
  }
}
