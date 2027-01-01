import { ConnectionMode, ReactFlow, type Node, type ReactFlowInstance } from '@xyflow/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Topology } from '../../../shared/types'
import { useDrawnHosts } from '../store'
import { fitHosts, sizeOf } from './graph'
import { arrangeEdges } from './route'
import { edgeTypes, nodeTypes, toViewEdge } from './view'

const MARGIN = 24
const FIT = { maxZoom: 1, padding: `${MARGIN}px` } as const

/**
 * 토폴로지의 현재 모습을 줄여서 보여준다. 누르면 onOpen을 부른다.
 * thumb: 갤러리에 여러 장을 늘어놓을 때. 높이가 모두 같고, 화면에 가까워지면 그린다.
 */
export function TopologyPreview({ topology, onOpen, thumb = false }: { topology: Topology; onOpen(): void; thumb?: boolean }) {
  const [near, setNear] = useState(!thumb)
  const hosts = useDrawnHosts()
  // 편집 화면을 열었을 때와 같은 모습으로 보여준다.
  const nodes = useMemo(() => fitHosts(topology.nodes, hosts), [topology.nodes, hosts])
  const edges = useMemo(() => {
    const tidy = nodes === topology.nodes ? [] : topology.edges.filter((e) => e.data.bend !== undefined)
    return (tidy.length ? arrangeEdges(nodes, topology.edges, new Set(tidy.map((e) => e.id))) : topology.edges).map(toViewEdge)
  }, [topology, nodes])
  // 그림의 비율에 맞춰 높이를 정해 가로 폭을 최대한 쓴다. 작은 그림은 실제 크기까지만 키운다.
  const frame = useMemo(() => {
    const top = nodes.filter((n) => !n.parentId).map((n) => ({ ...n.position, ...sizeOf(n) }))
    if (!top.length) return { height: 90 }
    const width = Math.max(...top.map((r) => r.x + r.width)) - Math.min(...top.map((r) => r.x)) + MARGIN * 2
    const height = Math.max(...top.map((r) => r.y + r.height)) - Math.min(...top.map((r) => r.y)) + MARGIN * 2
    return { aspectRatio: `${width} / ${height}`, maxHeight: `min(75vh, ${height}px)` }
  }, [nodes])
  const box = useRef<HTMLDivElement>(null)
  const flow = useRef<ReactFlowInstance<Node>>(null)
  useEffect(() => {
    // 창 크기가 바뀌면 다시 맞춘다.
    const observer = new ResizeObserver(() => requestAnimationFrame(() => box.current?.offsetParent && void flow.current?.fitView(FIT)))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (near) return
    const observer = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && setNear(true), { root: box.current!.closest('.page'), rootMargin: '300px' })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [near])
  return (
    <figure className="preview">
      <div ref={box} className="preview-canvas" style={thumb ? undefined : frame} inert>
        <div className="preview-fill">
          {!near ? null : nodes.length ? (
            <ReactFlow
              key={`${topology.updatedAt} ${nodes.map((n) => `${n.width}x${n.height}`).join()}`} id={`preview-${topology.id}`} // id가 겹치면 화살표 모양이 다른 그림의 것과 섞인다.
              defaultNodes={nodes as Node[]} defaultEdges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
              connectionMode={ConnectionMode.Loose} deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null} panActivationKeyCode={null}
              nodesDraggable={false} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false} elementsSelectable={false}
              panOnDrag={false} zoomOnScroll={false} zoomOnPinch={false} preventScrolling={false}
              minZoom={0.02} fitView fitViewOptions={FIT} onInit={(instance) => (flow.current = instance)} forceColorMode="dark"
            />
          ) : <p className="muted center">빈 토폴로지입니다.</p>}
        </div>
      </div>
      {!thumb && <figcaption className="ellipsis">{topology.name}</figcaption>}
      <button aria-label={`${topology.name} 토폴로지 열기`} title="토폴로지 열기" onClick={onOpen} />
    </figure>
  )
}
