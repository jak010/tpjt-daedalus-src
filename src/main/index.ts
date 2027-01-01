import { existsSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from 'electron'
import { METHODS, type Invokes } from '../shared/api'
import type { AppEvent, KnownHost } from '../shared/types'
import { Forwards } from './forwards'
import { HealthChecker } from './health'
import { Tools } from './tools'
import { Prompts } from './prompts'
import { readSetup, writeSetup, type Setup } from './setup'
import { listLocal, Sftp } from './sftp'
import { Connections, expandHome, friendlyError } from './ssh'
import { importConfig, scanConfig } from './sshconfig'
import { importFromOldName, secretOwner, Store } from './store'
import { Terminals } from './terminals'

if (process.env.DAEDALUS_USER_DATA) app.setPath('userData', process.env.DAEDALUS_USER_DATA)

// 두 개가 함께 떠 있으면 서로의 저장 파일을 덮어쓴다.
const primary = app.requestSingleInstanceLock()
if (!primary) app.quit()

let window: BrowserWindow | null = null
const emit = (event: AppEvent): void => {
  if (window && !window.isDestroyed()) window.webContents.send('event', event)
}

function createWindow(): void {
  window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#11141b',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true }
  })
  // 앱 화면은 다른 주소로 이동하지 않는다. 터미널 등의 웹 링크는 기본 브라우저로 연다.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (e) => e.preventDefault())

  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

function buildMenu(): void {
  // 기본 메뉴의 Cmd+W(창 닫기)와 Cmd+R(새로고침)은 터미널 사용 중 세션을 날릴 수 있어 제외한다.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      // macOS 밖에서는 이 메뉴의 Ctrl+C가 터미널의 인터럽트를 가로채므로 넣지 않는다.
      ...(process.platform === 'darwin'
        ? [{
            label: '편집',
            submenu: [
              { role: 'cut' as const, label: '잘라내기' },
              { role: 'copy' as const, label: '복사' },
              { role: 'paste' as const, label: '붙여넣기' },
              { role: 'selectAll' as const, label: '모두 선택' }
            ]
          }]
        : []),
      {
        label: '보기',
        submenu: [
          // 화면의 크기 조절 버튼과 값이 어긋나지 않도록 기본 동작 대신 화면에 알린다.
          { label: '실제 크기', accelerator: 'CmdOrCtrl+0', click: () => emit({ t: 'zoom', step: 0 }) },
          { label: '크게', accelerator: 'CmdOrCtrl+Plus', click: () => emit({ t: 'zoom', step: 1 }) },
          { label: '크게', accelerator: 'CmdOrCtrl+=', visible: false, acceleratorWorksWhenHidden: true, click: () => emit({ t: 'zoom', step: 1 }) },
          { label: '작게', accelerator: 'CmdOrCtrl+-', click: () => emit({ t: 'zoom', step: -1 }) },
          { role: 'togglefullscreen', label: '전체 화면' },
          { role: 'toggleDevTools', label: '개발자 도구' }
        ]
      },
      { label: '윈도우', submenu: [{ role: 'minimize', label: '최소화' }] }
    ])
  )
}

void app.whenReady().then(() => {
  if (!primary) return
  if (!process.env.DAEDALUS_USER_DATA) importFromOldName(join(app.getPath('appData'), 'thirdeye'), app.getPath('userData'))
  const store = new Store(app.getPath('userData'), {
    available: () =>
      safeStorage.isEncryptionAvailable() &&
      // Linux에서 키링이 없으면 고정 키로 저장되므로 안전하지 않은 것으로 본다.
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
    encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
    decrypt: (data) => safeStorage.decryptString(Buffer.from(data, 'base64'))
  })
  const prompts = new Prompts(emit)
  const conns = new Connections(store, prompts.ask, emit)
  const terminals = new Terminals(conns, emit)
  const sftp = new Sftp(conns, emit)
  const forwards = new Forwards(store, conns, emit)
  const tools = new Tools(conns, emit)
  const health = new HealthChecker(store, conns, emit)

  const knownHosts = (): KnownHost[] =>
    store.knownHosts().map(({ key: _key, viaHostId, ...k }) => ({
      ...k,
      via: viaHostId ? (store.hosts().find((h) => h.id === viaHostId)?.label ?? '삭제된 호스트') : undefined
    }))

  let picked: Setup | null = null
  const handlers: Invokes = {
    bootstrap: async () => ({
      hosts: store.hosts(),
      groups: store.groups(),
      auths: store.auths(),
      order: store.order(),
      topologies: store.topologies(),
      forwards: store.forwards(),
      forwardStatus: forwards.statuses(),
      knownHosts: knownHosts(),
      connections: conns.states(),
      canStoreSecrets: store.canStoreSecrets(),
      platform: process.platform,
      warning: store.warning
    }),
    hostsList: async () => store.hosts(),
    hostSave: async (input) => {
      const host = store.saveHost(input)
      conns.invalidate(host.id)
      return host
    },
    hostMemo: async (id, memo, color) => store.setMemo(id, memo, color),
    hostDelete: async (id) => {
      forwards.stopForHost(id)
      store.deleteHost(id)
      conns.invalidate(id)
    },
    groupsList: async () => store.groups(),
    groupSave: async (input) => store.saveGroup(input),
    groupDelete: async (id) => store.deleteGroup(id),
    authsList: async () => store.auths(),
    authSave: async (input) => {
      for (const id of store.saveAuth(input)) conns.invalidate(id)
    },
    authDelete: async (id) => store.deleteAuth(id),
    orderSave: async (input) => store.saveOrder(input),
    hostTest: async (id) => (await conns.acquire(id)).release(),
    configScan: async () => {
      const labels = new Set(store.hosts().map((h) => h.label))
      return scanConfig().map((c) => ({ ...c, exists: labels.has(c.alias) }))
    },
    configImport: async (aliases) => importConfig(scanConfig(), aliases, () => store.hosts(), (h) => store.saveHost(h)),
    pickKeyFile: async () => {
      const result = await dialog.showOpenDialog(window!, {
        title: '개인 키 선택',
        defaultPath: join(homedir(), '.ssh'),
        properties: ['openFile', 'showHiddenFiles']
      })
      return result.filePaths[0] ?? null
    },
    setupExport: async () => {
      const { canceled, filePath } = await dialog.showSaveDialog(window!, {
        title: '설정 내보내기',
        defaultPath: join(app.getPath('downloads'), `daedalus-${new Date().toLocaleDateString('sv')}.json`),
        filters: [{ name: 'JSON', extensions: ['json'] }]
      })
      if (canceled || !filePath) return null
      // 비밀번호는 없지만 서버 주소와 계정이 들어 있으므로 본인만 읽게 한다.
      await writeFile(filePath, writeSetup(store.setup()), { mode: 0o600 })
      return filePath
    },
    setupPick: async () => {
      picked = null
      const { filePaths: [file] } = await dialog.showOpenDialog(window!, { title: '설정 가져오기', filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] })
      if (!file) return null
      if ((await stat(file)).size > 20 * 1024 * 1024) throw new Error('파일이 너무 큽니다.')
      const setup = readSetup(await readFile(file, 'utf8'))
      const { next, counts, unlinked } = store.planSetup(setup)
      picked = setup
      const same = new Set(setup.hosts.map((h) => `${h.label}\0${h.address}\0${h.port}\0${h.username}`))
      const affected = next.hosts.filter((h) => same.has(`${h.label}\0${h.address}\0${h.port}\0${h.username}`))
      return {
        file: basename(file),
        counts,
        needPassword: affected.filter((h) => h.auth === 'password' && !next.secrets[secretOwner(next.auths, h, 'password')]?.password).map((h) => h.label),
        unlinked,
        missingKey: affected.filter((h) => h.auth === 'key' && !existsSync(expandHome(h.keyPath ?? ''))).map((h) => h.label)
      }
    },
    setupApply: async () => {
      if (!picked) throw new Error('적용할 파일을 다시 선택하세요.')
      const setup = picked
      const rules = new Map(store.forwards().map((f) => [f.id, JSON.stringify(f)]))
      const changed = store.applySetup(setup)
      picked = null
      for (const id of changed) conns.invalidate(id)
      for (const f of store.forwards()) if (rules.has(f.id) && (rules.get(f.id) !== JSON.stringify(f) || changed.includes(f.hostId))) forwards.restart(f.id)
    },
    topologySave: async (topology) => store.saveTopology(topology),
    topologyDelete: async (id) => store.deleteTopology(id),
    healthCheck: (ids) => health.check(ids),
    zoomSet: async (factor) => {
      if (!window || !(factor >= 0.5 && factor <= 2)) return
      window.webContents.setZoomFactor(factor)
      // 창 버튼은 확대되지 않으므로 제목 막대의 가운데로 옮긴다.
      if (process.platform === 'darwin') window.setWindowButtonPosition({ x: 16, y: Math.round(23 * factor - 7) })
    },
    imageSave: async (name, format, data) => {
      const ext = format === 'png' ? 'png' : 'jpg'
      const safe = name.replace(/[/\\:*?"<>|\0]/g, '_').trim() || '토폴로지'
      const { canceled, filePath } = await dialog.showSaveDialog(window!, {
        title: '이미지로 저장',
        defaultPath: join(app.getPath('downloads'), `${safe}.${ext}`),
        filters: [format === 'png' ? { name: 'PNG', extensions: ['png'] } : { name: 'JPEG', extensions: ['jpg', 'jpeg'] }]
      })
      if (canceled || !filePath) return null
      await writeFile(filePath, data)
      return filePath
    },
    knownHostsList: async () => knownHosts(),
    knownHostDelete: async (id) => store.deleteKnownHost(id),
    termOpen: (id, hostId, cols, rows) => terminals.open(id, hostId, cols, rows),
    termWrite: async (id, data) => terminals.write(id, data),
    termResize: async (id, cols, rows) => terminals.resize(id, cols, rows),
    termAck: async (id, bytes) => terminals.ack(id, bytes),
    termClose: async (id) => terminals.close(id),
    promptReply: async (id, reply) => prompts.reply(id, reply),
    localList: (path) => listLocal(path),
    sftpOpen: (id, hostId) => sftp.open(id, hostId),
    sftpClose: async (id) => sftp.close(id),
    sftpList: (id, path) => sftp.list(id, path),
    sftpMkdir: (id, path) => sftp.mkdir(id, path),
    sftpRename: (id, from, to) => sftp.rename(id, from, to),
    sftpDelete: (id, paths) => sftp.delete(id, paths),
    sftpUpload: async (id, paths, dir) => sftp.transfer(id, 'upload', paths, dir),
    sftpDownload: async (id, paths, dir) => sftp.transfer(id, 'download', paths, dir),
    transferCancel: async (id) => sftp.cancel(id),
    forwardSave: async (input) => {
      const forward = store.saveForward(input)
      forwards.restart(forward.id)
      return forward
    },
    forwardDelete: async (id) => {
      forwards.stop(id)
      store.deleteForward(id)
    },
    forwardStart: (id) => forwards.start(id),
    forwardStop: async (id) => forwards.stop(id),
    toolRun: (id, input) => tools.run(id, input),
    toolCancel: async (id) => tools.cancel(id)
  }
  for (const name of METHODS) {
    ipcMain.handle(`api:${name}`, async (_event, ...args) => {
      try {
        return { ok: true, value: await (handlers[name] as (...a: unknown[]) => unknown)(...args) }
      } catch (err) {
        return { ok: false, error: friendlyError(err) }
      }
    })
  }

  buildMenu()
  createWindow()
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow()
  })
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return createWindow()
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  // 화면이 비정상 종료되면 주인을 잃은 세션을 정리하고 다시 띄운다. 포워딩은 화면과 무관하므로 유지한다.
  app.on('render-process-gone', (_event, contents, { reason }) => {
    if (reason === 'clean-exit' || contents.isDestroyed()) return
    prompts.cancelAll()
    terminals.closeAll()
    sftp.closeAll()
    tools.cancelAll()
    contents.reload()
  })
  const closeSessions = (): void => {
    prompts.cancelAll()
    terminals.closeAll()
    sftp.closeAll()
    forwards.stopAll()
    conns.closeAll()
  }
  app.on('window-all-closed', () => {
    closeSessions()
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('before-quit', closeSessions)
})
