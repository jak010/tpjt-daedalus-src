import { randomUUID } from 'node:crypto'
import type { AppEvent, Prompt, PromptReply } from '../shared/types'

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type PromptRequest = DistributiveOmit<Prompt, 'id'>
export type Ask = (request: PromptRequest, signal: AbortSignal) => Promise<PromptReply | null>

/** 접속 도중 사용자 입력이 필요할 때 렌더러에 묻고 답을 기다린다. */
export class Prompts {
  private pending = new Map<string, (reply: PromptReply | null) => void>()
  constructor(private emit: (event: AppEvent) => void) {}

  ask: Ask = (request, signal) =>
    new Promise((resolve) => {
      if (signal.aborted) return resolve(null)
      const id = randomUUID()
      const onAbort = (): void => {
        this.emit({ t: 'prompt:cancel', id })
        this.reply(id, null)
      }
      this.pending.set(id, (reply) => {
        signal.removeEventListener('abort', onAbort)
        resolve(reply)
      })
      signal.addEventListener('abort', onAbort)
      this.emit({ t: 'prompt', prompt: { ...request, id } as Prompt })
    })

  reply(id: string, reply: PromptReply | null): void {
    const resolve = this.pending.get(id)
    this.pending.delete(id)
    resolve?.(reply)
  }

  cancelAll(): void {
    for (const id of [...this.pending.keys()]) this.reply(id, null)
  }
}
