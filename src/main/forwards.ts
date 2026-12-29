import { connect, createServer, type Server, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { AcceptConnection, ClientChannel, RejectConnection, TcpConnectionDetails } from 'ssh2'
import type { AppEvent, Forward, ForwardStatus } from '../shared/types'
import { forwardOut, friendlyError, type Connections, type Lease } from './ssh'
import type { Store } from './store'

interface Active {
  abort: AbortController
  lease?: Lease
  server?: Server
  sockets: Set<Duplex>
  cleanup: (() => void)[]
}

export class Forwards {
  private active = new Map<string, Active>()
  private status = new Map<string, ForwardStatus>()
  constructor(private store: Store, private conns: Connections, private emit: (event: AppEvent) => void) {}

  statuses(): ForwardStatus[] {
    return [...this.status.values()]
  }
  private set(status: ForwardStatus): void {
    this.status.set(status.id, status)
    this.emit({ t: 'forward', status })
  }

  async start(id: string): Promise<void> {
    if (this.active.has(id)) return
    const rule = this.store.forward(id)
    const a: Active = { abort: new AbortController(), sockets: new Set(), cleanup: [] }
    this.active.set(id, a)
    this.set({ id, state: 'starting' })
    try {
      a.lease = await this.conns.acquire(rule.hostId, a.abort.signal)
      if (rule.type === 'local') await this.listenLocal(rule, a)
      else await this.listenRemote(rule, a)
      if (a.abort.signal.aborted) throw new Error('시작을 취소했습니다.')
      a.cleanup.push(a.lease.onClose(() => this.teardown(id, a, { id, state: 'error', error: '연결이 끊어졌습니다.' })))
      this.set({ id, state: 'active' })
    } catch (err) {
      if (this.active.get(id) === a) this.teardown(id, a, { id, state: 'error', error: friendlyError(err) })
      else this.dispose(a)
    }
  }

  stop(id: string): void {
    const a = this.active.get(id)
    if (a) this.teardown(id, a, { id, state: 'stopped' })
    else if (this.status.has(id)) this.set({ id, state: 'stopped' })
  }

  stopAll(): void {
    for (const id of [...this.active.keys()]) this.stop(id)
  }
  /** 켜져 있던 규칙이면 바뀐 내용으로 다시 켠다. */
  restart(id: string): void {
    if (!this.active.has(id)) return
    this.stop(id)
    void this.start(id)
  }

  stopForHost(hostId: string): void {
    for (const rule of this.store.forwards()) if (rule.hostId === hostId) this.stop(rule.id)
  }

  private teardown(id: string, a: Active, status: ForwardStatus): void {
    if (this.active.get(id) !== a) return
    this.active.delete(id)
    this.dispose(a)
    this.set(status)
  }
  private dispose(a: Active): void {
    a.abort.abort()
    a.server?.close()
    for (const s of a.sockets) s.destroy()
    for (const fn of a.cleanup.splice(0)) fn()
    a.lease?.release()
  }

  private pipe(a: Active, left: Duplex, right: Duplex): void {
    for (const [self, other] of [[left, right], [right, left]]) {
      a.sockets.add(self)
      self.on('error', () => other.destroy())
      self.on('close', () => {
        a.sockets.delete(self)
        // 정상적으로 끝난 쪽이 보낸 마지막 데이터는 끝까지 전달한 뒤 닫는다.
        if (!self.readableEnded || other.writableFinished) other.destroy()
        else other.once('finish', () => other.destroy())
      })
    }
    left.pipe(right).pipe(left)
  }

  private listenLocal(rule: Forward, a: Active): Promise<void> {
    const server = createServer({ allowHalfOpen: true }, (socket: Socket) => {
      socket.on('error', () => {})
      a.sockets.add(socket)
      socket.on('close', () => a.sockets.delete(socket))
      forwardOut(a.lease!.client, rule.targetHost, rule.targetPort).then(
        (stream) => (socket.destroyed || a.abort.signal.aborted ? stream.destroy() : this.pipe(a, socket, stream)),
        () => socket.destroy()
      )
    })
    a.server = server
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(rule.bindPort, rule.bindAddr, () => {
        server.off('error', reject)
        server.on('error', () => {})
        resolve()
      })
    })
  }

  private async listenRemote(rule: Forward, a: Active): Promise<void> {
    const { client } = a.lease!
    const onConnection = (info: TcpConnectionDetails, accept: AcceptConnection<ClientChannel>, _reject: RejectConnection): void => {
      if (info.destPort !== rule.bindPort) return // 같은 연결을 쓰는 다른 규칙의 몫
      const socket = connect({ port: rule.targetPort, host: rule.targetHost, allowHalfOpen: true })
      this.pipe(a, socket, accept())
    }
    client.on('tcp connection', onConnection)
    a.cleanup.push(() => client.off('tcp connection', onConnection))
    await new Promise<void>((resolve, reject) =>
      client.forwardIn(rule.bindAddr, rule.bindPort, (err) =>
        err ? reject(new Error('서버가 원격 포트 열기를 거부했습니다. 이미 사용 중이거나 허용되지 않은 포트일 수 있습니다.')) : resolve()
      )
    )
    a.cleanup.push(() => {
      try {
        client.unforwardIn(rule.bindAddr, rule.bindPort, () => {})
      } catch {
        // 연결이 이미 닫혔다면 서버도 포트를 정리한다.
      }
    })
  }
}
