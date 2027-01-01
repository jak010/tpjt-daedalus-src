import {
  Background, BackgroundVariant, ConnectionLineType, ConnectionMode, Controls, MiniMap, ReactFlow, reconnectEdge, SelectionMode, useReactFlow, ViewportPortal,
  type Connection
} from '@xyflow/react'
import { AlignHorizontalSpaceAround, ArrowLeftRight, ChevronDown, Grid3x3, Group, Hand, ImageDown, MousePointer2, Redo2, SquareTerminal, Trash2, Undo2, Ungroup, Workflow } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { hostAddress, osOf, type Color, type EdgeStyle, type HostGroup, type HostView, type Topology } from '../../../shared/types'
import { api, attempt, drawnHosts, openTerminal, putTopology, reloadHosts, toast, useApp, useDrawnHosts, usePick } from '../store'
import { colorHex, ColorPicker, customColors, MemoColor, memoStyle } from '../colors'
import { Field, MemoToggle, Popover, Segmented, StatusDot } from '../ui'
import { renderImage, type ImageFormat } from './exportImage'
import {
  adopt, addHost, addHostGroup, addHostInto, arrange, addMissingHosts, addShape, DEFAULT_EDGE, dropTarget, fitHosts, gapsAround, groupAt, groupHosts, groupNodes, reparent, settleIn, snapNodes, toDocument, ungroup,
  type ArrangeGap, type ArrangeShape, type FlowEdge, type FlowNode
} from './graph'
import { DRAG_MIME, RecordContext, SHAPES, type DragItem } from './nodes'
import { arrangeEdges } from './route'
import { EDGE_STATES, edgeTypes, hasLook, nodeTypes, strokeOf, toViewEdge } from './view'

type Snapshot = { nodes: FlowNode[]; edges: FlowEdge[] }

const editingText = (): boolean => !!document.activeElement?.matches('input, textarea, select')

export function Editor({ topology, insert, onInserted }: { topology: Topology; insert: { item: DragItem } | null; onInserted(): void }) {
  const rf = useReactFlow()
  const box = useRef<HTMLDivElement>(null)
  const [nodes, setNodes] = useState<FlowNode[]>(() => fitHosts(topology.nodes, drawnHosts()))
  const [edges, setEdges] = useState<FlowEdge[]>(topology.edges)
  const [target, setTarget] = useState<string>()
  const [tool, setTool] = useState<'select' | 'pan'>('select')
  const latest = useRef<Snapshot>({ nodes, edges })
  latest.current = { nodes, edges }

  // --- 격자 ---
  const [snap, setSnap] = useState(localStorage.getItem('gridSnap') !== 'off')
  const [grid, setGrid] = useState<10 | 20>(localStorage.getItem('gridSize') === '10' ? 10 : 20)
  useEffect(() => {
    localStorage.setItem('gridSnap', snap ? 'on' : 'off')
    localStorage.setItem('gridSize', String(grid))
  }, [snap, grid])

  // --- 묶음 정렬 ---
  const [shape, setShape] = useState<ArrangeShape>(() => pickStored('arrangeShape', ['keep', 'row', 'col', 'grid'], 'keep'))
  const [gap, setGap] = useState(() => pickStored('arrangeGap', ['auto', '20', '40', '80'], 'auto'))
  const [autoArrange, setAutoArrange] = useState(localStorage.getItem('arrangeAuto') === 'on')
  /** 마우스로 이은 선을 바로 격자에 정렬할지 */
  const [autoRoute, setAutoRoute] = useState(localStorage.getItem('routeAuto') === 'on')
  useEffect(() => localStorage.setItem('routeAuto', autoRoute ? 'on' : 'off'), [autoRoute])
  useEffect(() => {
    localStorage.setItem('arrangeShape', shape)
    localStorage.setItem('arrangeGap', gap)
    localStorage.setItem('arrangeAuto', autoArrange ? 'on' : 'off')
  }, [shape, gap, autoArrange])
  const arrangeBoxes = useCallback((ns: FlowNode[], ids: string[]): FlowNode[] =>
    arrange(ns, ids, shape, (gap === 'auto' ? gap : Number(gap)) satisfies ArrangeGap), [shape, gap])
  /** 묶거나 넣은 직후, 자동 정렬이 켜져 있으면 해당 상자를 정렬한다. */
  const afterJoin = useCallback((ns: FlowNode[], ids: string[]): FlowNode[] => {
    const boxes = [...new Set(ns.flatMap((n) => (ids.includes(n.id) && n.parentId ? [n.parentId] : [])))]
    return autoArrange && boxes.length ? arrangeBoxes(ns, boxes) : ns
  }, [autoArrange, arrangeBoxes])

  // --- 카드 크기 ---
  const hosts = useDrawnHosts()
  useEffect(() => {
    // 호스트를 더하거나 접속 정보나 메모를 고치거나 메모를 숨기면 카드 크기와 그 주변 배치를 맞춘다.
    if (!nodes.some((n) => n.dragging || n.resizing)) setNodes((ns) => fitHosts(ns, hosts))
  }, [nodes, hosts])

  // --- 연결선 따라가기 ---
  const layout = useRef(layoutOf(topology.nodes))
  useEffect(() => {
    // 끌거나 크기를 바꾸는 동안에는 기다렸다가, 놓으면 정렬해 둔 선의 길을 새 배치에 맞춘다.
    if (nodes.some((n) => n.dragging || n.resizing)) return
    const now = layoutOf(nodes)
    if (now === layout.current) return
    layout.current = now
    setEdges((es) => {
      const tidy = es.filter((e) => e.data.bend !== undefined)
      return tidy.length ? arrangeEdges(nodes, es, new Set(tidy.map((e) => e.id))) : es
    })
  }, [nodes])

  // --- 실행 취소 ---
  const past = useRef<Snapshot[]>([])
  const future = useRef<Snapshot[]>([])
  const lastTag = useRef({ tag: '', at: 0 })
  const [, refresh] = useState(0)
  /** 바꾸기 직전 상태를 남긴다. 같은 tag로 이어지는 입력(글자 타이핑 등)은 한 단계로 묶는다. */
  const record = useCallback((tag = '', snapshot = latest.current) => {
    const now = Date.now()
    const merge = tag !== '' && lastTag.current.tag === tag && now - lastTag.current.at < 1000
    lastTag.current = { tag, at: now }
    if (merge) return
    past.current = [...past.current.slice(-99), snapshot]
    future.current = []
    refresh((n) => n + 1)
  }, [])
  const travel = useCallback((from: typeof past, to: typeof past) => {
    const snapshot = from.current.at(-1)
    if (!snapshot) return
    from.current = from.current.slice(0, -1)
    to.current = [...to.current, latest.current]
    lastTag.current.tag = ''
    layout.current = layoutOf(snapshot.nodes)
    setNodes(snapshot.nodes)
    setEdges(snapshot.edges)
    refresh((n) => n + 1)
  }, [])

  // --- 자동 저장 ---
  const saved = useRef(JSON.stringify(toDocument(topology.nodes, topology.edges)))
  /** force: 바뀐 것이 없어도 다시 쓴다. */
  const flush = useCallback((force = false) => {
    if (useApp.getState().unsaved === topology.id) useApp.setState({ unsaved: null })
    const doc = toDocument(latest.current.nodes, latest.current.edges)
    const text = JSON.stringify(doc)
    const base = useApp.getState().topologies.find((t) => t.id === topology.id)
    const changed = text !== saved.current
    if ((!changed && !force) || !base) return // 삭제된 토폴로지를 되살리지 않는다.
    saved.current = text
    const byUser = changed && past.current.length + future.current.length > 0
    putTopology({ ...base, ...doc, updatedAt: byUser ? Date.now() : base.updatedAt }, byUser)
  }, [topology.id])
  const urgent = useRef(false)
  useEffect(() => {
    if (urgent.current) {
      urgent.current = false
      return flush()
    }
    // 저장을 기다리는 동안 '저장됨'으로 보이지 않게 한다. 고르기만 한 것은 바뀐 것이 아니다.
    if (useApp.getState().unsaved !== topology.id && JSON.stringify(toDocument(nodes, edges)) !== saved.current) useApp.setState({ unsaved: topology.id })
    const timer = setTimeout(flush, 300)
    return () => clearTimeout(timer)
  }, [nodes, edges, flush, topology.id])
  useEffect(() => {
    const leave = (): void => flush()
    window.addEventListener('beforeunload', leave)
    return () => {
      window.removeEventListener('beforeunload', leave)
      flush()
    }
  }, [flush])

  /** 묶음을 바꾸면 기다리지 않고 바로 저장해 호스트와 그룹 화면에 반영한다. */
  const commit = useCallback((next: FlowNode[]) => {
    setNodes(next)
    latest.current = { ...latest.current, nodes: next }
    flush()
  }, [flush])

  /** 새로 묶음에 들어간 항목이 있으면 알리고 바로 저장한다. */
  const announceJoin = useCallback((next: FlowNode[], ids: string[]) => {
    const joined = next.filter((n) => ids.includes(n.id) && n.parentId)
    if (!joined.length) return
    urgent.current = true
    const boxes = [...new Set(joined.map((n) => n.parentId))].map((id) => next.find((n) => n.id === id)?.data.label || '이름 없음')
    const what = joined.length > 1 ? `${joined.length}개 항목` : joined[0].type === 'host' ? '호스트' : '항목'
    toast(`${boxes.map((x) => `"${x}"`).join(', ')} 묶음에 ${what}${what === '호스트' ? '를' : '을'} 넣었습니다.`)
  }, [])
  const dropInto = (dragged: { id: string }[]): void => {
    const ids = dragged.map((n) => n.id)
    const settle = (ns: FlowNode[]): [FlowNode[], string[]] => {
      const parents = new Map(ns.map((n) => [n.id, n.parentId]))
      const moved = reparent(ns, ids)
      const joined = moved.filter((n) => n.parentId && n.parentId !== parents.get(n.id)).map((n) => n.id)
      return [afterJoin(settleIn(moved, joined), joined), joined]
    }
    setTarget(undefined)
    announceJoin(...settle(latest.current.nodes))
    setNodes((ns) => settle(ns)[0])
  }

  // --- 추가 ---
  const add = useCallback((item: DragItem, at: { x: number; y: number }, into?: string) => {
    const { groups } = useApp.getState()
    const hosts = drawnHosts()
    record()
    setEdges((es) => es.map((e) => (e.selected ? { ...e, selected: false } : e)))
    // 새로 놓은 항목은 선택된 채로 더해진다.
    const align = (ns: FlowNode[]): FlowNode[] => (snap ? snapNodes(ns, new Set(ns.filter((n) => n.selected).map((n) => n.id)), grid) : ns)
    const next = put(latest.current.nodes)
    if (next !== latest.current.nodes) {
      const added = next.filter((n) => n.selected).map((n) => n.id)
      const placed = afterJoin(settleIn(into ? next : align(next), added), added)
      setNodes(placed)
      announceJoin(placed, added)
    }
    function put(ns: FlowNode[]): FlowNode[] {
      if (item.kind === 'shape') return addShape(ns, item.icon, SHAPES[item.icon][0], at, item.icon === 'note' ? 'amber' : undefined)
      if (item.kind === 'hosts') {
        const group = groups.find((g) => g.name === item.name)
        return group ? addHostGroup(ns, group, hosts.filter((h) => h.group === group.name), at) : ns
      }
      const host = hosts.find((h) => h.id === item.id)
      return !host ? ns : into ? addHostInto(ns, into, host) : addHost(ns, host, at)
    }
  }, [record, snap, grid, announceJoin, afterJoin])

  const count = useRef(0)
  useEffect(() => {
    if (!insert) return
    const r = box.current!.getBoundingClientRect()
    const shift = (count.current++ % 6) * 28 // 연달아 추가해도 완전히 겹치지 않게 한다.
    // 상자나 그 안의 항목을 골라 두었으면 그 상자에 넣는다.
    const chosen = latest.current.nodes.filter((n) => n.selected)
    const boxes = new Set(chosen.map((n) => (n.type === 'group' ? n.id : n.parentId)))
    const into = insert.item.kind === 'host' && boxes.size === 1 ? [...boxes][0] : undefined
    add(insert.item, rf.screenToFlowPosition({ x: r.x + r.width / 2 + shift, y: r.y + r.height / 2 + shift }), into)
    onInserted()
  }, [insert])

  // --- 그룹 ---
  const picked = nodes.filter((n) => n.selected)
  const pickedEdges = edges.filter((e) => e.selected)
  const [groupColor, setGroupColor] = useState<Color>(() => localStorage.getItem('groupColor') ?? 'blue')
  useEffect(() => localStorage.setItem('groupColor', groupColor), [groupColor])
  const doGroup = useCallback(() => {
    const ids = latest.current.nodes.filter((n) => n.selected).map((n) => n.id)
    if (!ids.length) return
    record()
    const grouped = groupNodes(latest.current.nodes, ids, groupColor)
    const made = grouped.find((n) => n.selected)!
    const next = autoArrange ? arrangeBoxes(grouped, [made.id]) : grouped
    commit(next)
    const { members, loose } = groupHosts(next, made.id)
    toast(`${members.length ? `호스트 ${members.length}개` : `항목 ${ids.length}개`}를 묶었습니다.${loose.length ? ` 상자 안의 ${loose.length}개는 묶이지 않았습니다.` : ''}`)
  }, [record, commit, groupColor, autoArrange, arrangeBoxes])
  const doUngroup = useCallback(() => {
    const ids = latest.current.nodes.filter((n) => n.selected && n.type === 'group').map((n) => n.id)
    if (!ids.length) return
    record()
    commit(ids.reduce(ungroup, latest.current.nodes))
  }, [record, commit])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || !box.current?.offsetParent || document.querySelector('dialog[open]')) return
      if (e.code === 'KeyS' && !e.shiftKey && !e.altKey) return e.preventDefault(), flush(true)
      if (editingText()) return
      if (e.code === 'KeyZ') e.shiftKey ? travel(future, past) : travel(past, future)
      else if (e.code === 'KeyY') travel(future, past)
      else if (e.code === 'KeyG') e.shiftKey ? doUngroup() : doGroup()
      else if (e.code === 'KeyA') {
        setNodes((ns) => ns.map((n) => ({ ...n, selected: true })))
        setEdges((es) => es.map((x) => ({ ...x, selected: true })))
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [travel, doGroup, doUngroup, flush])

  /** 고른 상자나 고른 항목이 든 상자. 고른 것이 없으면 전부 */
  const arrangeTargets = picked.length
    ? [...new Set(picked.flatMap((n) => (n.type === 'group' ? [n.id] : n.parentId ? [n.parentId] : [])))]
    : nodes.filter((n) => n.type === 'group').map((n) => n.id)
  const doArrange = (): void => {
    record()
    commit(arrangeBoxes(latest.current.nodes, arrangeTargets))
  }
  /** 고른 선, 없으면 고른 항목(상자면 그 안까지)에 닿은 선, 아무것도 고르지 않았으면 전부 */
  const edgeTargets = useMemo(() => {
    const lines = edges.filter((e) => e.selected)
    if (lines.length) return lines
    const within = new Set(nodes.filter((n) => n.selected).map((n) => n.id))
    if (!within.size) return edges
    // 바깥 상자가 안쪽 항목보다 먼저 오므로 한 번만 훑으면 된다.
    for (const n of nodes) if (n.parentId && within.has(n.parentId)) within.add(n.id)
    return edges.filter((e) => within.has(e.source) || within.has(e.target))
  }, [nodes, edges])
  const doArrangeEdges = (): void => {
    record()
    const ids = new Set(edgeTargets.map((e) => e.id))
    setEdges((es) => arrangeEdges(latest.current.nodes, es, ids))
  }
  const straighten = (): void => {
    record()
    const ids = new Set(edgeTargets.map((e) => e.id))
    setEdges((es) => es.map((e) => (ids.has(e.id) ? { ...e, data: { ...e.data, path: 'straight', bend: undefined } } : e)))
  }
  /** 고른 항목을, 고른 것이 없으면 전부를 격자에 맞춘다. */
  const alignToGrid = (): void => {
    const ids = picked.length ? picked : nodes
    record()
    setNodes((ns) => snapNodes(ns, new Set(ids.map((n) => n.id)), grid))
  }
  const gaps = useMemo(() => {
    const chosen = nodes.filter((n) => n.selected)
    return chosen.length === 1 ? gapsAround(nodes, chosen[0].id) : []
  }, [nodes])

  // --- 속한 그룹 ---
  const { groups } = usePick('groups')
  const missing = useMemo(() => {
    const drawn = new Set(nodes.flatMap((n) => (n.type === 'host' ? [n.data.hostId] : [])))
    const group = groups.find((g) => g.id === topology.groupId)
    const absent = group ? hosts.filter((h) => h.group === group.name && !drawn.has(h.id)) : []
    return group && absent.length ? [[group, absent] as [HostGroup, HostView[]]] : []
  }, [nodes, hosts, groups, topology.groupId])
  const fillMissing = (): void => {
    record()
    setNodes((ns) => missing.reduce((acc, [group, absent]) => addMissingHosts(acc, group, absent), ns))
  }

  // --- 이미지로 저장 ---
  const [exporting, setExporting] = useState(false)
  const exportImage = async (format: ImageFormat): Promise<void> => {
    const { nodes: ns, edges: es } = latest.current
    const chosen = new Set([...ns, ...es].filter((x) => x.selected).map((x) => x.id))
    const select = (on: (id: string) => boolean): void => {
      setNodes((list) => list.map((n) => ({ ...n, selected: on(n.id) })))
      setEdges((list) => list.map((e) => ({ ...e, selected: on(e.id) })))
    }
    setExporting(true)
    select(() => false) // 선택 테두리가 이미지에 남지 않게 한다.
    await attempt((async () => {
      let data: Uint8Array
      try {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        data = await renderImage(box.current!, rf.getNodesBounds(ns.map((n) => n.id)), format)
      } finally {
        select((id) => chosen.has(id))
        setExporting(false)
      }
      const name = useApp.getState().topologies.find((t) => t.id === topology.id)?.name ?? topology.name
      const path = await api.imageSave(name, format, data)
      if (path) toast(`저장했습니다: ${path}`)
    })())
  }

  // --- 속성 편집 ---
  const patchNodes = (tag: string, patch: { label?: string; color?: Color }): void => {
    record(tag)
    setNodes((ns) => ns.map((n) => (n.selected ? ({ ...n, data: { ...n.data, ...patch } } as FlowNode) : n)))
  }
  const patchEdges = (tag: string, patch: Partial<EdgeStyle>): void => {
    record(tag)
    setEdges((es) => es.map((e) => (e.selected ? { ...e, data: { ...e.data, ...patch } } : e)))
  }
  /** 시작과 끝을 맞바꾼다. 화살표와 움직임의 방향이 함께 바뀌고 선의 길은 그대로다. */
  const turnEdges = (): void => {
    record()
    setEdges((es) => es.map((e) => (e.selected ? { ...e, source: e.target, target: e.source, sourceHandle: e.targetHandle, targetHandle: e.sourceHandle } : e)))
  }
  const removePicked = (): void => void rf.deleteElements({ nodes: picked, edges: pickedEdges })

  /** 방금 이은 선만 정렬하고, 다른 선은 피하기만 한다. */
  const routed = (es: FlowEdge[], id: string): FlowEdge[] => (autoRoute ? arrangeEdges(latest.current.nodes, es, new Set([id])) : es)
  const connect = (c: Connection): void => {
    if (c.source === c.target) return
    record()
    setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)))
    const id = crypto.randomUUID()
    setEdges((es) => routed([
      ...es.map((e) => (e.selected ? { ...e, selected: false } : e)),
      { id, source: c.source, target: c.target, sourceHandle: c.sourceHandle, targetHandle: c.targetHandle, data: DEFAULT_EDGE, selected: true }
    ], id))
  }

  // 상자를 고르면 실제로 묶인 호스트와, 안에 보이지만 묶이지 않은 호스트를 구분해 보여준다.
  const boxId = picked.length === 1 && picked[0].type === 'group' ? picked[0].id : undefined
  const inBox = useMemo(() => (boxId ? groupHosts(nodes, boxId) : undefined), [nodes, boxId])
  const viewNodes = useMemo(() => {
    if (!target && !inBox) return nodes
    const mark = new Map<string, string>()
    for (const n of inBox?.members ?? []) mark.set(n.id, 'member')
    for (const n of inBox?.loose ?? []) mark.set(n.id, 'loose')
    if (target) mark.set(target, 'drop-target')
    return nodes.map((n) => (mark.has(n.id) ? { ...n, className: mark.get(n.id) } : n))
  }, [nodes, target, inBox])
  const viewEdges = useMemo(() => edges.map(toViewEdge), [edges])
  /** 무언가 움직이면 빛을 매번 다시 그려야 해서, 빛나는 선이 많으면 움직임을 멈춘다. */
  const still = useMemo(() => edges.filter((e) => e.data.glow).length > 100, [edges])

  // 첫 클릭에 속성 창이 열리며 커서 자리를 덮으면, 더블클릭의 두 번째 클릭이 속성 창의 버튼에 들어간다.
  const lastClick = useRef({ at: -Infinity, x: 0, y: 0, hostId: undefined as string | undefined })
  const catchSecondClick = (e: React.MouseEvent): void => {
    const { at, x, y, hostId } = lastClick.current
    if (e.timeStamp - at > 500 || Math.hypot(e.clientX - x, e.clientY - y) > 6) return
    e.preventDefault()
    e.stopPropagation()
    lastClick.current.at = -Infinity
    if (hostId) openTerminal(hostId)
  }

  const recordResize = useCallback(() => record(), [record])
  // 빈 캔버스에서 fitView를 켜 두면 첫 노드를 놓는 순간 화면이 움직인다.
  const [fitOnOpen] = useState(topology.nodes.length > 0)
  // 그림을 맞출 때 위쪽 도구와 알림에 카드가 가려지지 않게 그만큼 비워 둔다.
  const top = useRef<HTMLDivElement>(null)
  const [topSpace, setTopSpace] = useState(60)
  useLayoutEffect(() => {
    const measure = (): void => setTopSpace(Math.max(60, top.current!.offsetTop + top.current!.offsetHeight + 16))
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(top.current!)
    return () => watch.disconnect()
  }, [])
  const fit = useMemo(() => ({ maxZoom: 1, padding: { top: `${topSpace}px`, x: '60px', bottom: topSpace > 160 ? '16px' : '60px' } }) as const, [topSpace])
  const used = useMemo(() => customColors([...nodes, ...edges].map((x) => x.data.color)), [nodes, edges])
  const mod = useApp((s) => s.mac) ? '⌘' : 'Ctrl+'
  return (
    <>
      <div
        ref={box} className={still ? 'canvas still' : 'canvas'}
        onKeyDownCapture={(e) => e.key.startsWith('Arrow') && picked.length > 0 && !!(e.target as Element).closest('.react-flow__node, .react-flow__nodesselection') && record('arrows')}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG_MIME)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setTarget(groupAt(latest.current.nodes, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false })))
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setTarget(undefined)}
        onDrop={(e) => {
          setTarget(undefined)
          const raw = e.dataTransfer.getData(DRAG_MIME)
          if (!raw) return
          e.preventDefault()
          add(JSON.parse(raw), rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false }))
        }}
      >
        <div ref={top} className="canvas-top">
          <div className="canvas-tools" role="toolbar" aria-label="편집 도구">
            <button className="icon" aria-pressed={tool === 'select'} aria-label="선택 도구" title="끌어서 여러 개 선택" onClick={() => setTool('select')}><MousePointer2 size={15} /></button>
            <button className="icon" aria-pressed={tool === 'pan'} aria-label="이동 도구" title="끌어서 화면 이동 (선택 도구에서는 Space를 누른 채 끌기)" onClick={() => setTool('pan')}><Hand size={15} /></button>
            <span className="sep" />
            <button className="icon" aria-label="실행 취소" title={`실행 취소 (${mod}Z)`} disabled={!past.current.length} onClick={() => travel(past, future)}><Undo2 size={15} /></button>
            <button className="icon" aria-label="다시 실행" title={`다시 실행 (${mod}Shift+Z)`} disabled={!future.current.length} onClick={() => travel(future, past)}><Redo2 size={15} /></button>
            <span className="sep" />
            <button disabled={!picked.length} title={`${mod}G`} onClick={doGroup}><Group size={15} /> 묶기</button>
            <Popover label="묶을 때 쓸 색" trigger={<span className="swatch" style={{ background: colorHex(groupColor) }} />}>
              {() => <ColorPicker label="묶을 때 쓸 색" value={groupColor} used={used} onChange={setGroupColor} />}
            </Popover>
            <button disabled={!picked.some((n) => n.type === 'group')} title={`${mod}Shift+G`} onClick={doUngroup}><Ungroup size={15} /> 풀기</button>
            <Popover label="정렬" trigger={<><AlignHorizontalSpaceAround size={15} /> 정렬</>}>
              {() => (
                <div className="grid-menu">
                  <div className="field"><span>묶음 모양</span><Segmented<ArrangeShape> label="정렬 모양" value={shape} onChange={setShape} options={[['keep', '그대로'], ['row', '가로'], ['col', '세로'], ['grid', '격자']]} /></div>
                  <div className="field"><span>호스트 간격</span><Segmented label="호스트 간격" value={gap} onChange={setGap} options={[['auto', '자동'], ['20', '20'], ['40', '40'], ['80', '80']]} /></div>
                  <button disabled={!arrangeTargets.length} onClick={doArrange}>{picked.length ? `고른 묶음 ${arrangeTargets.length}개 정렬` : `모든 묶음 ${arrangeTargets.length}개 정렬`}</button>
                  <label className="check"><input type="checkbox" checked={autoArrange} onChange={(e) => setAutoArrange(e.target.checked)} /> 묶거나 넣을 때 자동 정렬</label>
                  <hr />
                  <button disabled={!edgeTargets.length} title="격자 위의 곧은 선으로 바꾸고, 호스트를 옮기면 길을 다시 맞춥니다" onClick={doArrangeEdges}>{picked.length || pickedEdges.length ? `고른 연결선 ${edgeTargets.length}개를 격자에 정렬` : `모든 연결선 ${edgeTargets.length}개를 격자에 정렬`}</button>
                  <button disabled={!edgeTargets.some((e) => e.data.path !== 'straight')} onClick={straighten}>{picked.length || pickedEdges.length ? `고른 연결선 ${edgeTargets.length}개를 직선으로` : `모든 연결선 ${edgeTargets.length}개를 직선으로`}</button>
                </div>
              )}
            </Popover>
            <button className="icon" aria-pressed={autoRoute} aria-label="연결선 자동 정렬" title={autoRoute ? '연결선 자동 정렬 켜짐: 선을 이으면 바로 격자에 맞춥니다' : '연결선 자동 정렬 꺼짐: 선을 직선으로 잇습니다'} onClick={() => setAutoRoute(!autoRoute)}><Workflow size={15} /></button>
            <span className="sep" />
            <button className="icon" aria-pressed={snap} aria-label="격자 맞춤" title={snap ? `격자 맞춤 켜짐 (${grid}px)` : '격자 맞춤 꺼짐'} onClick={() => setSnap(!snap)}><Grid3x3 size={15} /></button>
            <Popover label="격자 설정" trigger={<ChevronDown size={13} />}>
              {(close) => (
                <div className="grid-menu">
                  <div className="field"><span>격자 간격</span><Segmented label="격자 간격" value={String(grid) as '10' | '20'} onChange={(v) => (setGrid(v === '10' ? 10 : 20), setSnap(true))} options={[['10', '10px'], ['20', '20px']]} /></div>
                  <button disabled={!nodes.length} onClick={() => (alignToGrid(), close())}>{picked.length ? `고른 ${picked.length}개를 격자에 맞추기` : '전체를 격자에 맞추기'}</button>
                </div>
              )}
            </Popover>
            <span className="sep" />
            <MemoToggle where="topoMemo" className="icon" />
            <Popover label="이미지로 저장" disabled={!nodes.length || exporting} trigger={<ImageDown size={15} />}>
              {(close) => (
                <div className="menu">
                  <button onClick={() => (close(), void exportImage('png'))}>PNG로 저장</button>
                  <button onClick={() => (close(), void exportImage('jpeg'))}>JPEG로 저장</button>
                </div>
              )}
            </Popover>
          </div>
          {missing.length > 0 && (
            <div className="canvas-notice" role="status">
              <span>{missing.map(([g, list]) => `${g.name} ${list.length}개`).join(', ')} 호스트가 그림에 없습니다.</span>
              <button onClick={fillMissing}>그림에 추가</button>
            </div>
          )}
        </div>
        {!nodes.length && <div className="canvas-hint">왼쪽 "호스트 추가"에서 호스트를 끌어다 놓으세요.<br />항목 가장자리의 점을 끌면 선으로 이어집니다.</div>}
        <RecordContext value={recordResize}>
        <ReactFlow
          nodes={viewNodes} edges={viewEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onNodesChange={(c) => setNodes((ns) => c.applyTo(ns))}
          onEdgesChange={(c) => setEdges((es) => c.applyTo(es as never[]) as FlowEdge[])}
          onConnect={connect}
          onReconnect={(old, c) => {
            if (c.source === c.target) return
            record()
            // 자동 정렬을 켜지 않았으면 직접 이은 자리를 바꾸지 않는다.
            setEdges((es) => routed(reconnectEdge(es.find((e) => e.id === old.id)!, c, es, { shouldReplaceId: false }).map((e) => (e.id === old.id ? { ...e, data: { ...e.data, bend: undefined } } : e)), old.id))
          }}
          onNodeDragStart={() => record()}
          onSelectionDragStart={() => record()}
          onNodeDrag={(_, node, dragged) => {
            // 화면 상태는 한 박자 늦으므로 지금 끌고 있는 위치로 판단한다.
            const at = new Map(dragged.map((n) => [n.id, n.position]))
            const now = latest.current.nodes.map((n) => (at.has(n.id) ? { ...n, position: at.get(n.id)! } : n))
            setTarget(dropTarget(now, [...at.keys()], node.id))
          }}
          onNodeDragStop={(_, _node, dragged) => dropInto(dragged)}
          onSelectionDragStop={(_, dragged) => dropInto(dragged)}
          onBeforeDelete={async ({ nodes: ns, edges: es }) => {
            // React Flow는 창 전체의 키 입력을 듣는다. 다른 화면이나 대화상자에서 누른 키로 지우지 않는다.
            if (!box.current?.offsetParent || document.querySelector('dialog[open]') || !(ns.length || es.length)) return false
            record()
            return true
          }}
          onNodeClick={(e, n) => (lastClick.current = { at: e.timeStamp, x: e.clientX, y: e.clientY, hostId: n.type === 'host' ? n.data.hostId : undefined })}
          onNodeDoubleClick={(_, n) => n.type === 'host' && openTerminal(n.data.hostId)}
          connectionMode={ConnectionMode.Loose}
          connectionLineType={autoRoute ? ConnectionLineType.SmoothStep : ConnectionLineType.Straight} // 끄는 동안에도 이어질 모양으로 보여준다.
          connectionRadius={28}
          deleteKeyCode={['Backspace', 'Delete']}
          selectionOnDrag={tool === 'select'} panOnDrag={tool === 'pan' ? true : [1, 2]} selectionMode={SelectionMode.Partial}
          panOnScroll zoomOnDoubleClick={false}
          elevateNodesOnSelect={false}
          minZoom={0.2} maxZoom={2} fitView={fitOnOpen} fitViewOptions={fit}
          snapToGrid={snap} snapGrid={[grid, grid]}
          forceColorMode="dark"
        >
          {snap ? (
            <>
              <Background id="fine" variant={BackgroundVariant.Lines} gap={grid} lineWidth={0.5} color="#1d222d" />
              <Background id="coarse" variant={BackgroundVariant.Lines} gap={100} lineWidth={1} color="#2a3140" bgColor="transparent" />
            </>
          ) : <Background gap={20} size={1.2} />}
          {!exporting && !!gaps.length && (
            <ViewportPortal>
              {gaps.map((g, i) => (
                <div key={i} className={`gap ${g.dir}${g.even ? ' even' : ''}`} style={{ transform: `translate(${g.x}px, ${g.y}px)`, [g.dir === 'row' ? 'width' : 'height']: g.size }}>
                  <span>{Math.round(g.size)}</span>
                </div>
              ))}
            </ViewportPortal>
          )}
          <Controls showInteractive={false} fitViewOptions={fit} />
          {nodes.length > 8 && <MiniMap pannable zoomable />}
        </ReactFlow>
        </RecordContext>
      </div>
      {(picked.length > 0 || pickedEdges.length > 0) && (
        <aside className="inspector" aria-label="선택한 항목의 속성" onClickCapture={catchSecondClick}>
          <h3>{picked.length + pickedEdges.length > 1 ? `${picked.length + pickedEdges.length}개 선택됨` : picked[0] ? { host: '호스트', group: '그룹', shape: '도형' }[picked[0].type] : '연결선'}</h3>
          {picked.length === 1 && !pickedEdges.length && <NodeFields node={picked[0]} onLabel={(label) => patchNodes(`label-${picked[0].id}`, { label })} />}
          {boxId && inBox && (
            <BoxHosts {...inBox} onAdopt={() => {
              record()
              commit(adopt(latest.current.nodes, boxId, inBox.loose.map((n) => n.id)))
            }} />
          )}
          {picked.length > 0 && <ColorPicker label="항목 색" value={same(picked.map((n) => n.data.color))} used={used} onChange={(color, live) => patchNodes(live ? 'color' : '', { color })} />}
          {pickedEdges.length > 0 && !picked.length && (
            <>
              {pickedEdges.length === 1 && (
                <Field label="설명"><input placeholder="예: 5432, 복제" value={pickedEdges[0].data.label} onChange={(e) => patchEdges(`edge-${pickedEdges[0].id}`, { label: e.target.value })} /></Field>
              )}
              <div className="field">
                <span>상태</span>
                <div className="edge-states" role="radiogroup" aria-label="상태">
                  {EDGE_STATES.map(([name, look]) => (
                    <button key={name} type="button" role="radio" aria-checked={pickedEdges.every((e) => hasLook(e.data, look))} onClick={() => patchEdges('', look)}>
                      <svg viewBox="0 0 48 12" aria-hidden><path d="M3 6H45" style={strokeOf(look)} /></svg>{name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field"><span>화살표</span><Segmented label="화살표" value={pickedEdges[0].data.arrow} onChange={(arrow) => patchEdges('', { arrow })} options={[['none', '없음'], ['end', '한쪽'], ['both', '양쪽']]} />
                <button type="button" className="quiet" onClick={turnEdges}><ArrowLeftRight size={13} /> 방향 뒤집기</button>
              </div>
              <div className="field"><span>선</span><Segmented label="선" value={pickedEdges[0].data.line} onChange={(line) => patchEdges('', { line })} options={[['solid', '실선'], ['dashed', '점선'], ['dotted', '도트'], ['flow', '흐름']]} /></div>
              <div className="field"><span>빛</span><Segmented label="빛" value={pickedEdges[0].data.glow ?? 'none'} onChange={(glow) => patchEdges('', { glow: glow === 'none' ? undefined : glow })} options={[['none', '없음'], ['glow', '글로우'], ['neon', '네온']]} /></div>
              <div className="field"><span>움직임</span><Segmented label="움직임" value={pickedEdges[0].data.motion ?? 'none'} onChange={(motion) => patchEdges('', { motion: motion === 'none' ? undefined : motion })} options={[['none', '없음'], ['pulse', '펄스'], ['particle', '파티클']]} /></div>
              <div className="field"><span>모양</span><Segmented label="모양" value={pickedEdges[0].data.path} onChange={(path) => patchEdges('', { path, bend: undefined })} options={[['curve', '곡선'], ['step', '직각'], ['straight', '직선']]} /></div>
              <ColorPicker label="색" value={same(pickedEdges.map((e) => e.data.color))} used={used} onChange={(color, live) => patchEdges(live ? 'color' : '', { color })} />
            </>
          )}
          <button className="danger ghost" onClick={removePicked}><Trash2 size={14} /> {picked.some((n) => n.type === 'group') ? '안의 항목까지 지우기' : '캔버스에서 지우기'}</button>
        </aside>
      )}
    </>
  )
}

/** 배치가 바뀌었는지 알아보는 값. 선택이나 색은 넣지 않는다. */
const layoutOf = (nodes: FlowNode[]): string => nodes.map((n) => `${n.id} ${n.parentId ?? ''} ${n.position.x} ${n.position.y} ${n.width} ${n.height}`).join('|')

const pickStored = <T extends string>(key: string, allowed: T[], fallback: T): T => allowed.find((v) => v === localStorage.getItem(key)) ?? fallback

const same = <T,>(values: T[]): T | undefined => (values.every((v) => v === values[0]) ? values[0] : undefined)

/** 상자에 무엇이 묶였는지 확인한다. */
function BoxHosts({ members, loose, onAdopt }: ReturnType<typeof groupHosts> & { onAdopt(): void }) {
  const { hosts } = usePick('hosts')
  const list = (nodes: typeof members): React.ReactNode => (
    <ul>{nodes.map((n) => <li key={n.id}><StatusDot hostId={n.data.hostId} /><span className="ellipsis">{hosts.find((h) => h.id === n.data.hostId)?.label ?? `${n.data.label} (삭제됨)`}</span></li>)}</ul>
  )
  return (
    <>
      <div className="field box-hosts" role="group" aria-label="묶인 호스트">
        <span>묶인 호스트 {members.length}개</span>
        {members.length ? list(members) : <small>호스트를 끌어다 상자 안에 놓으세요.</small>}
      </div>
      {!!loose.length && (
        <div className="field box-hosts loose" role="group" aria-label="묶이지 않은 호스트">
          <span>상자 안에 있지만 묶이지 않음 {loose.length}개</span>
          {list(loose)}
          <button onClick={onAdopt}>이 묶음에 넣기</button>
        </div>
      )}
    </>
  )
}

/** 호스트의 메모를 보고 바로 고친다. 입력을 멈추거나 선택을 풀면 저장한다. */
function HostMemo({ host }: { host: HostView }) {
  const hosts = useApp((s) => s.hosts)
  const [draft, setDraft] = useState({ memo: host.memo ?? '', color: host.memoColor })
  const pending = useRef<typeof draft>(undefined)
  const change = (patch: Partial<typeof draft>): void => setDraft((pending.current = { ...draft, ...patch }))
  const save = useCallback(() => {
    const next = pending.current
    if (!next) return
    pending.current = undefined
    void attempt(api.hostMemo(host.id, next.memo, next.color).then(reloadHosts))
  }, [host.id])
  useEffect(() => {
    const timer = setTimeout(save, 400)
    return () => clearTimeout(timer)
  }, [draft, save])
  useEffect(() => {
    window.addEventListener('beforeunload', save)
    return () => {
      window.removeEventListener('beforeunload', save)
      save()
    }
  }, [save])
  return (
    <>
    <Field label="메모" hint="이 호스트의 메모입니다. 적으면 자동으로 저장되고 호스트 관리에도 보입니다. 비밀번호는 적지 마세요.">
      <textarea rows={5} placeholder="예: 담당자, 용도, 점검 시간" style={memoStyle(draft.color)} value={draft.memo} onChange={(e) => change({ memo: e.target.value })} />
    </Field>
    <MemoColor value={draft.color} used={customColors(hosts.map((h) => h.memoColor))} onChange={(color) => change({ color })} />
    </>
  )
}

function NodeFields({ node, onLabel }: { node: FlowNode; onLabel(label: string): void }) {
  const { hosts } = usePick('hosts')
  if (node.type === 'host') {
    const host = hosts.find((h) => h.id === node.data.hostId)
    if (!host) return <p className="muted">"{node.data.label}" 호스트는 목록에서 삭제되었습니다.</p>
    const jump = hosts.find((h) => h.id === host.jumpHostId)
    return (
      <>
        <dl className="facts">
          <dt>라벨</dt><dd>{host.label}</dd>
          <dt>접속</dt><dd>{hostAddress(host)}</dd>
          <dt>OS</dt><dd>{osOf(host) ?? '접속하면 표시됩니다'}</dd>
          {jump && <><dt>경유</dt><dd>{jump.label}</dd></>}
        </dl>
        <button className="primary" onClick={() => openTerminal(host.id)}><SquareTerminal size={14} /> 터미널 열기</button>
        <HostMemo key={host.id} host={host} />
      </>
    )
  }
  const note = node.type === 'shape' && node.data.icon === 'note'
  return (
    <Field label={note ? '내용' : '이름'}>
      {note ? <textarea rows={5} value={node.data.label} onChange={(e) => onLabel(e.target.value)} /> : <input value={node.data.label} onChange={(e) => onLabel(e.target.value)} />}
    </Field>
  )
}

