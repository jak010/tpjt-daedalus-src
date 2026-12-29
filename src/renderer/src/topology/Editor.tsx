import {
  Background, ConnectionMode, Controls, MiniMap, ReactFlow, reconnectEdge, SelectionMode, useReactFlow,
  type Connection
} from '@xyflow/react'
import { Group, Hand, ImageDown, MousePointer2, Redo2, SquareTerminal, Trash2, Undo2, Ungroup } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { osOf, type Color, type EdgeStyle, type HostGroup, type HostView, type Topology } from '../../../shared/types'
import { api, attempt, openTerminal, putTopology, toast, useApp, usePick } from '../store'
import { colorHex, ColorPicker, customColors } from '../colors'
import { Field, Popover, Segmented } from '../ui'
import { renderImage, type ImageFormat } from './exportImage'
import {
  addHost, addHostGroup, addMissingHosts, addShape, DEFAULT_EDGE, dropTarget, groupNodes, reparent, toDocument, ungroup, type FlowEdge, type FlowNode
} from './graph'
import { DRAG_MIME, RecordContext, SHAPES, type DragItem } from './nodes'
import { nodeTypes, toViewEdge } from './view'

type Snapshot = { nodes: FlowNode[]; edges: FlowEdge[] }

const editingText = (): boolean => !!document.activeElement?.matches('input, textarea, select')

export function Editor({ topology, insert, onInserted }: { topology: Topology; insert: { item: DragItem } | null; onInserted(): void }) {
  const rf = useReactFlow()
  const box = useRef<HTMLDivElement>(null)
  const [nodes, setNodes] = useState<FlowNode[]>(topology.nodes)
  const [edges, setEdges] = useState<FlowEdge[]>(topology.edges)
  const [target, setTarget] = useState<string>()
  const [tool, setTool] = useState<'select' | 'pan'>('select')
  const latest = useRef<Snapshot>({ nodes, edges })
  latest.current = { nodes, edges }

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
    setNodes(snapshot.nodes)
    setEdges(snapshot.edges)
    refresh((n) => n + 1)
  }, [])

  // --- 자동 저장 ---
  const saved = useRef(JSON.stringify(toDocument(topology.nodes, topology.edges)))
  const flush = useCallback(() => {
    const doc = toDocument(latest.current.nodes, latest.current.edges)
    const text = JSON.stringify(doc)
    const base = useApp.getState().topologies.find((t) => t.id === topology.id)
    if (text === saved.current || !base) return // 삭제된 토폴로지를 되살리지 않는다.
    saved.current = text
    putTopology({ ...base, ...doc, updatedAt: Date.now() })
  }, [topology.id])
  useEffect(() => {
    const timer = setTimeout(flush, 300)
    return () => clearTimeout(timer)
  }, [nodes, edges, flush])
  useEffect(() => {
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [flush])

  // --- 추가 ---
  const add = useCallback((item: DragItem, at: { x: number; y: number }) => {
    const { hosts, groups } = useApp.getState()
    record()
    setEdges((es) => es.map((e) => (e.selected ? { ...e, selected: false } : e)))
    setNodes((ns) => {
      if (item.kind === 'shape') return addShape(ns, item.icon, SHAPES[item.icon][0], at, item.icon === 'note' ? 'amber' : undefined)
      if (item.kind === 'hosts') {
        const group = groups.find((g) => g.name === item.name)
        return group ? addHostGroup(ns, group, hosts.filter((h) => h.group === group.name), at) : ns
      }
      const host = hosts.find((h) => h.id === item.id)
      return host ? addHost(ns, host, at) : ns
    })
  }, [record])

  const count = useRef(0)
  useEffect(() => {
    if (!insert) return
    const r = box.current!.getBoundingClientRect()
    const shift = (count.current++ % 6) * 28 // 연달아 추가해도 완전히 겹치지 않게 한다.
    add(insert.item, rf.screenToFlowPosition({ x: r.x + r.width / 2 + shift, y: r.y + r.height / 2 + shift }))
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
    setNodes((ns) => groupNodes(ns, ids, groupColor))
  }, [record, groupColor])
  const doUngroup = useCallback(() => {
    const ids = latest.current.nodes.filter((n) => n.selected && n.type === 'group').map((n) => n.id)
    if (!ids.length) return
    record()
    setNodes((ns) => ids.reduce(ungroup, ns))
  }, [record])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || !box.current?.offsetParent || document.querySelector('dialog[open]') || editingText()) return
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
  }, [travel, doGroup, doUngroup])

  // --- 연관 그룹 ---
  const { hosts, groups } = usePick('hosts', 'groups')
  const missing = useMemo(() => {
    const drawn = new Set(nodes.flatMap((n) => (n.type === 'host' ? [n.data.hostId] : [])))
    return (topology.groupIds ?? []).flatMap((id): [HostGroup, HostView[]][] => {
      const group = groups.find((g) => g.id === id)
      const absent = group ? hosts.filter((h) => h.group === group.name && !drawn.has(h.id)) : []
      return group && absent.length ? [[group, absent]] : []
    })
  }, [nodes, hosts, groups, topology.groupIds])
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
  const removePicked = (): void => void rf.deleteElements({ nodes: picked, edges: pickedEdges })

  const connect = (c: Connection): void => {
    if (c.source === c.target) return
    record()
    setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)))
    setEdges((es) => [
      ...es.map((e) => (e.selected ? { ...e, selected: false } : e)),
      { id: crypto.randomUUID(), source: c.source, target: c.target, sourceHandle: c.sourceHandle, targetHandle: c.targetHandle, data: DEFAULT_EDGE, selected: true }
    ])
  }

  const viewNodes = useMemo(() => (target ? nodes.map((n) => (n.id === target ? { ...n, className: 'drop-target' } : n)) : nodes), [nodes, target])
  const viewEdges = useMemo(() => edges.map(toViewEdge), [edges])

  const recordResize = useCallback(() => record(), [record])
  // 빈 캔버스에서 fitView를 켜 두면 첫 노드를 놓는 순간 화면이 움직인다.
  const [fitOnOpen] = useState(topology.nodes.length > 0)
  const used = useMemo(() => customColors([...nodes, ...edges].map((x) => x.data.color)), [nodes, edges])
  const mod = useApp((s) => s.mac) ? '⌘' : 'Ctrl+'
  return (
    <>
      <div
        ref={box} className="canvas"
        onKeyDownCapture={(e) => e.key.startsWith('Arrow') && picked.length > 0 && !!(e.target as Element).closest('.react-flow__node, .react-flow__nodesselection') && record('arrows')}
        onDragOver={(e) => e.dataTransfer.types.includes(DRAG_MIME) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'))}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData(DRAG_MIME)
          if (!raw) return
          e.preventDefault()
          add(JSON.parse(raw), rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }))
        }}
      >
        <div className="canvas-top">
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
            <span className="sep" />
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
        {!nodes.length && <div className="canvas-hint">왼쪽 목록에서 호스트를 끌어다 놓으세요.<br />항목 가장자리의 점을 끌면 선으로 이어집니다.</div>}
        <RecordContext value={recordResize}>
        <ReactFlow
          nodes={viewNodes} edges={viewEdges} nodeTypes={nodeTypes}
          onNodesChange={(c) => setNodes((ns) => c.applyTo(ns))}
          onEdgesChange={(c) => setEdges((es) => c.applyTo(es as never[]) as FlowEdge[])}
          onConnect={connect}
          onReconnect={(old, c) => {
            if (c.source === c.target) return
            record()
            setEdges((es) => reconnectEdge(es.find((e) => e.id === old.id)!, c, es, { shouldReplaceId: false }))
          }}
          onNodeDragStart={() => record()}
          onSelectionDragStart={() => record()}
          onNodeDrag={(_, node, dragged) => setTarget(dropTarget(latest.current.nodes, dragged.map((n) => n.id), node.id))}
          onNodeDragStop={(_, _node, dragged) => {
            setTarget(undefined)
            setNodes((ns) => reparent(ns, dragged.map((n) => n.id)))
          }}
          onSelectionDragStop={(_, dragged) => setNodes((ns) => reparent(ns, dragged.map((n) => n.id)))}
          onBeforeDelete={async ({ nodes: ns, edges: es }) => {
            // React Flow는 창 전체의 키 입력을 듣는다. 다른 화면이나 대화상자에서 누른 키로 지우지 않는다.
            if (!box.current?.offsetParent || document.querySelector('dialog[open]') || !(ns.length || es.length)) return false
            record()
            return true
          }}
          onNodeDoubleClick={(_, n) => n.type === 'host' && openTerminal(n.data.hostId)}
          connectionMode={ConnectionMode.Loose}
          connectionRadius={28}
          deleteKeyCode={['Backspace', 'Delete']}
          selectionOnDrag={tool === 'select'} panOnDrag={tool === 'pan' ? true : [1, 2]} selectionMode={SelectionMode.Partial}
          panOnScroll zoomOnDoubleClick={false}
          elevateNodesOnSelect={false}
          minZoom={0.2} maxZoom={2} fitView={fitOnOpen} fitViewOptions={{ maxZoom: 1, padding: '60px' }}
          snapToGrid snapGrid={[10, 10]}
          forceColorMode="dark"
        >
          <Background gap={20} size={1.2} />
          <Controls showInteractive={false} />
          {nodes.length > 8 && <MiniMap pannable zoomable />}
        </ReactFlow>
        </RecordContext>
      </div>
      {(picked.length > 0 || pickedEdges.length > 0) && (
        <aside className="inspector" aria-label="선택한 항목의 속성">
          <h3>{picked.length + pickedEdges.length > 1 ? `${picked.length + pickedEdges.length}개 선택됨` : picked[0] ? { host: '호스트', group: '그룹', shape: '도형' }[picked[0].type] : '연결선'}</h3>
          {picked.length === 1 && !pickedEdges.length && <NodeFields node={picked[0]} onLabel={(label) => patchNodes(`label-${picked[0].id}`, { label })} />}
          {picked.length > 0 && <ColorPicker label="색" value={same(picked.map((n) => n.data.color))} used={used} onChange={(color, live) => patchNodes(live ? 'color' : '', { color })} />}
          {pickedEdges.length > 0 && !picked.length && (
            <>
              {pickedEdges.length === 1 && (
                <Field label="설명"><input placeholder="예: 5432, 복제" value={pickedEdges[0].data.label} onChange={(e) => patchEdges(`edge-${pickedEdges[0].id}`, { label: e.target.value })} /></Field>
              )}
              <div className="field"><span>화살표</span><Segmented label="화살표" value={pickedEdges[0].data.arrow} onChange={(arrow) => patchEdges('', { arrow })} options={[['none', '없음'], ['end', '한쪽'], ['both', '양쪽']]} /></div>
              <div className="field"><span>선</span><Segmented label="선" value={pickedEdges[0].data.line} onChange={(line) => patchEdges('', { line })} options={[['solid', '실선'], ['dashed', '점선']]} /></div>
              <div className="field"><span>모양</span><Segmented label="모양" value={pickedEdges[0].data.path} onChange={(path) => patchEdges('', { path })} options={[['curve', '곡선'], ['step', '직각'], ['straight', '직선']]} /></div>
              <ColorPicker label="색" value={same(pickedEdges.map((e) => e.data.color))} used={used} onChange={(color, live) => patchEdges(live ? 'color' : '', { color })} />
            </>
          )}
          <button className="danger ghost" onClick={removePicked}><Trash2 size={14} /> {picked.some((n) => n.type === 'group') ? '안의 항목까지 지우기' : '캔버스에서 지우기'}</button>
        </aside>
      )}
    </>
  )
}

const same = <T,>(values: T[]): T | undefined => (values.every((v) => v === values[0]) ? values[0] : undefined)

function NodeFields({ node, onLabel }: { node: FlowNode; onLabel(label: string): void }) {
  const { hosts } = usePick('hosts')
  if (node.type === 'host') {
    const host = hosts.find((h) => h.id === node.data.hostId)
    if (!host) return <p className="muted">"{node.data.label}" 호스트는 목록에서 삭제되었습니다.</p>
    const jump = hosts.find((h) => h.id === host.jumpHostId)
    return (
      <>
        <dl className="facts">
          <dt>이름</dt><dd>{host.label}</dd>
          <dt>접속</dt><dd>{host.username}@{host.address}:{host.port}</dd>
          <dt>OS</dt><dd>{osOf(host) ?? '접속하면 표시됩니다'}</dd>
          {jump && <><dt>경유</dt><dd>{jump.label}</dd></>}
        </dl>
        <button className="primary" onClick={() => openTerminal(host.id)}><SquareTerminal size={14} /> 터미널 열기</button>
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

