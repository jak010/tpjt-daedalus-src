export const hasSshd: boolean
export function freePort(): Promise<number>
export function keygen(path: string, passphrase?: string): void
export function startSshd(dir: string, name: string, publicKeys: string[]): Promise<{ port: number; stop(): void; log(): string }>
