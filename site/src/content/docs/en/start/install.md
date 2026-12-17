---
title: Install
description: Install the plugin in the web or desktop version of DeepSeek Harness.
sidebar:
  order: 1
---

Supports DeepSeek Harness 0.3.x. For DeepSeek Harness 0.2.x, install version 0.13.1 of this plugin: use `@xiaoso/dsh-workflow-lite@0.13.1` as the package name in the commands below.

## Web version

Requires Node.js 24.22.3 or later (26.13.1 or later on Node.js 26).

```bash
dsh plugin --profile web add @xiaoso/dsh-workflow-lite
dsh web
```

## Desktop app

1. Open **Plugins** in the sidebar and choose the option to install a third-party plugin.
2. Enter `@xiaoso/dsh-workflow-lite` and click install.
3. Restart DeepSeek Harness.

After a successful install, a **Workflow** tab appears at the top of the session page, and a **Workflow** row appears in the DSH left sidebar. If it does not, see the [FAQ](/dsh-workflow-lite/en/faq/).

Next: [Create your first workflow](/dsh-workflow-lite/en/start/first-workflow/).
