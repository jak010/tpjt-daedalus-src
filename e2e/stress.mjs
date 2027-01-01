// 부하를 걸어 반응 속도를 잰다. 숫자는 참고용이며 통과/실패를 판정하지 않는다.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'
import { keygen, startSshd } from './sshd.mjs'

const root = mkdtempSync(join(tmpdir(), 'daedalus-stress-'))
const key = join(root, 'key')
keygen(key)
const server = await startSshd(root, 'a', [readFileSync(`${key}.pub`, 'utf8').trim()])
const data = join(root, 'data')
const many = join(root, 'many')
for (const d of [data, many, join(root, 'home'), join(root, 'up'), join(root, 'dest')]) mkdirSync(d)
for (let i = 0; i < 5000; i++) writeFileSync(join(many, `file-${i}.txt`), 'x')
for (let i = 0; i < 120; i++) writeFileSync(join(root, 'up', `u${i}.txt`), 'x'.repeat(1000))

const hosts = [{ id: 'h', label: 'h', address: '127.0.0.1', port: server.port, username: userInfo().username, auth: 'key', keyPath: key, tags: [], createdAt: 0 }]
const nodes = []
const edges = []
for (let g = 0; g < 50; g++) {
  nodes.push({ id: `g${g}`, type: 'group', position: { x: (g % 10) * 500, y: Math.floor(g / 10) * 500 }, width: 480, height: 450, data: { label: `g${g}`, color: 'blue' } })
}
for (let i = 0; i < 450; i++) {
  nodes.push({ id: `n${i}`, type: 'host', parentId: `g${i % 50}`, position: { x: 24 + (Math.floor(i / 50) % 2) * 224, y: 40 + Math.floor(i / 100) * 80 }, width: 200, height: 60, data: { hostId: 'h', label: 'h' } })
  if (i) edges.push({ id: `e${i}`, source: `n${i - 1}`, target: `n${i}`, sourceHandle: 'right', targetHandle: 'left', data: { label: '', line: 'solid', arrow: 'end', path: 'curve', color: 'slate' } })
}
writeFileSync(join(data, 'daedalus.json'), JSON.stringify({ version: 1, hosts, topologies: [{ id: 't', name: 't', nodes, edges, updatedAt: 0 }] }))

const app = await _electron.launch({ args: ['.', '--use-mock-keychain'], env: { ...process.env, HOME: join(root, 'home'), DAEDALUS_USER_DATA: data }, timeout: 15_000 })
app.process().stderr.on('data', (d) => /Unhandled|Uncaught|TypeError/.test(d) && console.log(`[main] ${d}`))
const page = await app.firstWindow({ timeout: 15_000 })
page.setDefaultTimeout(25_000)
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log('[renderer]', m.text().slice(0, 300)))
page.on('pageerror', (e) => console.log('[renderer]', String(e)))
const button = (name) => page.getByRole('button', { name, exact: true })
const timed = async (name, fn) => {
  // 측정하는 동안 화면이 가장 오래 멈춘 시간도 함께 기록한다.
  await page.evaluate(() => {
    window.stall = 0
    let last = performance.now()
    clearInterval(window.probe)
    window.probe = setInterval(() => {
      const now = performance.now()
      window.stall = Math.max(window.stall, now - last - 10)
      last = now
    }, 10)
  })
  const t = performance.now()
  await fn()
  const ms = Math.round(performance.now() - t)
  console.log(`${name}: ${ms}ms, 최대 멈춤 ${Math.round(await page.evaluate(() => window.stall))}ms`)
}
try {
  await button('h 접속').click()
  await button('신뢰하고 접속').click()
  await page.locator('.tab.term .dot.connected').waitFor()
  await page.waitForTimeout(800)
  const tail = () => page.locator('.xterm-rows').innerText()
  await timed('터미널 출력 20MB', async () => {
    await page.keyboard.type('head -c 15000000 /dev/zero | base64 -b 100; echo do""ne-1\n')
    await page.waitForFunction(() => document.querySelector('.xterm-rows').innerText.includes('done-1'))
  })
  await timed('작은 출력 20,000번', async () => {
    await page.keyboard.type('perl -e \'$|=1; for(1..20000){print "$_ "}\'; echo do""ne-2\n')
    await page.waitForFunction(() => document.querySelector('.xterm-rows').innerText.includes('done-2'))
  })
  await tail()
  await button('홈').click()
  await timed('노드 500개 그림이 있는 갤러리 열기', async () => {
    await button('토폴로지').click()
    await page.waitForFunction(() => document.querySelectorAll('.gallery .react-flow__node').length === 500)
  })
  await timed('노드 500개 토폴로지 열기', async () => {
    await button('t 토폴로지 열기').click()
    await page.waitForFunction(() => document.querySelectorAll('.canvas .react-flow__node').length === 500 && document.querySelectorAll('.react-flow__edge').length === 449)
  })
  await page.waitForTimeout(600)
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const dragFrom = async (sel) => {
    const b = await page.locator(sel).boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 20; i++) await page.mouse.move(b.x + b.width / 2 + i * 4, b.y + b.height / 2 + i * 2)
    await page.mouse.up()
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  }
  await timed('노드 1개 끌기', () => dragFrom('[data-id="n222"]'))
  await page.keyboard.press(`${mod}+a`)
  await timed('노드 500개 함께 끌기', () => dragFrom('[data-id="n222"]'))
  await button('SFTP').click()
  await page.getByLabel('SFTP로 접속할 호스트').selectOption('h')
  await button('연결').click()
  await button('SFTP 연결 끊기').waitFor()
  const pane = (name) => page.getByRole('region', { name, exact: true })
  const cd = async (p, dir) => {
    await pane(p).getByLabel('경로').fill(dir)
    await pane(p).getByLabel('경로').press('Enter')
  }
  await timed('파일 5,000개 폴더 열기', async () => {
    await cd('서버', many)
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="서버"] .file').length === 5000)
  })
  await timed('파일 하나 선택', () => pane('서버').getByText('file-10.txt', { exact: true }).click())
  await cd('서버', join(root, 'dest'))
  await cd('내 컴퓨터', join(root, 'up'))
  await pane('내 컴퓨터').getByText('u0.txt', { exact: true }).click()
  await pane('내 컴퓨터').getByText('u99.txt', { exact: true }).click({ modifiers: ['Shift'] })
  await timed('파일 120개 올리기', async () => {
    await button('업로드').click()
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="서버"] .file').length === 120)
  })
  const mem = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => `${m.type} ${Math.round(m.memory.workingSetSize / 1024)}MB`))
  console.log(`메모리: ${mem.join(', ')}`)
} catch (err) {
  console.error(err)
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
  server.stop()
}
