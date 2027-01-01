// 테스트용 OpenSSH 서버: 127.0.0.1의 임의 포트에서 현재 사용자 권한으로만 동작한다.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'

export const SSHD = '/usr/sbin/sshd'
export const hasSshd = existsSync(SSHD)

export const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })

export function keygen(path, passphrase = '') {
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-f', path])
}

export async function startSshd(dir, name, publicKeys, { forwarding = true } = {}) {
  const port = await freePort()
  const hostKey = join(dir, `${name}_hostkey`)
  if (!existsSync(hostKey)) keygen(hostKey)
  const authorized = join(dir, `${name}_authorized`)
  writeFileSync(authorized, publicKeys.join('\n'), { mode: 0o600 })
  const config = join(dir, `${name}_config`)
  writeFileSync(config, [
    `Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${hostKey}`, `AuthorizedKeysFile ${authorized}`,
    `PidFile ${join(dir, `${name}.pid`)}`, 'StrictModes no', 'UsePAM no', 'PasswordAuthentication no',
    'KbdInteractiveAuthentication no', `AllowTcpForwarding ${forwarding ? 'yes' : 'no'}`, 'Subsystem sftp internal-sftp'
  ].join('\n'))
  const child = spawn(SSHD, ['-D', '-e', '-f', config], { stdio: ['ignore', 'ignore', 'pipe'] })
  let log = ''
  child.stderr.on('data', (d) => (log += d))
  for (let i = 0; i < 50; i++) {
    const up = await new Promise((r) => {
      const c = connect(port, '127.0.0.1', () => (c.destroy(), r(true))).on('error', () => r(false))
    })
    if (up) return { port, stop: () => child.kill(), log: () => log }
    await new Promise((r) => setTimeout(r, 100))
  }
  child.kill()
  throw new Error(`sshd가 시작되지 않았습니다: ${log}`)
}
