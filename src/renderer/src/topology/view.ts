import type { CSSProperties } from 'react'
import { MarkerType, type Edge, type EdgeTypes, type NodeTypes } from '@xyflow/react'
import type { EdgeStyle, TopoEdge } from '../../../shared/types'
import { colorHex } from '../colors'
import { GridEdge } from './GridEdge'
import { MotionEdge } from './MotionEdge'
import { GroupNode, HostNode, ShapeNode } from './nodes'

export const nodeTypes: NodeTypes = { host: HostNode, group: GroupNode, shape: ShapeNode }
export const edgeTypes: EdgeTypes = { grid: GridEdge, motion: MotionEdge }
const PATH = { curve: 'default', step: 'smoothstep', straight: 'straight' } as const

/** 흐르는 선은 styles.css의 edge-flow와 간격(14)을 맞춘다. */
const DASH = { solid: undefined, dashed: '6 5', dotted: '0.1 6', flow: '8 6' } as const

/** 연결 상태마다 정해 둔 꾸밈. 설명, 화살표, 모양은 건드리지 않는다. */
export type EdgeLook = Pick<EdgeStyle, 'line' | 'color' | 'glow' | 'motion'>
const look = (line: EdgeStyle['line'], color: string, glow?: EdgeStyle['glow'], motion?: EdgeStyle['motion']): EdgeLook => ({ line, color, glow, motion })
export const EDGE_STATES: [name: string, look: EdgeLook][] = [
  ['기본', look('solid', 'slate')],
  ['연결됨', look('solid', 'green', 'glow')],
  ['송수신', look('flow', 'blue', undefined, 'pulse')],
  ['대기', look('dashed', 'yellow')],
  ['실패', look('dashed', 'red')],
  ['끊김', look('dotted', 'slate')]
]
export const hasLook = (e: EdgeStyle, l: EdgeLook): boolean => e.line === l.line && e.color === l.color && e.glow === l.glow && e.motion === l.motion

/** 선의 색, 두께, 점선, 빛. 속성 창의 견본도 같은 모양으로 그린다. */
export function strokeOf({ line, color: name, glow }: EdgeLook, selected = false): CSSProperties {
  const color = colorHex(name)
  const width = line === 'dotted' ? 3 : 1.75
  return {
    stroke: glow === 'neon' ? `color-mix(in srgb, ${color} 45%, white)` : color,
    strokeWidth: selected ? width + 1.25 : width,
    strokeDasharray: DASH[line],
    strokeLinecap: line === 'dotted' ? 'round' : undefined,
    filter: glow === 'neon' ? `drop-shadow(0 0 2px ${color}) drop-shadow(0 0 5px ${color}) drop-shadow(0 0 10px ${color})` : glow ? `drop-shadow(0 0 4px ${color})` : undefined
  }
}

/** 저장된 연결선을 React Flow가 그릴 모양으로 바꾼다. */
export function toViewEdge(e: TopoEdge & { selected?: boolean }): Edge {
  const color = colorHex(e.data.color)
  // 선이 굵어져도 화살촉 크기는 그대로 둔다.
  const marker = { type: MarkerType.ArrowClosed, color, width: 31.5, height: 31.5, markerUnits: 'userSpaceOnUse' }
  return {
    ...e,
    type: e.data.motion ? 'motion' : e.data.path === 'step' && e.data.bend !== undefined ? 'grid' : PATH[e.data.path],
    label: e.data.label || undefined,
    className: [e.data.line === 'flow' && 'flow', e.data.glow && 'lit'].filter(Boolean).join(' ') || undefined,
    style: strokeOf(e.data, e.selected),
    markerEnd: e.data.arrow !== 'none' ? marker : undefined,
    markerStart: e.data.arrow === 'both' ? { ...marker, orient: 'auto-start-reverse' } : undefined
  }
}
