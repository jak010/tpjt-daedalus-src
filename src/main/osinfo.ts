import type { Client } from 'ssh2'

const TIMEOUT = 10_000
const MAX_OUTPUT = 16_384

/** 서버가 보낸 값이므로 제어 문자를 없애고 길이를 제한한다. */
const clean = (text: string): string | undefined => text.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 60) || undefined

/** `cat /etc/os-release; sw_vers; uname -sr`의 출력에서 표시할 이름을 고른다. */
export function parseOs(output: string): string | undefined {
  const field = (pattern: RegExp): string | undefined => pattern.exec(output)?.[1]
  const pretty = field(/^PRETTY_NAME=(.*)$/m)?.trim().replace(/^(["'])(.*)\1$/, '$2')
  if (pretty) return clean(pretty)
  const mac = field(/^ProductVersion:\s*(.+)$/m)
  if (mac) return clean(`${field(/^ProductName:\s*(.+)$/m) ?? 'macOS'} ${mac}`)
  // 배포판 정보가 없는 Linux, BSD 등
  return clean(field(/^((?:Linux|FreeBSD|OpenBSD|NetBSD|DragonFly|SunOS|AIX|HP-UX|Darwin)\s+\S+)\s*$/m) ?? '')
}
export function parseWindows(output: string): string | undefined {
  const version = /Microsoft Windows \[[^\]]*?(\d+(?:\.\d+)+)\]/.exec(output)?.[1]
  return version && `Windows ${version}`
}

function run(client: Client, command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT)
    client.exec(command, (err, stream) => {
      if (err) return (clearTimeout(timer), reject(err))
      let out = ''
      setTimeout(() => stream.close(), TIMEOUT).unref()
      stream.on('data', (d: Buffer) => {
        if (out.length < MAX_OUTPUT) out += d.toString('utf8')
      })
      stream.stderr.resume()
      stream.on('error', () => {})
      stream.on('close', () => (clearTimeout(timer), resolve(out)))
      stream.end()
    })
  })
}

/** 읽기만 하는 명령으로 OS 이름을 알아낸다. 셸 종류를 가리지 않도록 리다이렉션은 쓰지 않는다. */
export async function detectOs(client: Client): Promise<string | undefined> {
  return parseOs(await run(client, 'cat /etc/os-release; sw_vers; uname -sr')) ?? parseWindows(await run(client, 'cmd /c ver'))
}
