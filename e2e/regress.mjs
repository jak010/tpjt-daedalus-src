// 실제 앱에서 발견했던 결함이 다시 생기지 않는지 확인한다.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import electron from 'electron'
import { _electron } from 'playwright-core'
import { keygen, startSshd } from './sshd.mjs'

const root = mkdtempSync(join(tmpdir(), 'daedalus-regress-'))
const key = join(root, 'key')
keygen(key)
const server = await startSshd(root, 'a', [readFileSync(`${key}.pub`, 'utf8').trim()])
const data = join(root, 'data')
for (const d of ['data', 'home', 'slow', 'fast', 'up']) mkdirSync(join(root, d))
for (let i = 0; i < 3; i++) writeFileSync(join(root, 'up', `u${i}`), 'x')
writeFileSync(join(root, 'home', 'local.txt'), 'x')
const host = { id: 'h', label: 'h', address: '127.0.0.1', port: server.port, username: userInfo().username, auth: 'key', keyPath: key, tags: [], createdAt: 0 }
const node = (id, x) => ({ id, type: 'host', position: { x, y: 0 }, width: 200, height: 60, data: { hostId: 'h', label: 'h' } })
writeFileSync(join(data, 'daedalus.json'), JSON.stringify({ version: 1, hosts: [host], topologies: [{ id: 't', name: 't', nodes: [node('a', 0), node('b', 300)], edges: [], updatedAt: 0 }] }))
const env = { ...process.env, HOME: join(root, 'home'), DAEDALUS_USER_DATA: data }
const saved = () => JSON.parse(readFileSync(join(data, 'daedalus.json'), 'utf8')).topologies[0].nodes
const app = await _electron.launch({ args: ['.', '--use-mock-keychain'], env, timeout: 15_000 })
const page = await app.firstWindow({ timeout: 15_000 })
page.setDefaultTimeout(6000)
const button = (name) => page.getByRole('button', { name, exact: true })
let failed = 0
const check = async (name, fn) => {
  try {
    await fn()
    console.log(`ok  ${name}`)
  } catch (err) {
    failed++
    console.log(`FAIL  ${name}\n      ${String(err.message).split('\n').slice(0, 4).join(' ')}`)
  }
}
const pane = (name) => page.getByRole('region', { name, exact: true })
let closed = false
try {
  /** 메뉴를 누르면 갤러리가 먼저 나오므로, 첫 그림을 골라 편집 화면을 연다. */
  const openTopology = async () => {
    await button('토폴로지').click()
    await page.getByRole('button', { name: /토폴로지 열기$/ }).first().click()
    await page.locator('.canvas').waitFor()
  }
  await openTopology()
  const nodes = page.locator('.react-flow__node')
  await nodes.first().waitFor()

  await check('아무것도 고르지 않고 Backspace를 누르면 실행 취소 기록이 생기지 않는다', async () => {
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(200)
    assert.equal(await button('실행 취소').isDisabled(), true)
  })
  await check('다른 화면에서 누른 Delete가 토폴로지를 지우지 않는다', async () => {
    await nodes.first().click()
    await button('SFTP').click()
    await pane('내 컴퓨터').getByText('local.txt').click()
    await page.keyboard.press('Delete')
    await page.waitForTimeout(500)
    assert.equal(saved().length, 2)
    await openTopology()
    await nodes.first().waitFor()
    assert.equal(await nodes.count(), 2)
    await button('SFTP').click()
  })
  await check('늦게 도착한 폴더 목록이 최신 목록을 덮지 않는다', async () => {
    await app.evaluate(({ ipcMain }, slow) => {
      // 첫 폴더의 응답만 늦춘다.
      const original = ipcMain._invokeHandlers.get('api:localList')
      ipcMain._invokeHandlers.set('api:localList', async (e, path) => {
        const r = await original(e, path)
        if (path === slow) await new Promise((ok) => setTimeout(ok, 600))
        return r
      })
    }, join(root, 'slow'))
    const path = pane('내 컴퓨터').getByLabel('경로')
    for (const d of ['slow', 'fast']) {
      await path.fill(join(root, d))
      await path.press('Enter')
    }
    await page.waitForTimeout(1000)
    assert.ok((await path.inputValue()).endsWith('/fast'), await path.inputValue())
  })
  await check('전송이 끝나 목록이 갱신되어도 선택과 입력 중인 경로가 유지된다', async () => {
    await page.getByLabel('SFTP로 접속할 호스트').selectOption('h')
    await button('연결').click()
    await button('신뢰하고 접속').click()
    await button('SFTP 연결 끊기').waitFor()
    const remote = pane('서버').getByLabel('경로')
    await remote.fill(join(root, 'up'))
    await remote.press('Enter')
    const file = pane('서버').getByRole('option').filter({ hasText: 'u0' })
    await file.click()
    await remote.fill('/typing')
    await pane('내 컴퓨터').getByLabel('경로').fill(join(root, 'home'))
    await pane('내 컴퓨터').getByLabel('경로').press('Enter')
    await pane('내 컴퓨터').getByText('local.txt').click()
    await button('업로드').click()
    await pane('서버').getByText('local.txt').waitFor()
    assert.equal(await file.getAttribute('aria-selected'), 'true')
    assert.equal(await remote.inputValue(), '/typing')
  })
  await check('같은 데이터로 앱을 두 번 실행하지 않는다', async () => {
    const second = spawn(electron, ['.', '--use-mock-keychain'], { env, stdio: 'ignore' })
    const code = await new Promise((r) => {
      const timer = setTimeout(() => (second.kill(), r('계속 실행됨')), 5000)
      second.on('exit', (c) => (clearTimeout(timer), r(c)))
    })
    assert.equal(code, 0)
  })
  await check('편집 직후 앱을 끝내도 저장된다', async () => {
    await openTopology()
    await nodes.first().click()
    await page.keyboard.press('Delete')
    await app.evaluate(({ app }) => app.quit()).catch(() => {})
    closed = true
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(saved().length, 1)
  })
} finally {
  if (!closed) await app.close().catch(() => {})
  server.stop()
}
process.exitCode = failed ? 1 : 0
