// 도구 화면: 여러 호스트에서 네트워크를 점검한다.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'
import { freePort, keygen, startSshd } from './sshd.mjs'

const root = mkdtempSync(join(tmpdir(), 'daedalus-tools-'))
const shots = process.env.SHOTS ?? join(root, 'shots')
const [data, home, key] = ['data', 'home', 'key'].map((n) => join(root, n))
for (const d of [data, home, shots]) mkdirSync(d, { recursive: true })
keygen(key)
const pub = [readFileSync(`${key}.pub`, 'utf8').trim()]
const names = ['live', 'noforward', 'first']
const servers = await Promise.all(names.map((n) => startSshd(root, n, pub, { forwarding: n !== 'noforward' })))
const web = createServer((req, res) => {
  if (req.url === '/slow') return
  res.writeHead(req.url.startsWith('/bad') ? 503 : 200).end('ok')
})
await new Promise((r) => web.listen(0, '127.0.0.1', r))
const [webPort, closed, dead] = [web.address().port, await freePort(), await freePort()]
const host = (id, port, extra = {}) => ({ id, label: id, address: '127.0.0.1', port, username: userInfo().username, auth: 'key', keyPath: key, tags: [], group: '운영', createdAt: 0, ...extra })
const trust = (name, port) => {
  const [keyType, encoded] = readFileSync(join(root, `${name}_hostkey.pub`), 'utf8').split(' ')
  return { id: `127.0.0.1:${port}`, address: '127.0.0.1', port, keyType, key: encoded, fingerprint: 'SHA256:x', addedAt: 0 }
}
writeFileSync(join(data, 'daedalus.json'), JSON.stringify({
  version: 1, groups: [{ id: 'g', name: '운영', color: 'blue' }], topologies: [],
  hosts: [host('live', servers[0].port, { tags: ['web'] }), host('noforward', servers[1].port), host('first', servers[2].port), host('dead', dead, { group: undefined })],
  knownHosts: [trust('live', servers[0].port), trust('noforward', servers[1].port)]
}))
const app = await _electron.launch({ args: ['.', '--use-mock-keychain'], env: { ...process.env, HOME: home, DAEDALUS_USER_DATA: data, SSH_AUTH_SOCK: '' }, timeout: 15_000 })
const errors = []
let page
const step = async (name, fn) => {
  await fn()
  console.log(`ok  ${name}`)
}
const button = (name) => page.getByRole('button', { name, exact: true })
const tool = (name) => page.getByRole('radio', { name, exact: true }).click()
const row = (name) => page.locator('.tool-results li').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) })
const state = (name, value) => page.locator(`.tool-results li[data-state="${value}"]`).filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) }).waitFor()
const done = () => button('결과 복사').waitFor({ timeout: 25_000 })
const run = async () => {
  await page.getByRole('button', { name: /에서 실행$/ }).click()
  await done()
}
const check = (name) => page.locator('.tool-list').getByRole('checkbox', { name, exact: true })
const shot = (name) => page.screenshot({ path: join(shots, `tools-${name}.png`) })
try {
  page = await app.firstWindow({ timeout: 15_000 })
  page.setDefaultTimeout(6_000)
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.getByRole('navigation').getByRole('button', { name: '도구', exact: true }).click()

  await step('그룹을 한 번에 고르고, 잘못된 값은 실행하지 않는다', async () => {
    assert.equal(await button('호스트를 고르세요').isDisabled(), true)
    await check('운영 그룹 모두 고르기').check()
    await page.getByLabel('대상 주소').fill("x'; touch /tmp/no")
    await page.getByLabel('포트', { exact: true }).fill('80')
    await button('호스트 3개에서 실행').click()
    await page.getByRole('alert').waitFor()
    assert.equal(await page.locator('.tool-results').count(), 0)
    await check('dead').check()
  })

  await step('포트 확인: 열린 포트와 닫힌 포트를 구분하고, 터널을 막은 서버는 명령으로 확인한다', async () => {
    await page.getByLabel('대상 주소').fill('127.0.0.1')
    await page.getByLabel('포트', { exact: true }).fill(`${webPort}, ${closed}`)
    await run()
    for (const name of ['live', 'noforward']) {
      await state(name, 'warn')
      assert.match(await row(name).innerText(), /2개 중 1개 연결 안 됨/)
      assert.match(await row(name).locator('.tool-items [data-state="ok"]').innerText(), new RegExp(`^${webPort}`))
      assert.match(await row(name).locator('.tool-items [data-state="fail"]').innerText(), new RegExp(`^${closed}`))
    }
    await state('dead', 'fail')
    await shot('port')
  })

  await step('로그인 창을 띄우지 않고 표시하며, 눌러서 로그인하면 이어서 실행한다', async () => {
    await state('first', 'login')
    assert.equal(await page.locator('dialog[open]').count(), 0)
    await row('first').getByRole('button', { name: '로그인하고 실행' }).click()
    await button('신뢰하고 접속').click()
    await state('first', 'warn')
  })

  await step('실패한 호스트만 다시 실행한다', async () => {
    await button('실패한 1개 다시 실행').click()
    await done()
    await state('dead', 'fail')
    assert.equal(await page.locator('.tool-results li').count(), 4)
  })

  await step('Ping, DNS, HTTP, 열린 포트', async () => {
    await check('dead').uncheck()
    await tool('Ping')
    await run()
    await state('live', 'ok')
    assert.match(await row('live').innerText(), /평균 [\d.]+ms, 손실 0%/)
    await tool('DNS 조회')
    await page.getByLabel('도메인').fill('localhost')
    await run()
    await state('live', 'ok')
    assert.match(await row('live').innerText(), /127\.0\.0\.1/)
    await page.getByLabel('도메인').fill('nothing.invalid')
    await run()
    await state('live', 'fail')
    await tool('HTTP 확인')
    await page.getByLabel('URL').fill(`127.0.0.1:${webPort}/bad?a='b`)
    await run()
    await state('live', 'warn')
    assert.match(await row('live').innerText(), /HTTP 503 \(\d+ms, 127\.0\.0\.1\)/)
    await page.getByLabel('URL').fill(`http://127.0.0.1:${closed}/`)
    await run()
    await state('live', 'fail')
    assert.match(await row('live').innerText(), /연결할 수 없습니다/)
    await tool('열린 포트')
    await run()
    await state('live', 'ok')
    assert.ok((await row('live').locator('.tool-items code').allInnerTexts()).includes(String(webPort)))
    await row('live').getByRole('button', { name: 'live 원본 출력' }).click()
    assert.match(await row('live').locator('pre').innerText(), /LISTEN/)
    await shot('listen')
  })

  await step('가장 작은 창에서도 넘치지 않는다', async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(960, 600))
    await page.waitForFunction(() => innerWidth <= 960)
    assert.deepEqual(await page.locator('.page.tools, .tool-main, .tool-row').evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className)), [])
    await shot('narrow')
  })

  await step('실행을 중지하고, 다른 메뉴에 다녀와도 결과가 남는다', async () => {
    await tool('HTTP 확인')
    await page.getByLabel('URL').fill(`http://127.0.0.1:${webPort}/slow`)
    await page.getByRole('button', { name: /에서 실행$/ }).click()
    await state('live', 'running')
    const started = Date.now()
    await button('중지').click()
    await done()
    assert.ok(Date.now() - started < 3000)
    await state('live', 'cancelled')
    const nav = page.getByRole('navigation')
    await nav.getByRole('button', { name: '호스트', exact: true }).click()
    await nav.getByRole('button', { name: '도구', exact: true }).click()
    await state('live', 'cancelled')
    await tool('포트 확인')
    await state('live', 'warn')
  })
  assert.deepEqual(errors, [])
  console.log('ok  콘솔 오류 없음')
} catch (err) {
  await page?.screenshot({ path: join(shots, 'tools-failure.png') }).catch(() => {})
  console.error('콘솔:', errors)
  console.error(err)
  process.exitCode = 1
} finally {
  await app.close()
  servers.forEach((s) => s.stop())
  web.closeAllConnections()
  web.close()
  console.log(`스크린샷: ${shots}`)
}
