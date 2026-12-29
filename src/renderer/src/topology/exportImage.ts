import { toBlob } from 'html-to-image'

export type ImageFormat = 'png' | 'jpeg'
type Rect = { x: number; y: number; width: number; height: number }

const MARGIN = 40
/** 브라우저 캔버스가 안정적으로 처리하는 한 변의 최대 길이 */
const MAX_SIDE = 12_000

/** 화면에 보이는 영역이 아니라 그림 전체를 이미지로 만든다. canvas는 편집기 요소, nodes는 노드 전체의 영역이다. */
export async function renderImage(canvas: HTMLElement, nodes: Rect, format: ImageFormat): Promise<Uint8Array> {
  const viewport = canvas.querySelector<HTMLElement>('.react-flow__viewport')!
  let { x: left, y: top } = nodes
  let right = left + nodes.width
  let bottom = top + nodes.height
  // 곡선과 설명은 노드 영역 밖으로 나갈 수 있다.
  for (const edge of viewport.querySelectorAll<SVGGElement>('.react-flow__edge')) {
    const b = edge.getBBox()
    left = Math.min(left, b.x)
    top = Math.min(top, b.y)
    right = Math.max(right, b.x + b.width)
    bottom = Math.max(bottom, b.y + b.height)
  }
  const width = Math.ceil(right - left + MARGIN * 2)
  const height = Math.ceil(bottom - top + MARGIN * 2)
  const blob = await toBlob(viewport, {
    type: `image/${format}`,
    quality: 0.95,
    width,
    height,
    pixelRatio: Math.min(2, MAX_SIDE / Math.max(width, height)),
    backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
    skipFonts: true, // 시스템 글꼴만 쓰므로 포함할 글꼴이 없다.
    style: { width: `${width}px`, height: `${height}px`, transform: `translate(${MARGIN - left}px, ${MARGIN - top}px)` },
    filter: (el) => !el.classList?.contains('react-flow__handle') && !el.classList?.contains('react-flow__resize-control')
  })
  if (!blob) throw new Error('이미지를 만들지 못했습니다.')
  return new Uint8Array(await blob.arrayBuffer())
}
