/**
 * dsh-workflow-lite — 展示区读取中：铺满展示区的骨架，形状跟着展示的样子（图片墙是格子，文档、文本是几行字，图片、网页是一整块）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/display/views/DisplayLoading
 */

import type { DisplayKind } from '../../../model/display.ts'
import { Skeleton, type SkeletonShape } from '../../kit/Skeleton.tsx'

const SHAPE: Record<DisplayKind, SkeletonShape> = {
  gallery: 'grid',
  markdown: 'doc',
  text: 'doc',
  image: 'block',
  html: 'block',
}

export function DisplayLoading(props: { kind: DisplayKind }): React.JSX.Element {
  return <Skeleton fill shape={SHAPE[props.kind]} />
}
