import { ConnectionMode, ReactFlow, type Node, type ReactFlowInstance } from '@xyflow/react'
import { useEffect, useMemo, useRef } from 'react'
import type { Topology } from '../../../shared/types'
import { sizeOf } from './graph'
import { nodeTypes, toViewEdge } from './view'

const MARGIN = 24
const FIT = { maxZoom: 1, padding: `${MARGIN}px` } as const

/** 토폴로지의 현재 모습을 줄여서 보여준다. 누르면 onOpen을 부른다. */
export function TopologyPreview({ topology, onOpen }: { topology: Topology; onOpen(): void }) {
  const edges = useMemo(() => topology.edges.map(toViewEdge), [topology.edges])
  // 그림의 비율에 맞춰 높이를 정해 가로 폭을 최대한 쓴다. 작은 그림은 실제 크기까지만 키운다.
  const frame = useMemo(() => {
    const top = topology.nodes.filter((n) => !n.parentId).map((n) => ({ ...n.position, ...sizeOf(n) }))
    if (!top.length) return { height: 90 }
    const width = Math.max(...top.map((r) => r.x + r.width)) - Math.min(...top.map((r) => r.x)) + MARGIN * 2
    const height = Math.max(...top.map((r) => r.y + r.height)) - Math.min(...top.map((r) => r.y)) + MARGIN * 2
    return { aspectRatio: `${width} / ${height}`, maxHeight: `min(75vh, ${height}px)` }
  }, [topology.nodes])
  const box = useRef<HTMLDivElement>(null)
  const flow = useRef<ReactFlowInstance<Node>>(null)
  useEffect(() => {
    // 창 크기가 바뀌면 다시 맞춘다.
    const observer = new ResizeObserver(() => requestAnimationFrame(() => box.current?.offsetParent && void flow.current?.fitView(FIT)))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <figure className="preview">
      <div ref={box} className="preview-canvas" style={frame} inert>
        <div className="preview-fill">
          {topology.nodes.length ? (
            <ReactFlow
              key={topology.updatedAt} id={`preview-${topology.id}`} // id가 겹치면 화살표 모양이 다른 그림의 것과 섞인다.
              defaultNodes={topology.nodes as Node[]} defaultEdges={edges} nodeTypes={nodeTypes}
              connectionMode={ConnectionMode.Loose} deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null} panActivationKeyCode={null}
              nodesDraggable={false} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false} elementsSelectable={false}
              panOnDrag={false} zoomOnScroll={false} zoomOnPinch={false} preventScrolling={false}
              minZoom={0.02} fitView fitViewOptions={FIT} onInit={(instance) => (flow.current = instance)} forceColorMode="dark"
            />
          ) : <p className="muted center">빈 토폴로지입니다.</p>}
        </div>
      </div>
      <figcaption className="ellipsis">{topology.name}</figcaption>
      <button aria-label={`${topology.name} 토폴로지 열기`} title="토폴로지 열기" onClick={onOpen} />
    </figure>
  )
}
