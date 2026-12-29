import { MarkerType, type Edge, type NodeTypes } from '@xyflow/react'
import type { TopoEdge } from '../../../shared/types'
import { colorHex } from '../colors'
import { GroupNode, HostNode, ShapeNode } from './nodes'

export const nodeTypes: NodeTypes = { host: HostNode, group: GroupNode, shape: ShapeNode }
const PATH = { curve: 'default', step: 'smoothstep', straight: 'straight' } as const

/** 저장된 연결선을 React Flow가 그릴 모양으로 바꾼다. */
export function toViewEdge(e: TopoEdge & { selected?: boolean }): Edge {
  const color = colorHex(e.data.color)
  const marker = { type: MarkerType.ArrowClosed, color, width: 18, height: 18 }
  return {
    ...e,
    type: PATH[e.data.path],
    label: e.data.label || undefined,
    style: { stroke: color, strokeWidth: e.selected ? 3 : 1.75, strokeDasharray: e.data.line === 'dashed' ? '6 5' : undefined },
    markerEnd: e.data.arrow !== 'none' ? marker : undefined,
    markerStart: e.data.arrow === 'both' ? { ...marker, orient: 'auto-start-reverse' } : undefined
  }
}
