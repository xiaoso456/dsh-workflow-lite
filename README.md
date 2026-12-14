# 「发现」功能测试素材

这个分支只放测试用的工作流包（`.wflite.zip`）和源清单（`wflite.json`），不含插件代码。包和清单都由插件的「发布到文件夹」生成。

下文的 `<raw>` 指 `https://raw.githubusercontent.com/xiaoso456/dsh-workflow-lite/discover-fixtures`。

## 目录

| 路径 | 内容 |
|---|---|
| `wflite.json` | 主源「workflow-lite 测试源」：代码评审 v2、周报整理 v1、发版检查 v3 |
| `*.wflite.zip` | 主源里三张工作流的包 |
| `team/` | 子目录里的源「团队子目录源」：夜间巡检 v1 |
| `updates/` | 「更新演示」已是 v2 的源 |
| `old/更新演示-v1.wflite.zip` | 「更新演示」的 v1 包，发布地址指向 `updates/wflite.json` |
| `bad/` | 出错的情况，见下文 |

## 在「发现 → 添加」里试

把下面的地址粘贴进输入框，点「读取」。

| 类型 | 地址 | 预期 |
|---|---|---|
| 仓库 | `https://github.com/xiaoso456/dsh-workflow-lite/tree/discover-fixtures` | 读到主源，列出三张 |
| 仓库里的目录 | `https://github.com/xiaoso456/dsh-workflow-lite/tree/discover-fixtures/team` | 读到子目录源，列出夜间巡检 |
| 仓库里的文件 | `https://github.com/xiaoso456/dsh-workflow-lite/blob/discover-fixtures/wflite.json` | 同第一行 |
| 源清单 | `<raw>/wflite.json` | 同第一行 |
| 下载链接 | `<raw>/%E4%BB%A3%E7%A0%81%E8%AF%84%E5%AE%A1.wflite.zip` | 导入代码评审（两个版本） |
| 本机文件 | 下载任一 `.wflite.zip`，拖进页面或点「选择文件」 | 导入 |

## 检查更新

1. 导入 `old/更新演示-v1.wflite.zip`：粘贴 `<raw>/old/%E6%9B%B4%E6%96%B0%E6%BC%94%E7%A4%BA-v1.wflite.zip`，或下载后拖进来。包里写了发布地址，保持勾选「记住来源，之后能检查更新」。
2. 导入后只有 v1（两步）。检查更新应发现 v2（多了「审稿」一步），来源是 `updates/wflite.json`。
3. 更新后有 v1、v2 两个版本。

## 出错的情况

| 地址 | 预期 |
|---|---|
| `<raw>/bad/not-source.json` | 提示是 JSON 但不是源清单 |
| `<raw>/bad/page.html` | 提示读到的是网页 |
| `<raw>/bad/newer/wflite.json` | 提示清单格式比插件新，请先升级 |
| `<raw>/bad/broken-sha/wflite.json` | 能列出代码评审，导入时校验和不对而失败 |
| `<raw>/bad/missing/wflite.json` | 能列出「找不到的包」，导入时取不到包而失败 |
| `<raw>/nothing.wflite.zip` | 404 |
