import { connect } from 'node:net'
import type { AppEvent, Health, Host } from '../shared/types'
import { forwardOut, type Connections } from './ssh'
import type { Store } from './store'

const TIMEOUT = 4000
/** 호스트가 많아도 한꺼번에 연결을 쏟아 내지 않는다. */
const PARALLEL = 16

const reasonOf = (err: unknown): string => {
  switch ((err as NodeJS.ErrnoException)?.code) {
    case 'ECONNREFUSED': return 'SSH 포트가 닫혀 있습니다'
    case 'ENOTFOUND': return '주소를 찾을 수 없습니다'
    case 'EHOSTUNREACH':
    case 'ENETUNREACH': return '네트워크에서 도달할 수 없습니다'
  }
  return '응답 시간이 초과되었습니다'
}

/** 로그인하지 않고 SSH 포트가 연결을 받는지만 확인한다. */
export class HealthChecker {
  private running = new Set<string>()
  constructor(private store: Store, private conns: Connections, private emit: (event: AppEvent) => void) {}

  async check(ids?: string[]): Promise<void> {
    const queue = this.store.hosts().filter((h) => (!ids || ids.includes(h.id)) && !this.running.has(h.id))
    for (const h of queue) this.running.add(h.id)
    const worker = async (): Promise<void> => {
      for (let h = queue.shift(); h; h = queue.shift()) {
        const health = await this.probe(h)
        this.running.delete(h.id)
        this.emit({ t: 'health', hostId: h.id, health })
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker))
  }

  private async probe(host: Host): Promise<Health> {
    const started = performance.now()
    const up = (): Health => ({ state: 'up', ms: Math.max(1, Math.round(performance.now() - started)) })
    if (!host.jumpHostId) {
      return new Promise((resolve) => {
        const socket = connect({ host: host.address, port: host.port })
        const done = (health: Health): void => {
          clearTimeout(timer)
          socket.destroy()
          resolve(health)
        }
        const timer = setTimeout(() => done({ state: 'down', reason: reasonOf(null) }), TIMEOUT)
        socket.once('connect', () => done(up()))
        socket.on('error', (err) => done({ state: 'down', reason: reasonOf(err) }))
      })
    }
    // 상태를 보려고 점프 호스트에 새로 로그인하지는 않는다.
    const jump = this.conns.connected(host.jumpHostId)
    if (!jump) return { state: 'unknown', reason: '점프 호스트에 접속하면 확인할 수 있습니다' }
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ state: 'down', reason: reasonOf(null) }), TIMEOUT)
      forwardOut(jump, host.address, host.port).then(
        (stream) => {
          stream.on('error', () => {})
          stream.destroy()
          clearTimeout(timer)
          resolve(up())
        },
        (err: Error) => {
          clearTimeout(timer)
          resolve(/prohibited|not connected/i.test(err.message)
            ? { state: 'unknown', reason: '점프 호스트를 거쳐 확인할 수 없습니다' }
            : { state: 'down', reason: '점프 호스트에서 연결할 수 없습니다' })
        }
      )
    })
  }
}
