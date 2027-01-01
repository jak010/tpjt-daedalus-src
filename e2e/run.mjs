// 빌드된 앱을 임시 데이터 폴더로 띄워 주요 흐름을 실제로 조작한다.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'
import { freePort, hasSshd, keygen, startSshd } from './sshd.mjs'

if (!hasSshd) throw new Error('sshd가 없어 E2E 테스트를 실행할 수 없습니다.')
const root = mkdtempSync(join(tmpdir(), 'daedalus-e2e-'))
const shots = process.env.SHOTS ?? join(root, 'shots')
mkdirSync(shots, { recursive: true })
const key = join(root, 'key')
keygen(key)
const pub = readFileSync(`${key}.pub`, 'utf8').trim()
const servers = [await startSshd(root, 'a', [pub]), await startSshd(root, 'b', [pub])]
const data = join(root, 'data')
const saved = () => JSON.parse(readFileSync(join(data, 'daedalus.json'), 'utf8'))
const errors = []
// 사용자의 실제 ~/.ssh를 읽지 않도록 홈 폴더도 분리한다.
const home = join(root, 'home')
mkdirSync(join(home, '.ssh'), { recursive: true })
writeFileSync(join(home, '.ssh', 'config'), 'Host gw\n  HostName gw.example.com\nHost inner\n  HostName 10.0.0.8\n  User deploy\n  ProxyJump gw\n')

const launch = async () => {
  const app = await _electron.launch({ ...(process.env.APP ? { executablePath: process.env.APP } : {}), args: [...(process.env.APP ? [] : ['.']), '--use-mock-keychain'], env: { ...process.env, HOME: home, DAEDALUS_USER_DATA: data }, timeout: 15_000 })
  app.process().stderr.on('data', (d) => /error/i.test(d) && console.error(`[main] ${d}`))
  const page = await app.firstWindow({ timeout: 15_000 }).catch(async (err) => {
    await app.close()
    throw err
  })
  page.setDefaultTimeout(6_000)
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.getByRole('navigation').waitFor()
  return { app, page }
}
const step = async (name, fn) => {
  await fn()
  console.log(`ok  ${name}`)
}
const poll = async (fn, what) => {
  for (let i = 0; i < 80; i++) {
    if (await fn()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`시간 초과: ${what}`)
}

let { app, page } = await launch().catch((err) => {
  servers.forEach((s) => s.stop())
  throw err
})
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
const button = (name, exact = true) => page.getByRole('button', { name, exact })
try {
  await step('호스트를 추가한다', async () => {
    const add = async (label, port, jump) => {
      await button('호스트 추가').click()
      await page.getByLabel('주소', { exact: true }).fill('127.0.0.1')
      await page.getByLabel('사용자 이름').fill(userInfo().username)
      await page.getByRole('textbox', { name: '포트', exact: true }).fill(String(port))
      await page.getByLabel('라벨').fill(label)
      await page.getByRole('radio', { name: '개인 키' }).click()
      await page.getByLabel('개인 키 파일').fill(key)
      if (jump) await page.getByLabel('점프 호스트').selectOption({ label: jump })
      await page.getByRole('combobox', { name: '그룹' }).fill('운영')
      await page.getByRole('textbox', { name: '태그', exact: true }).fill('seoul')
      if (jump) await shot('host-form')
      await button('저장').click()
      await page.getByRole('article').filter({ hasText: label }).waitFor()
    }
    await add('bastion', servers[0].port)
    await add('app-01', servers[1].port, 'bastion')
    await add('db-01', servers[0].port)
    await shot('hosts')
  })

  await step('점프 호스트를 거쳐 터미널에 접속한다', async () => {
    await button('app-01 접속').click()
    for (const label of ['bastion', 'app-01']) {
      await page.getByRole('dialog', { name: `"${label}"에 처음 접속합니다` }).waitFor()
      if (label === 'bastion') await shot('hostkey')
      await button('신뢰하고 접속').click()
    }
    await page.locator('.xterm-rows').waitFor()
    await page.locator('.tab.term .dot.connected').waitFor()
    await page.keyboard.type('echo "e2e-$((40+2)) 한글"\n')
    await poll(async () => (await page.locator('.xterm-rows').innerText()).includes('e2e-42 한글'), '터미널 출력')
    await shot('terminal')
  })

  await step('접속한 서버의 OS를 표시하고, 직접 적은 값을 우선한다', async () => {
    await button('홈').click()
    const os = (label) => page.getByRole('article').filter({ hasText: label }).locator('.os')
    for (const label of ['bastion', 'app-01']) assert.match(await os(label).first().innerText(), /\d/)
    assert.equal(await os('db-01').count(), 0) // 아직 접속하지 않음
    await button('db-01 편집').click()
    await page.getByLabel('OS', { exact: true }).fill('Rocky Linux 9.4')
    await button('저장').click()
    await poll(async () => (await os('db-01').allInnerTexts())[0] === 'Rocky Linux 9.4', '직접 적은 OS')
    await shot('hosts-os')
  })

  const canvas = page.locator('.canvas')
  const node = (text) => page.locator('.react-flow__node').filter({ hasText: text }).last()
  const drop = async (source, x, y) => source.dragTo(canvas, { targetPosition: { x, y } })
  const move = async (locator, dx, dy) => {
    const b = await locator.boundingBox()
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 })
    await page.mouse.move(x + dx, y + dy, { steps: 5 })
    await page.mouse.up()
  }
  const doc = () => saved().topologies[0]
  const hostId = (label) => saved().hosts.find((h) => h.label === label).id
  const docNode = (label) => doc()?.nodes.find((n) => n.data.label === label)

  await step('호스트를 끌어다 토폴로지에 놓는다', async () => {
    await button('홈').click()
    await button('토폴로지').click()
    await button('토폴로지 만들기').click()
    await page.getByLabel('제목').fill('토폴로지 1')
    await button('만들기').click()
    await drop(page.locator('[data-host="bastion"]'), 180, 260)
    await drop(page.locator('[data-host="app-01"]'), 480, 180)
    await drop(page.locator('[data-host="db-01"]'), 480, 330)
    await poll(() => doc()?.nodes.length === 3, '노드 3개 저장')
    // 놓은 자리가 노드의 중앙이어야 한다(격자 간격 10px 이내).
    const area = await canvas.boundingBox()
    for (const [label, x, y] of [['bastion', 180, 260], ['app-01', 480, 180], ['db-01', 480, 330]]) {
      const b = await node(label).boundingBox()
      assert.ok(Math.abs(b.x + b.width / 2 - area.x - x) <= 10 && Math.abs(b.y + b.height / 2 - area.y - y) <= 10, `${label} 위치`)
    }
    assert.equal(docNode('app-01').data.hostId, hostId('app-01'))
    await poll(async () => (await page.locator('.react-flow__node .dot.up').count()) === 3, '그림에 보이는 호스트 상태')
  })

  await step('가장자리를 끌어 선을 잇고 속성을 바꾼다', async () => {
    const wire = async (from, to) => {
      await node(from).hover()
      const a = await node(from).locator('.react-flow__handle-right').boundingBox()
      const b = await node(to).locator('.react-flow__handle-left').boundingBox()
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
      await page.mouse.down()
      await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 })
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 })
      await page.mouse.up()
    }
    await wire('bastion', 'app-01')
    await page.getByLabel('설명').fill('ssh')
    await page.getByRole('radio', { name: '한쪽' }).click()
    await wire('bastion', 'db-01')
    await page.getByRole('radio', { name: '점선' }).click()
    await poll(() => doc().edges.length === 2 && doc().edges[1].data.line === 'dashed', '연결선 저장')
    // 상태를 고르면 꾸밈이 한 번에 바뀌고, 뒤집으면 시작과 끝이 바뀐다.
    const edge = () => doc().edges[1]
    const { source, target } = edge()
    await page.getByRole('radio', { name: '송수신' }).click()
    await page.getByRole('radio', { name: '네온' }).click()
    await page.getByRole('button', { name: '방향 뒤집기' }).click()
    await poll(() => edge().source === target && edge().target === source && edge().data.line === 'flow' && edge().data.motion === 'pulse' && edge().data.glow === 'neon', '연결선 강조 저장')
    assert.equal(await page.locator('.canvas .edge-motion.pulse').count(), 1)
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: /^실행 취소/ }).click()
    await poll(() => edge().source === source && edge().data.line === 'dashed' && !edge().data.motion && !edge().data.glow, '연결선 강조 실행 취소')
    assert.deepEqual({ ...doc().edges[0].data }, { label: 'ssh', line: 'solid', arrow: 'end', path: 'straight', color: 'slate' })
  })

  await step('여러 개를 선택해 그룹으로 묶고, 실행 취소와 다시 실행을 한다', async () => {
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
    await node('app-01').click()
    await node('db-01').click({ modifiers: [mod] })
    await page.keyboard.press(`${mod}+g`)
    await poll(() => doc().nodes.some((n) => n.type === 'group'), '그룹 저장')
    await page.keyboard.press(`${mod}+z`)
    await poll(() => !doc().nodes.some((n) => n.type === 'group'), '실행 취소')
    await page.keyboard.press(`${mod}+Shift+z`)
    await poll(() => doc().nodes.some((n) => n.type === 'group'), '다시 실행')
    await page.getByLabel('이름', { exact: true }).fill('내부망')
    await poll(() => docNode('내부망'), '그룹 이름')
    assert.equal(docNode('app-01').parentId, docNode('내부망').id)
    assert.equal(docNode('bastion').parentId, undefined)
  })

  await step('그룹 크기 조절과 방향키 이동을 실행 취소한다', async () => {
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.locator('.group-label').click()
    const before = docNode('내부망')
    const h = await page.locator('.react-flow__resize-control.handle.bottom.right').boundingBox()
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
    await page.mouse.down()
    await page.mouse.move(h.x + 60, h.y + 40, { steps: 5 })
    await page.mouse.up()
    await poll(() => docNode('내부망').width > before.width, '크기 조절')
    await page.keyboard.press(`${mod}+z`)
    await poll(() => docNode('내부망').width === before.width, '크기 되돌리기')
    await node('bastion').click()
    const { position } = docNode('bastion')
    await page.keyboard.press('ArrowDown')
    await poll(() => docNode('bastion').position.y > position.y, '방향키 이동')
    await page.keyboard.press(`${mod}+z`)
    await poll(() => docNode('bastion').position.y === position.y, '이동 되돌리기')
  })

  await step('끌어서 그룹에서 빼고 다시 넣는다', async () => {
    await move(node('db-01'), -20, 190)
    await poll(() => !docNode('db-01').parentId, '그룹에서 빼기')
    await move(node('db-01'), 20, -190)
    await poll(() => docNode('db-01').parentId === docNode('내부망').id, '그룹에 넣기')
  })

  await step('도형과 호스트 그룹을 추가한다', async () => {
    await drop(button('인터넷'), 160, 110)
    await drop(page.locator('[data-host-group="운영"]'), 150, 440)
    await poll(() => doc().nodes.filter((n) => n.type === 'group').length === 2, '호스트 그룹 추가')
    const ops = doc().nodes.find((n) => n.type === 'group' && n.data.label === '운영')
    assert.equal(doc().nodes.filter((n) => n.parentId === ops.id).length, 3)
    await shot('topology')
    await page.keyboard.press('Backspace') // 그룹을 지우면 안의 항목도 지워진다
    await poll(() => doc().nodes.length === 5, '그룹 삭제')
    await page.locator('.react-flow__controls-fitview').click()
    await page.waitForTimeout(300)
    await shot('topology-fit')
  })

  await step('노드를 더블클릭하면 터미널이 열린다', async () => {
    await node('db-01').dblclick()
    // 첫 클릭에 열린 속성 창이 노드를 덮어도 두 번째 클릭을 놓치지 않고, 터미널은 하나만 연다.
    await poll(async () => (await page.locator('.tab.term .dot.connected').count()) === 2, '두 번째 터미널')
    assert.equal(await page.locator('.tab.term').count(), 2)
    await button('홈').click()
  })

  await step('SFTP로 파일을 끌어 올리고 받는다', async () => {
    for (const d of ['L', 'R']) mkdirSync(join(root, d))
    writeFileSync(join(root, 'L', 'up.txt'), 'upload me')
    writeFileSync(join(root, 'R', 'down.txt'), 'download me')
    await button('SFTP').click()
    await page.getByLabel('SFTP로 접속할 호스트').selectOption({ label: 'db-01' })
    await button('연결').click()
    const pane = (name) => page.getByRole('region', { name, exact: true })
    await button('SFTP 연결 끊기').waitFor()
    for (const [name, dir] of [['내 컴퓨터', 'L'], ['서버', 'R']]) {
      await pane(name).getByLabel('경로').fill(join(root, dir))
      await pane(name).getByLabel('경로').press('Enter')
    }
    await pane('내 컴퓨터').getByText('up.txt').dragTo(pane('서버').locator('.files'))
    await poll(() => existsSync(join(root, 'R', 'up.txt')), '업로드')
    await pane('서버').getByText('up.txt').waitFor()
    await pane('서버').getByText('down.txt').click()
    await button('다운로드').click()
    await poll(() => existsSync(join(root, 'L', 'down.txt')), '다운로드')
    assert.equal(readFileSync(join(root, 'L', 'down.txt'), 'utf8'), 'download me')
    await shot('sftp')
  })

  await step('포트 포워딩 규칙을 켠다', async () => {
    await button('홈').click()
    await button('포트 포워딩').click()
    await button('규칙 추가').click()
    await page.getByRole('textbox', { name: '포트', exact: true }).first().fill(String(await freePort()))
    await page.getByRole('textbox', { name: '포트', exact: true }).last().fill('5432')
    await button('저장').click()
    await button('켜기').click()
    await button('끄기').waitFor()
    await page.getByText('켜짐', { exact: true }).waitFor()
    await shot('forwards')
  })

  await step('SSH config를 가져오고 비밀번호를 암호화해 저장한다', async () => {
    await button('호스트').click()
    await button('가져오기/내보내기').click()
    await button('SSH config 가져오기').click()
    await button('2개 가져오기').click()
    await page.getByRole('article').filter({ hasText: 'gw 경유' }).waitFor()
    await button('gw 편집').click()
    await page.getByRole('radio', { name: '비밀번호' }).click()
    await page.getByLabel('비밀번호', { exact: true }).last().fill('p4ss-plain')
    await button('저장').click()
    await poll(() => saved().secrets[hostId('gw')]?.password, '비밀번호 저장')
    assert.ok(!readFileSync(join(data, 'daedalus.json'), 'utf8').includes('p4ss-plain'))
    await shot('imported')
  })

  await step('그룹을 관리하고 직접 고른 색을 쓴다', async () => {
    await button('그룹').click()
    await button('그룹 추가').click()
    await page.getByLabel('그룹 이름').fill('외부')
    await page.getByLabel('색상 코드').fill('#12ab9f')
    await page.getByRole('checkbox', { name: 'inner' }).check()
    await shot('group-form')
    await button('저장').click()
    await poll(() => saved().groups.length === 2, '그룹 저장')
    assert.equal(saved().groups[1].color, '#12ab9f')
    assert.equal(saved().hosts.find((h) => h.label === 'inner').group, '외부')
  })

  await step('그룹을 접고 펼쳐 속한 호스트를 본다', async () => {
    const row = page.locator('[data-group-row="운영"]')
    const items = row.getByRole('listitem')
    const toggle = row.getByRole('button', { name: /호스트 3개/ })
    assert.equal(await items.count(), 0) // 처음에는 접혀 있다
    await toggle.click()
    // 그 그룹에 속하지 않은 그림의 묶음도 따르고, 묶지 않은 호스트는 미지정에 모인다.
    const area = (name) => row.getByRole('group', { name, exact: true }).locator('.name').allInnerTexts()
    assert.deepEqual(await area('내부망'), ['app-01', 'db-01'])
    assert.deepEqual(await area('미지정'), ['bastion'])
    assert.equal(await items.count(), 3)
    await shot('groups-open')
    await toggle.click()
    assert.equal(await items.count(), 0)
    await button('모두 펼치기').click()
    assert.equal(await page.locator('[data-group-row="외부"]').getByRole('listitem').count(), 1)
    await row.getByRole('button', { name: 'db-01 편집' }).click()
    await page.getByRole('complementary', { name: '호스트 편집' }).waitFor()
    await button('닫기').click()
    await row.getByRole('button', { name: 'bastion 접속' }).click()
    await poll(async () => (await page.locator('.tab.term .dot.connected').count()) === 3, '그룹 목록에서 접속')
    await button('홈').click()
    assert.equal(await items.count(), 3)
  })

  await step('그룹으로 토폴로지를 만들고 빠진 호스트를 채운다', async () => {
    const mine = () => saved().topologies.find((t) => t.name === '외부 구성도')
    await page.locator('[data-group-row="외부"]').getByRole('button', { name: '토폴로지 만들기' }).click()
    await button('만들기').click()
    await poll(() => mine(), '토폴로지 생성')
    assert.equal(mine().edges.length, 1) // 그룹 밖의 점프 호스트 gw와 이어진다
    assert.equal(mine().groupId, saved().groups[1].id)
    await button('그룹').click()
    await button('외부 편집').click()
    await page.getByRole('checkbox', { name: 'db-01' }).check()
    await button('저장').click()
    await button('외부 구성도 토폴로지 열기').click()
    await page.getByText('외부 1개 호스트가 그림에 없습니다.').waitFor()
    await shot('group-topology')
    await button('그림에 추가').click()
    await poll(() => mine().nodes.length === 4, '빠진 호스트 추가')
    await page.getByText('그림에 없습니다').waitFor({ state: 'hidden' })
  })

  await step('그룹을 펼치면 속한 토폴로지가 미리보기로 나온다', async () => {
    const id = saved().topologies.find((t) => t.name === '외부 구성도').id
    await button('그룹').click()
    const row = page.locator('[data-group-row="외부"]')
    const preview = row.locator('figure')
    await preview.waitFor()
    const doc = saved().topologies.find((t) => t.id === id)
    assert.ok(doc.edges.length > 0)
    await poll(async () => (await preview.locator('.react-flow__edge-path').count()) === doc.edges.length, '미리보기 연결선')
    /** 선의 경로와 노드의 모양. 편집 화면과 미리보기가 같아야 한다. */
    const look = (scope) => scope.evaluate((el) => ({
      edges: [...el.querySelectorAll('.react-flow__edge-path')].map((e) => e.getAttribute('d')),
      nodes: [...el.querySelectorAll('.react-flow__node')].map((e) => {
        const c = getComputedStyle(e)
        return [e.dataset.id, c.backgroundColor, c.padding, c.borderWidth, c.textAlign, c.width, c.height].join()
      })
    }))
    const small = await look(preview)
    assert.equal(await preview.locator('.react-flow__node').count(), doc.nodes.length)
    // 그림 전체가 미리보기 안에 들어온다
    const frame = await preview.boundingBox()
    await page.waitForTimeout(300)
    for (const n of await preview.locator('.react-flow__node').all()) {
      const b = await n.boundingBox()
      assert.ok(b.x >= frame.x && b.y >= frame.y && b.x + b.width <= frame.x + frame.width && b.y + b.height <= frame.y + frame.height)
    }
    await shot('group-preview')
    await button('외부 구성도 토폴로지 열기').click()
    await page.getByRole('tab', { name: '외부 구성도', selected: true }).waitFor()
    await poll(async () => (await canvas.locator('.react-flow__edge-path').count()) === doc.edges.length, '편집 화면 연결선')
    assert.deepEqual(small, await look(canvas))
    assert.deepEqual(saved().topologies.find((t) => t.id === id), doc)
  })

  await step('묶을 때 쓸 색을 정하고, 묶은 뒤에도 바꾼다', async () => {
    const mine = () => saved().topologies.find((t) => t.name === '외부 구성도')
    const made = () => mine().nodes.find((n) => n.data.label === '새 그룹')
    await button('묶을 때 쓸 색').click()
    await page.getByRole('toolbar').getByLabel('색상 코드').fill('#ff00aa')
    await shot('color-popover')
    await page.keyboard.press('Escape')
    await node('gw').click()
    await button('묶기').click()
    await poll(() => made()?.data.color === '#ff00aa', '지정한 색으로 묶기')
    await page.getByRole('radio', { name: '분홍' }).click()
    await poll(() => made().data.color === 'pink', '프리셋으로 변경')
    await page.getByLabel('직접 고르기').fill('#00ffcc')
    await poll(() => made().data.color === '#00ffcc', '색상판으로 변경')
    await shot('group-topology-done')
  })

  await step('토폴로지 전체를 PNG와 JPEG로 저장한다', async () => {
    const before = saved().topologies
    // 화면을 크게 확대해 일부만 보이는 상태에서도 전체가 저장되어야 한다.
    for (let i = 0; i < 4; i++) await page.locator('.react-flow__controls-zoomin').click()
    await page.waitForTimeout(300)
    for (const [label, ext, magic] of [['PNG로 저장', 'png', '89504e47'], ['JPEG로 저장', 'jpg', 'ffd8ff']]) {
      const file = join(shots, `export.${ext}`)
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async (_w, options) => ((globalThis.asked = options.defaultPath), { canceled: false, filePath })
      }, file)
      await button('이미지로 저장').click()
      await button(label).click()
      await page.getByText(`저장했습니다: ${file}`).waitFor()
      assert.equal(readFileSync(file).subarray(0, magic.length / 2).toString('hex'), magic)
      assert.ok((await app.evaluate(() => globalThis.asked)).endsWith(`외부 구성도.${ext}`))
    }
    const png = readFileSync(join(shots, 'export.png'))
    const list = saved().topologies.find((t) => t.name === '외부 구성도').nodes.filter((n) => !n.parentId)
    const span = Math.max(...list.map((n) => n.position.x + n.width)) - Math.min(...list.map((n) => n.position.x))
    assert.ok(Math.abs(png.readUInt32BE(16) - (span + 80) * 2) <= 8, '그림 전체 너비의 2배 해상도')
    assert.deepEqual(saved().topologies, before) // 저장이 그림을 바꾸지 않는다
  })

  await step('앱을 다시 켜도 토폴로지가 그대로 남아 있다', async () => {
    const before = doc()
    await app.close()
    ;({ app, page } = await launch())
    await button('토폴로지').click()
    await button(`${before.name} 토폴로지 열기`).click()
    await page.locator('.canvas .react-flow__node').first().waitFor()
    assert.equal(await page.locator('.react-flow__node').count(), before.nodes.length)
    await page.waitForTimeout(600)
    await button('그룹').click()
    assert.equal(await page.locator('[data-group-row="외부"]').getByRole('listitem').count(), 2) // 펼친 상태가 유지된다
    assert.deepEqual(doc(), before) // 열어 보기만 해서는 바뀌지 않는다
    await shot('reopened')
  })
  assert.deepEqual(errors, [], '콘솔 오류가 없어야 한다')
  console.log('ok  콘솔 오류 없음')
} catch (err) {
  await page.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
  console.error('콘솔:', errors)
  console.error(err)
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
  servers.forEach((s) => s.stop())
  console.log(`스크린샷: ${shots}`)
}
