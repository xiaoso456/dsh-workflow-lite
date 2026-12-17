/**
 * dsh-workflow-lite — 本插件对宿主自报的名字：主机、客户端两边按同一个值找自己。
 *
 * @module @xiaoso/dsh-workflow-lite/shared/identity
 */

/** npm 包名（`package.json` 的 `name`）：插件页按它挂详情里的设置，主机按它找自己的安装目录。 */
export const PACKAGE_NAME = '@xiaoso/dsh-workflow-lite'

/** 插件在 profile 里那一行的 id（`cordis.patch.yml` 的 `insert.id`）：插件名、设置表单都按它找。 */
export const CONFIG_ROW_ID = 'workflow-lite'
