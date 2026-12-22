/**
 * dsh-workflow-lite — `remote/*`：从链接读取、「发现」页的来源、导入后记住的来源与更新、没连通时的镜像测速。
 *
 * @module @xiaoso/dsh-workflow-lite/host/rpc/remote
 */

import type { PackSkillAction } from '../../shared/pack.ts'
import type { WorkflowLiteEndpoint } from '../../shared/wire.ts'
import { stageEntry } from '../remote/fetchers.ts'
import { checkOrigins, listOrigins, relinkOrigin, unlinkOrigin } from '../remote/origins.ts'
import { probeMirrors } from '../remote/probe.ts'
import { readLink } from '../remote/read.ts'
import {
  addSource,
  listSources,
  refreshSources,
  removeSource,
  saveSource,
} from '../remote/sources.ts'
import { applyUpdate, previewUpdate } from '../remote/update.ts'
import { readScope, remoteDeps } from './featureDeps.ts'
import {
  asRecord,
  failFrom,
  ok,
  optionalString,
  type RpcDeps,
  type RpcResult,
  requireString,
} from './shared.ts'

function readSkillActions(raw: unknown): Record<string, PackSkillAction> {
  const skills: Record<string, PackSkillAction> = {}
  for (const [name, action] of Object.entries(asRecord(raw))) {
    if (
      action !== 'install' &&
      action !== 'skip' &&
      action !== 'overwrite' &&
      action !== 'rename'
    ) {
      throw new Error(`unknown skill action for ${name}`)
    }
    skills[name] = action
  }
  return skills
}

export async function dispatchRemote(
  deps: RpcDeps,
  endpoint: Extract<WorkflowLiteEndpoint, `remote/${string}`>,
  payload: unknown,
): Promise<RpcResult<unknown>> {
  const remote = remoteDeps(deps)
  const input = asRecord(payload)
  switch (endpoint) {
    case 'remote/read': {
      const outcome = await readLink(remote, requireString(input, 'url'))
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'remote/entry': {
      const outcome = await stageEntry(
        remote,
        requireString(input, 'url'),
        requireString(input, 'entry'),
      )
      if (!outcome.ok) return failFrom(outcome.error)
      return ok({ token: outcome.result.token, trace: outcome.result.trace })
    }

    case 'remote/sources':
      return ok({ sources: await listSources(remote) })

    case 'remote/sourceAdd': {
      const outcome = await addSource(remote, requireString(input, 'url'))
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'remote/sourceSave': {
      const outcome = await saveSource(remote, optionalString(input, 'url'), input.index)
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'remote/sourceRemove':
      await removeSource(remote, requireString(input, 'url'))
      return ok({ removed: true })

    case 'remote/sourceRefresh':
      return ok({ sources: await refreshSources(remote, optionalString(input, 'url')) })

    case 'remote/origins':
      return ok({ origins: await listOrigins(remote) })

    case 'remote/check': {
      const outcome = await checkOrigins(remote, optionalString(input, 'workflow'))
      return outcome.ok ? ok({ origins: outcome.result }) : failFrom(outcome.error)
    }

    case 'remote/relink': {
      const outcome = await relinkOrigin(
        remote,
        requireString(input, 'workflow'),
        requireString(input, 'url'),
      )
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'remote/unlink': {
      const outcome = await unlinkOrigin(remote, requireString(input, 'workflow'))
      return outcome.ok ? ok({ removed: true }) : failFrom(outcome.error)
    }

    case 'remote/update': {
      const outcome = await previewUpdate(remote, {
        workflow: requireString(input, 'workflow'),
        ...readScope(input),
      })
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'remote/updateApply': {
      if (typeof input.switch !== 'boolean') throw new Error('switch must be a boolean')
      const assets = input.assets
      if (assets !== undefined && assets !== 'package' && assets !== 'local') {
        throw new Error('assets must be package or local')
      }
      const outcome = await applyUpdate(remote, {
        token: requireString(input, 'token'),
        workflow: requireString(input, 'workflow'),
        switch: input.switch,
        ...(assets === undefined ? {} : { assets }),
        ...(input.skills === undefined ? {} : { skills: readSkillActions(input.skills) }),
        ...readScope(input),
      })
      return outcome.ok ? ok(outcome.result) : failFrom(outcome.error)
    }

    case 'remote/probeMirrors':
      return ok({ probes: await probeMirrors(remote.fetch, requireString(input, 'url')) })

    default: {
      const exhaustive: never = endpoint
      throw new Error(`unknown endpoint ${String(exhaustive)}`)
    }
  }
}
