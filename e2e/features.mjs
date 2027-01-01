// 그룹/호스트/토폴로지 화면의 부가 기능을 실제 앱에서 확인한다.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmdirSync } from 'node:fs'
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
const card = (name) => page.getByRole('article').filter({ has: page.locator('.card-title').getByText(name, { exact: true }) })
/** 상태는 글자 없이 점으로만 보여준다. */
const status = async (scope, text) => {
  await scope.locator(`.dot[aria-label="${text}"]`).waitFor()
  assert.equal(await scope.getByText(text, { exact: true }).count(), 0)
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
  await check('상태 확인: 살아있음, 응답 없음, 확인 안 됨을 구분한다', async () => {
    await status(card('live'), '살아있음')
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
  await check('속한 토폴로지 수에 따라 버튼이 바뀐다', async () => {
    assert.equal(await button('토폴로지 만들기', row('개발')).count(), 1)
    assert.equal(await button('토폴로지 만들기', row('다중')).count(), 0)
    await button('다중 토폴로지로 이동').click()
    await shot('group-menu')
    const menuBox = await row('다중').locator('.popover').boundingBox()
    assert.ok(menuBox.y + menuBox.height <= await page.evaluate(() => innerHeight), '목록이 화면 안에 들어온다')
    await button('그림-t3', row('다중')).click()
    await page.getByRole('tab', { name: '그림-t3', selected: true }).waitFor()
  })
  await check('편집 화면의 탭에는 같은 그룹의 토폴로지만 나온다', async () => {
    const tabs = () => page.getByRole('tablist', { name: '토폴로지 목록' }).getByRole('tab').allTextContents()
    assert.deepEqual(await tabs(), ['그림-t2', '그림-t3']) // 여러 그룹을 지정했던 그림-t2는 첫 그룹인 다중에만 남는다
    assert.equal(await button('그룹 바꾸기').innerText(), '다중')
    const groupOf = (id) => JSON.parse(readFileSync(join(data, 'daedalus.json'), 'utf8')).topologies.find((t) => t.id === id).groupId
    assert.deepEqual(['t1', 't2', 't3'].map(groupOf), ['g1', 'g3', 'g3'])
    // 그룹을 바꾸면 그 그룹의 탭으로 바뀐다
    const move = async (label) => {
      await button('그룹 바꾸기').click()
      await page.getByRole('dialog').getByLabel('그룹').selectOption({ label })
      await button('저장', page.getByRole('dialog')).click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
    }
    await page.getByRole('tab', { name: '그림-t2' }).click()
    await move('Prod 운영')
    assert.deepEqual(await tabs(), ['그림-t1', '그림-t2'])
    await move('다중')
    assert.deepEqual(await tabs(), ['그림-t2', '그림-t3'])
    assert.equal(groupOf('t2'), 'g3')
    // 창이 좁아도 탭이 옆으로 숨지 않고 줄을 바꾼다
    const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize())
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(960, 600))
    await page.waitForFunction(() => innerWidth <= 960)
    const hidden = await page.evaluate(() => [...document.querySelectorAll('.topo-list, .topo-tabs')].filter((e) => e.scrollWidth > e.clientWidth + 1).length)
    assert.equal(hidden, 0)
    // 작업 중인 탭만 색이 채워져 있다
    const fill = (l) => l.map((e) => getComputedStyle(e).backgroundColor)
    const [on] = await page.locator('.topo-list [aria-selected=true]').evaluateAll(fill)
    const rest = await page.locator('.topo-list [aria-selected=false], .topo-group').evaluateAll(fill)
    assert.ok(on !== 'rgba(0, 0, 0, 0)' && rest.length === 2 && !rest.includes(on))
    await shot('topology-groups')
    await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), size)
    await page.getByRole('tab', { name: '그림-t3' }).click()
  })
  await check('서버 도형을 추가하고 저장한다', async () => {
    await page.getByRole('complementary', { name: '추가할 항목' }).getByRole('button', { name: '서버', exact: true }).click()
    await page.locator('.canvas .shape-node', { hasText: '서버' }).waitFor()
    await page.waitForTimeout(600)
    const t3 = JSON.parse(readFileSync(join(data, 'daedalus.json'), 'utf8')).topologies.find((t) => t.id === 't3')
    assert.equal(t3.nodes[0].data.icon, 'server')
    await shot('topology')
  })
  await check('저장 상태를 보여주고, 실패하면 다시 저장할 때까지 남는다', async () => {
    const state = page.getByRole('status', { name: '저장 상태' })
    const shows = (text) => state.filter({ hasText: text }).waitFor()
    const t3 = () => JSON.parse(readFileSync(join(data, 'daedalus.json'), 'utf8')).topologies.find((t) => t.id === 't3')
    const add = () => page.getByRole('complementary', { name: '추가할 항목' }).getByRole('button', { name: '서버', exact: true }).click()
    await shows(/저장됨 오[전후]/)
    const before = t3().nodes.length
    mkdirSync(join(data, 'daedalus.json.tmp')) // 임시 파일 자리를 막아 저장을 실패시킨다
    try {
      await add()
      await shows('저장 안 됨')
      assert.equal(t3().nodes.length, before)
      await shot('save-failed')
      await button('갤러리').click()
      await page.locator('.gallery-card', { hasText: '저장 안 됨' }).getByRole('button', { name: '그림-t3 토폴로지 열기' }).click()
      await shows('저장 안 됨')
      await page.keyboard.press('ControlOrMeta+s')
      await shows('저장 안 됨')
    } finally { rmdirSync(join(data, 'daedalus.json.tmp')) }
    await button('다시 저장').click()
    await shows('저장됨')
    assert.equal(t3().nodes.length, before + 1)
    // ⌘S는 기다리지 않고 바로 저장한다
    await add()
    await page.keyboard.press('ControlOrMeta+s')
    await shows('저장됨')
    assert.equal(t3().nodes.length, before + 2)
    // 고르기만 하면 저장할 것이 없다
    const at = t3().updatedAt
    await page.keyboard.press('ControlOrMeta+a')
    await page.waitForTimeout(500)
    assert.equal(t3().updatedAt, at)
    await shows('저장됨')
    // 다음 검사를 위해 추가한 도형을 지운다
    await page.locator('.canvas .shape-node').nth(2).waitFor()
    for (const left of [2, 1]) {
      await page.locator('.react-flow__pane').click({ position: { x: 5, y: 300 } })
      await page.locator('.canvas .shape-node').last().click({ force: true })
      await page.keyboard.press('Backspace')
      await page.waitForFunction((n) => document.querySelectorAll('.canvas .shape-node').length === n, left)
    }
    await page.waitForTimeout(500)
    assert.equal(t3().nodes.length, before)
  })
  await check('토폴로지 메뉴에 들어가면 갤러리가 먼저 나온다', async () => {
    await button('토폴로지').click()
    const cards = page.locator('.gallery-card')
    assert.equal(await cards.count(), 3)
    assert.equal(await page.locator('.canvas').count(), 0)
    await cards.locator('.react-flow__node').first().waitFor()
    const working = page.getByRole('radio', { name: '최근 수정 2' }) // 도형을 더한 그림-t3과 그룹을 바꿨던 그림-t2. 열어 보기만 한 그림은 세지 않는다
    await working.click()
    assert.deepEqual(await cards.evaluateAll((l) => l.map((e) => e.getAttribute('aria-label'))), ['그림-t3', '그림-t2'])
    await page.getByRole('radio', { name: '전체 3' }).click()
    await page.getByLabel('토폴로지 찾기').fill('multi') // 그림에 있는 호스트
    await page.waitForFunction(() => document.querySelectorAll('.gallery-card').length === 1)
    await page.getByLabel('토폴로지 찾기').fill('')
    await shot('gallery')
    await button('그림-t1 토폴로지 열기').click()
    await page.getByRole('tab', { name: '그림-t1', selected: true }).waitFor()
    await button('갤러리').click()
    await cards.nth(2).waitFor()
    // 제목과 그룹을 정해야 편집 화면으로 넘어간다
    await button('새 토폴로지').click()
    const dialog = page.getByRole('dialog')
    assert.equal(await button('만들기', dialog).isDisabled(), true)
    await dialog.getByLabel('제목').fill('개발망')
    await dialog.getByLabel('그룹').selectOption({ label: '개발' })
    await shot('new-topology')
    assert.equal(await page.locator('.canvas').count(), 0)
    await button('만들기', dialog).click()
    await page.getByRole('tab', { name: '개발망', selected: true }).waitFor()
    assert.equal(await page.getByRole('tab').count(), 1)
    const made = JSON.parse(readFileSync(join(data, 'daedalus.json'), 'utf8')).topologies.find((t) => t.name === '개발망')
    assert.equal(made.groupId, 'g2')
    await button('새 토폴로지').click() // 편집 화면에서는 보고 있던 그룹을 골라 둔다
    assert.equal(await dialog.getByLabel('그룹').inputValue(), 'g2')
    await button('취소', dialog).click()
    await button('토폴로지 삭제').click()
    await button('삭제', dialog).click()
    await cards.nth(2).waitFor()
    // 여러 그룹의 호스트로 만들어도 속할 그룹은 하나만 고른다
    await button('그룹으로 만들기').click()
    await dialog.getByRole('checkbox', { name: /^개발/ }).check()
    assert.equal(await dialog.getByLabel('속할 그룹').count(), 0)
    await dialog.getByRole('checkbox', { name: /^다중/ }).check()
    await dialog.getByLabel('속할 그룹').selectOption({ label: '다중' })
    await dialog.getByLabel('토폴로지 이름').fill('합친 그림')
    await shot('owner')
    await button('만들기', dialog).click()
    await page.getByRole('tab', { name: '합친 그림', selected: true }).waitFor()
    await page.getByRole('status', { name: '저장 상태' }).filter({ hasText: '저장됨' }).waitFor()
    const both = JSON.parse(readFileSync(join(data, 'daedalus.json'), 'utf8')).topologies.find((t) => t.name === '합친 그림')
    assert.equal(both.groupId, 'g3')
    assert.deepEqual(both.nodes.filter((n) => n.type === 'host').map((n) => n.data.hostId).sort(), ['dev', 'multi'])
    await button('토폴로지 삭제').click()
    await button('삭제', dialog).click()
    await cards.nth(2).waitFor()
  })
  await check('점프 호스트에 접속하면 그 뒤의 호스트도 확인된다', async () => {
    await button('호스트').click()
    await button('live SFTP').click()
    await button('신뢰하고 접속').click()
    await button('SFTP 연결 끊기').waitFor()
    assert.equal(await page.getByLabel('SFTP로 접속할 호스트').inputValue(), 'live')
    await shot('sftp')
    await button('호스트').click()
    await status(card('live'), '살아있음')
    await status(card('inner'), '살아있음')
  })
  await check('SFTP 버튼: 같은 호스트는 유지하고 다른 호스트로는 바꾼다', async () => {
    await button('live SFTP').click()
    await page.waitForTimeout(300)
    assert.equal(await button('SFTP 연결 끊기').count(), 1)
    await button('호스트').click()
    await button('multi SFTP').click()
    await button('SFTP 연결 끊기').waitFor()
    assert.equal(await page.getByLabel('SFTP로 접속할 호스트').inputValue(), 'multi')
    await button('호스트').click()
    await status(card('multi'), '살아있음')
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
    await button('그림-t3 토폴로지 열기').click()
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
    await status(card('live'), '살아있음')
  })
  await check('콘솔 오류 없음', async () => assert.deepEqual(problems, []))
} finally {
  await app.close().catch(() => {})
  server.stop()
}
process.exitCode = failed ? 1 : 0
