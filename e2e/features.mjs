// 그룹/호스트/토폴로지 화면의 부가 기능을 실제 앱에서 확인한다.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'
import { freePort, keygen, startSshd } from './sshd.mjs'

const root = mkdtempSync(join(tmpdir(), 'daedalus-feat-'))
const shots = process.env.SHOTS ?? join(root, 'shots')
const key = join(root, 'key')
keygen(key)
const server = await startSshd(root, 'a', [readFileSync(`${key}.pub`, 'utf8').trim()])
const data = join(root, 'data')
for (const d of [data, join(root, 'home'), shots]) mkdirSync(d, { recursive: true })
const host = (id, group, extra = {}) => ({ id, label: id, address: '127.0.0.1', port: server.port, username: userInfo().username, auth: 'key', keyPath: key, group, tags: [], createdAt: 0, ...extra })
const box = (id, label, color, x, y, width, height, parentId) => ({ id, type: 'group', position: { x, y }, width, height, parentId, data: { label, color } })
const node = (id, hostId, x, y, parentId) => ({ id, type: 'host', position: { x, y }, width: 200, height: 60, parentId, data: { hostId, label: hostId } })
const topology = (id, groupIds, nodes, edges = []) => ({ id, name: `그림-${id}`, groupIds, nodes, edges, updatedAt: 0 })
writeFileSync(join(data, 'daedalus.json'), JSON.stringify({
  version: 1,
  groups: [{ id: 'g1', name: 'Prod 운영', color: 'blue' }, { id: 'g2', name: '개발', color: 'green' }, { id: 'g3', name: '다중', color: '#ff00aa' }],
  hosts: [host('live', 'Prod 운영'), host('dead', 'Prod 운영', { port: await freePort() }), host('inner', 'Prod 운영', { jumpHostId: 'live' }), host('dev', '개발'), host('multi', '다중')],
  topologies: [
    topology('t1', ['g1'], [
      box('vpc', 'VPC', 'blue', 0, 0, 900, 400), box('app', '앱', 'green', 40, 60, 260, 140, 'vpc'), box('db', '데이터', '#aa66ff', 560, 60, 260, 140, 'vpc'),
      node('n1', 'live', 30, 50, 'app'), node('n2', 'dead', 30, 50, 'db'), node('n3', 'inner', 0, 460)
    ], [{ id: 'e', source: 'n1', target: 'n2', sourceHandle: 'right', targetHandle: 'left', data: { label: '5432', line: 'solid', arrow: 'end', path: 'curve', color: 'slate' } }]),
    topology('t2', ['g3', 'g1'], [node('m', 'multi', 0, 0)]), topology('t3', ['g3'], [])
  ]
}))
const launch = async () => {
  const app = await _electron.launch({ args: ['.', '--use-mock-keychain'], env: { ...process.env, HOME: join(root, 'home'), DAEDALUS_USER_DATA: data }, timeout: 15_000 })
  const page = await app.firstWindow({ timeout: 15_000 })
  page.setDefaultTimeout(7000)
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('pageerror', (e) => problems.push(String(e)))
  return { app, page }
}
const problems = []
let { app, page } = await launch()
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
const row = (name) => page.locator(`[data-group-row="${name}"]`)
const card = (name) => page.getByRole('article').filter({ has: page.getByText(name, { exact: true }) })
/** 정상 응답은 점으로만, 나머지 상태는 글자로도 보여준다. */
const status = async (scope, text) => {
  await scope.locator(`.dot[aria-label="${text}"]`).waitFor()
  assert.equal(await scope.locator('.status-text', { hasText: text }).count(), text === '응답함' ? 0 : 1)
}
const shot = (name) => page.screenshot({ path: join(shots, `feat-${name}.png`) })
let failed = 0
const check = async (name, fn) => {
  try {
    await fn()
    console.log(`ok  ${name}`)
  } catch (err) {
    failed++
    console.log(`FAIL  ${name}\n      ${String(err.stack).split('\n').slice(0, 6).join('\n      ')}`)
    await shot(`fail-${failed}`).catch(() => {})
  }
}
/** 마우스를 올린 요소의 툴팁 글자와, 스크롤 영역에 잘리지 않는지 */
const tip = async (target) => {
  await target.hover()
  await page.waitForTimeout(350)
  return target.evaluate((el) => {
    const s = getComputedStyle(el, '::after')
    const r = el.getBoundingClientRect()
    const h = parseFloat(s.height) + parseFloat(s.paddingTop) * 2 + 2
    const w = parseFloat(s.width) + parseFloat(s.paddingLeft) * 2 + 2
    const top = r.top + el.clientTop + parseFloat(s.top)
    const mid = r.left + r.width / 2
    const page = el.closest('.page').getBoundingClientRect()
    return { text: s.content.replaceAll('"', ''), fits: top >= page.top && top + h <= page.bottom && mid - w / 2 >= page.left && mid + w / 2 <= page.right }
  })
}
try {
  await check('상태 확인: 응답함, 응답 없음, 확인 안 됨을 구분한다', async () => {
    await status(card('live'), '응답함')
    await status(card('dead'), '응답 없음')
    await status(card('inner'), '확인 안 됨')
    await shot('hosts')
  })
  await check('호스트 화면에서 토폴로지의 영역과 색으로 묶인다', async () => {
    const area = page.getByRole('group', { name: 'VPC › 앱', exact: true })
    assert.deepEqual(await area.locator('.card-title b').allInnerTexts(), ['live'])
    const violet = page.getByRole('group', { name: 'VPC › 데이터', exact: true })
    assert.deepEqual(await violet.locator('.card-title b').allInnerTexts(), ['dead'])
    assert.equal(await violet.evaluate((e) => getComputedStyle(e).borderTopColor), 'rgb(170, 102, 255)')
    assert.equal(await page.getByRole('article').count(), 5) // 중복이나 누락이 없다
  })
  await check('호스트 버튼의 툴팁', async () => {
    for (const [name, text] of [['live 편집', '편집'], ['live SFTP', 'SFTP'], ['live 접속', '터미널'], ['지금 상태 확인', '지금 확인']]) assert.deepEqual(await tip(button(name)), { text, fits: true })
  })
  await check('그룹 이름 검색과 아이콘 버튼', async () => {
    await button('그룹').click()
    const search = page.getByLabel('그룹 찾기')
    const a = await search.boundingBox()
    const b = await button('모두 펼치기').boundingBox()
    const c = await button('그룹 추가').boundingBox()
    assert.ok(a.x + a.width <= b.x && b.x + b.width <= c.x)
    assert.deepEqual(await tip(button('모두 펼치기')), { text: '모두 펼치기', fits: true })
    assert.deepEqual(await tip(button('그룹 추가')), { text: '그룹 추가', fits: true })
    await shot('group-tip')
    await search.fill('prod')
    assert.equal(await page.locator('[data-group-row]').count(), 1)
    await button('모두 펼치기').click()
    await search.press('Escape')
    assert.equal(await page.locator('[data-group-row]').count(), 3)
    assert.equal(await page.locator('.fold-toggle[aria-expanded="true"]').count(), 1) // 찾은 그룹만 펼쳐졌다
    await search.fill('없는그룹')
    await page.getByText('맞는 그룹이 없습니다').waitFor()
    await search.fill('')
  })
  await check('큰 미리보기가 목록 위에 있고 마우스를 올려도 가려지지 않는다', async () => {
    const preview = row('Prod 운영').locator('figure').first()
    await preview.locator('.react-flow__edge-path').waitFor({ state: 'attached' }) // 수평선은 높이가 0이라 '숨김'으로 본다
    const p = await preview.boundingBox()
    const list = await row('Prod 운영').locator('.members').boundingBox()
    assert.ok(p.width > 800, `너비 ${p.width}`)
    assert.ok(p.y + p.height <= list.y)
    await page.mouse.move(5, 5)
    await page.waitForTimeout(400)
    const zoom = await preview.locator('.react-flow__viewport').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a)
    assert.ok(zoom > 0.7, `배율 ${zoom}`)
    await preview.hover()
    await page.waitForTimeout(200)
    assert.equal(await preview.getByRole('button').evaluate((e) => getComputedStyle(e).backgroundColor), 'rgba(0, 0, 0, 0)')
    await shot('group-open')
    const area = row('Prod 운영').getByRole('group', { name: 'VPC › 앱', exact: true })
    assert.deepEqual(await area.locator('li .name').allInnerTexts(), ['live'])
    assert.equal(await row('Prod 운영').getByRole('listitem').count(), 3)
  })
  await check('연관 토폴로지 수에 따라 버튼이 바뀐다', async () => {
    assert.equal(await button('토폴로지 만들기', row('개발')).count(), 1)
    assert.equal(await button('토폴로지 만들기', row('다중')).count(), 0)
    await button('다중 토폴로지로 이동').click()
    await shot('group-menu')
    const menuBox = await row('다중').locator('.popover').boundingBox()
    assert.ok(menuBox.y + menuBox.height <= await page.evaluate(() => innerHeight), '목록이 화면 안에 들어온다')
    await button('그림-t3', row('다중')).click()
    await page.getByRole('tab', { name: '그림-t3', selected: true }).waitFor()
  })
  await check('토폴로지 탭에 연관 그룹의 색이 보인다', async () => {
    const tab = page.getByRole('tab', { name: '그림-t2', exact: true })
    const colors = await tab.locator('.swatch').evaluateAll((l) => l.map((e) => getComputedStyle(e).backgroundColor))
    assert.equal(colors.length, 2)
    assert.ok(colors.includes('rgb(255, 0, 170)'))
    assert.match(await tab.getAttribute('title'), /Prod 운영, 다중/)
  })
  await check('서버 도형을 추가하고 저장한다', async () => {
    await page.getByRole('complementary', { name: '추가할 항목' }).getByRole('button', { name: '서버', exact: true }).click()
    await page.locator('.canvas .shape-node', { hasText: '서버' }).waitFor()
    await page.waitForTimeout(600)
    const t3 = JSON.parse(readFileSync(join(data, 'daedalus.json'), 'utf8')).topologies.find((t) => t.id === 't3')
    assert.equal(t3.nodes[0].data.icon, 'server')
    await shot('topology')
  })
  await check('점프 호스트에 접속하면 그 뒤의 호스트도 확인된다', async () => {
    await button('호스트').click()
    await button('live SFTP').click()
    await button('신뢰하고 접속').click()
    await button('SFTP 연결 끊기').waitFor()
    assert.equal(await page.getByLabel('SFTP로 접속할 호스트').inputValue(), 'live')
    await shot('sftp')
    await button('홈').click()
    await status(card('live'), '연결됨')
    await status(card('inner'), '응답함')
  })
  await check('SFTP 버튼: 같은 호스트는 유지하고 다른 호스트로는 바꾼다', async () => {
    await button('live SFTP').click()
    await page.waitForTimeout(300)
    assert.equal(await button('SFTP 연결 끊기').count(), 1)
    await button('홈').click()
    await button('multi SFTP').click()
    await button('SFTP 연결 끊기').waitFor()
    assert.equal(await page.getByLabel('SFTP로 접속할 호스트').inputValue(), 'multi')
    await button('홈').click()
    await status(card('multi'), '연결됨')
    await status(card('inner'), '확인 안 됨') // live 연결이 끊겨 더는 확인할 수 없다
  })
  await check('상태 확인을 끄면 표시를 지운다', async () => {
    const toggle = page.getByRole('checkbox', { name: '상태 확인' })
    await toggle.uncheck()
    await status(card('dead'), '확인 안 됨')
    await toggle.check()
    await status(card('dead'), '응답 없음')
  })
  await check('화면 크기를 버튼과 메뉴로 조절하고, 큰 화면에서도 넘치지 않는다', async () => {
    const factor = () => app.evaluate(({ BrowserWindow }) => Math.round(BrowserWindow.getAllWindows()[0].webContents.getZoomFactor() * 100))
    await button('화면 크게').click()
    await page.getByText('110%', { exact: true }).waitFor()
    await page.waitForTimeout(200)
    assert.equal(await factor(), 110)
    const menu = (label) => app.evaluate(({ Menu }, l) => Menu.getApplicationMenu().items.find((i) => i.label === '보기').submenu.items.find((i) => i.label === l).click(), label)
    for (let i = 0; i < 6; i++) await menu('크게')
    await page.getByText('175%', { exact: true }).waitFor()
    assert.equal(await button('화면 크게').isDisabled(), true)
    for (const [name, label] of [['호스트', 'hosts'], ['그룹', 'groups'], ['토폴로지', 'topology'], ['포트 포워딩', 'forwards']]) {
      await button(name).click()
      await page.waitForTimeout(300)
      const over = await page.evaluate(() => {
        const main = document.querySelector('main')
        return Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth)
      })
      await app.evaluate(async ({ BrowserWindow }, path) => {
        const { writeFileSync } = process.getBuiltinModule('node:fs')
        writeFileSync(path, (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG())
      }, join(shots, `feat-175-${label}.png`))
      assert.ok(over <= 1, `${name}: ${over}px 넘침`)
    }
    // 가장 큰 화면에서도 도구, 알림, 선택한 탭, 속성 패널이 화면 안에 있다
    await button('토폴로지').click()
    await page.locator('.canvas .shape-node').click()
    await page.waitForTimeout(300)
    const inside = await page.evaluate(() => ['.canvas-tools', '.canvas-notice', '[role=tab][aria-selected=true]', '.inspector'].map((s) => {
      const r = document.querySelector(s).getBoundingClientRect()
      return [s, r.left >= 0 && r.right <= innerWidth + 1 && r.width > 40]
    }))
    assert.deepEqual(inside.filter(([, ok]) => !ok), [])
    const [tools, notice, inspector] = await page.evaluate(() => ['.canvas-tools', '.canvas-notice', '.inspector'].map((s) => document.querySelector(s).getBoundingClientRect().toJSON()))
    assert.ok(tools.bottom <= notice.top && tools.bottom <= inspector.top, '도구, 알림, 속성 패널이 겹치지 않는다')
    await app.evaluate(async ({ BrowserWindow }, path) => {
      process.getBuiltinModule('node:fs').writeFileSync(path, (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG())
    }, join(shots, 'feat-175-inspector.png'))
    await button('이미지로 저장').click()
    await button('PNG로 저장').waitFor()
    await page.keyboard.press('Escape')
    await menu('실제 크기')
    await page.getByText('100%', { exact: true }).waitFor()
    await button('화면 크게').click()
    await page.waitForTimeout(300)
  })
  await check('화면 크기와 상태가 앱을 다시 켜도 유지된다', async () => {
    await app.close()
    ;({ app, page } = await launch())
    await page.getByText('110%', { exact: true }).waitFor()
    await status(card('live'), '응답함')
  })
  await check('콘솔 오류 없음', async () => assert.deepEqual(problems, []))
} finally {
  await app.close().catch(() => {})
  server.stop()
}
process.exitCode = failed ? 1 : 0
