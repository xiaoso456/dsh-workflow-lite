# SpecRune 桥（`specrune-task` 服务）

本仓库**可选**地消费 SpecRune 的 `specrune-task` 服务：任务出现时建一张派生图（只读、不落盘）。
没装 SpecRune 时这里零文件读——`src/host/specruneTask.ts` 的 `subscriberCount()` 为 0 就整块跳过。

## 契约在哪

**权威规范在 SpecRune 仓库，不在本仓库。**

<https://github.com/SpecRune/SpecRune/blob/master/.specrune/spec/plugins/workflow-lite-bridge.md>

改任何「读任务事实 / 生成派生图 / 恢复投影」的逻辑之前，先读那一份。两侧字段语义只有它写全：
这里是同进程服务，不 import 对方的代码，只看本仓库源码推不出全部约束。

## 三条容易踩的

1. **派生图不落盘**：`projections/`（投影缓存）、`layouts/`（用户摆位）、`derived-settings/`（用户改的
   设置）是唯一落地物，图本身每次算。所以「设置改了不生效」「缓存是旧的」这类问题都出在这三处。
2. **改「哪一步做过」的判定 → 必须升 `SIGNALS_REV`**（`src/host/projections.ts`）：投影记着信号版本，
   不升就永远信旧缓存——客户端的表现是「修了没生效」。**只改文件格式才升 `PROJECTION_VERSION`**，
   两个常量分工不同。
3. **恢复与合并永远取并集**：重算往往只认出最近几步，覆盖投影会让人数骤减（实测：8 步变 1 步）。
   `resolveSteps` 是唯一入口，四个调用点只传参、不许各自 merge。

## 边界

派生图的**正确性**由 SpecRune 侧负责（那边的规范核查与不变量测试跑在真实投影上）。
本仓库只需保证：读了什么、怎么合并、什么时候重算——与那份规范一致。
