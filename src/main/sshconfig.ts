import { existsSync, globSync, readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { ConfigCandidate, Host, HostInput } from '../shared/types'

interface Block {
  patterns: string[]
  options: [key: string, value: string][]
}

const home = (path: string, dir: string): string => (path.startsWith('~') ? join(dir, path.slice(1)) : path)

function parseLine(line: string): [string, string[]] | null {
  const m = /^\s*([A-Za-z]\w*)(?:\s*=\s*|\s+)(.*?)\s*$/.exec(line)
  if (!m) return null
  const args: string[] = []
  for (const t of m[2].matchAll(/"([^"]*)"|(\S+)/g)) {
    if (t[2]?.startsWith('#')) break
    args.push(t[1] ?? t[2])
  }
  return args.length ? [m[1].toLowerCase(), args] : null
}

/** Match 블록은 조건 평가(명령 실행 포함)가 필요해 가져오지 않는다. */
function readBlocks(file: string, homeDir: string, depth = 0, inherited: string[] = ['*']): Block[] {
  if (depth > 8 || !existsSync(file)) return []
  const blocks: Block[] = [{ patterns: inherited, options: [] }]
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const parsed = parseLine(line)
    if (!parsed) continue
    const [key, args] = parsed
    if (key === 'host') blocks.push({ patterns: args, options: [] })
    else if (key === 'match') blocks.push({ patterns: [], options: [] })
    else if (key === 'include') {
      const { patterns } = blocks[blocks.length - 1]
      for (const pattern of args) {
        const full = home(pattern, homeDir)
        const abs = isAbsolute(full) ? full : join(homeDir, '.ssh', full)
        for (const f of globSync(abs).sort()) blocks.push(...readBlocks(f, homeDir, depth + 1, patterns))
      }
      blocks.push({ patterns, options: [] })
    } else blocks[blocks.length - 1].options.push([key, args.join(' ')])
  }
  return blocks
}

const toRegex = (glob: string): RegExp =>
  new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`)

function matches(patterns: string[], alias: string): boolean {
  let hit = false
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      if (toRegex(pattern.slice(1)).test(alias)) return false
    } else if (toRegex(pattern).test(alias)) hit = true
  }
  return hit
}

export function scanConfig(file = join(homedir(), '.ssh', 'config'), homeDir = homedir()): Omit<ConfigCandidate, 'exists'>[] {
  const blocks = readBlocks(file, homeDir)
  const aliases = [...new Set(blocks.flatMap((b) => b.patterns).filter((n) => !/[*?!]/.test(n)))]
  return aliases.map((alias) => {
    const opts = new Map<string, string>()
    for (const b of blocks) {
      if (!matches(b.patterns, alias)) continue
      for (const [k, v] of b.options) if (!opts.has(k)) opts.set(k, v) // OpenSSH와 같이 먼저 나온 값이 우선
    }
    const address = (opts.get('hostname') ?? alias).replace(/%h/g, alias)
    const username = opts.get('user') ?? userInfo().username
    const jump = opts.get('proxyjump')
    const identity = opts.get('identityfile')
    return {
      alias,
      address,
      port: Number(opts.get('port') ?? 22),
      username,
      keyPath: identity && identity !== 'none'
        ? identity.replace(/%d/g, homeDir).replace(/%h/g, address).replace(/%r/g, username).replace(/%%/g, '%')
        : undefined,
      jumps: jump && jump !== 'none' ? jump.split(',').map((s) => s.trim()).filter(Boolean) : []
    }
  })
}

function parseJump(spec: string): { username?: string; address: string; port: number } {
  const m = /^(?:ssh:\/\/)?(?:([^@]+)@)?(?:\[([^\]]+)\]|([^:]+))(?::(\d+))?$/.exec(spec)
  if (!m) throw new Error(`ProxyJump 값을 해석할 수 없습니다: ${spec}`)
  return { username: m[1], address: m[2] ?? m[3], port: m[4] ? Number(m[4]) : 22 }
}

/** 선택한 별칭과 그 점프 호스트를 등록한다. 이미 같은 이름의 호스트가 있으면 그것을 쓴다. */
export function importConfig(
  candidates: Omit<ConfigCandidate, 'exists'>[],
  selected: string[],
  existing: () => Host[],
  save: (input: HostInput) => Host
): number {
  let count = 0
  const byAlias = new Map(candidates.map((c) => [c.alias, c]))

  const ensure = (label: string, make: () => HostInput): Host => {
    const found = existing().find((h) => h.label === label)
    if (found) return found
    count++
    return save(make())
  }

  const resolve = (alias: string, trail: string[]): Host => {
    const c = byAlias.get(alias)!
    if (trail.includes(alias)) throw new Error(`ProxyJump가 순환합니다: ${[...trail, alias].join(' → ')}`)
    return ensure(alias, () => ({
      label: alias,
      address: c.address,
      port: c.port,
      username: c.username,
      auth: c.keyPath ? 'key' : 'auto',
      keyPath: c.keyPath,
      jumpHostId: chain(c.jumps, [...trail, alias], c.username),
      tags: [],
      group: undefined
    }))
  }

  const chain = (jumps: string[], trail: string[], username: string): string | undefined => {
    let via: Host | undefined
    for (const spec of jumps) {
      const prev = via
      const known = byAlias.get(spec)
      if (known && !prev) {
        via = resolve(spec, trail)
        continue
      }
      // 별칭 자체의 설정을 바꾸지 않도록, 여러 단계를 거치는 경유지는 별도 항목으로 만든다.
      const j = known ?? parseJump(spec)
      const label = prev ? `${spec} (${prev.label} 경유)` : spec
      via = ensure(label, () => ({
        label,
        address: j.address,
        port: j.port,
        username: j.username ?? username,
        auth: known?.keyPath ? 'key' : 'auto',
        keyPath: known?.keyPath,
        jumpHostId: prev?.id,
        tags: [],
        group: undefined
      }))
    }
    return via?.id
  }

  for (const alias of selected) if (byAlias.has(alias)) resolve(alias, [])
  return count
}
