export const hasSshd: boolean
export function freePort(): Promise<number>
export function keygen(path: string, passphrase?: string): void
export function startSshd(dir: string, name: string, publicKeys: string[], options?: { forwarding?: boolean }): Promise<{ port: number; stop(): void; log(): string }>
