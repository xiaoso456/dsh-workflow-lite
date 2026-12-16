/**
 * dsh-workflow-lite — 读来源、取包、取更新失败：一条报错，没连通的是 GitHub 的地址时紧跟一条镜像建议（{@link MirrorHint}），
 * 换了镜像就照 {@link ReadFailure} 里给的重试。
 *
 * 镜像建议的测试标识是报错的加 `-mirror`。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/remote/ReadFailureNotice
 */

import type { ReadFailure } from '../../../app/readFailure.ts'
import type { T } from '../../../i18n.ts'
import type { WorkflowLiteRpc } from '../../../rpc.ts'
import { Callout } from '../../kit/Callout.tsx'
import { MirrorHint } from './MirrorHint.tsx'

export function ReadFailureNotice(props: {
  t: T
  rpc: WorkflowLiteRpc
  failure: ReadFailure
  testId: string
  /** 给了就能收掉。 */
  onClose?: () => void
  /** 跟在那句话后面的补充（如能用的链接长什么样）。 */
  children?: React.ReactNode
}): React.JSX.Element {
  const { t, failure } = props
  return (
    <>
      <Callout
        tone="error"
        testId={props.testId}
        onClose={props.onClose}
        closeLabel={t('common.close')}
      >
        {failure.text}
        {props.children}
      </Callout>
      {failure.mirror !== undefined && (
        <MirrorHint
          t={t}
          rpc={props.rpc}
          url={failure.mirror.url}
          testId={`${props.testId}-mirror`}
          onRetry={failure.mirror.retry}
        />
      )}
    </>
  )
}
