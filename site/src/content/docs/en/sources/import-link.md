---
title: Import from a link
description: Paste a link to a workflow package, a source index or a GitHub / Gitee repository to import workflows, or choose a file or drop it in.
sidebar:
  order: 1
---

On the **Discover** page of the **Workflow hub**, click **+** next to the search box to open **Add a source or workflow** on the right. Pasting links, choosing files and dropping things in all happen here.

:::note[Beta]
Sources and updates are in beta: mostly stable, with details still being polished.
:::

![Add a source or workflow: one input box, with the four kinds of things it can read below](../../../../assets/shots/en/discover-add.webp)

## What can be read

| Give it | After reading |
|---|---|
| Local file | A `.wflite.zip` workflow package opens the import preview; a `wflite.json` becomes [a source of your own](/dsh-workflow-lite/en/sources/publish/) that you can keep editing. |
| Download link | A package download address or a GitHub Release asset; the import preview is shown. |
| Source index | The address of a `wflite.json`; it is added as a source, and its workflows are picked on the [Discover page](/dsh-workflow-lite/en/sources/discover/). |
| GitHub / Gitee repository | A repository address reads `wflite.json` at the root of the default branch; a folder link (`/tree/<branch>/<folder>`) reads the `wflite.json` in that folder; a file link (`/blob/…`) reads the raw file. |

Only http and https links are supported; intranet addresses work too. Web pages and addresses that need a login cannot be read; the message says what was read and lists the link shapes that work.

## Usage

1. Paste a link and press Enter or click **Read**. Pasting a link into the empty box reads it right away.
2. To read a local file, click **Choose file**, or drag the file anywhere onto the **Discover** page and release it. Links from the browser can be dragged in the same way.
3. Reading is listed step by step: connecting, how much was downloaded, verifying.
4. A workflow package opens the import preview, and nothing is written until you confirm; see [Import](/dsh-workflow-lite/en/manage/import-export/#import). A source index is added as a source and selected on the left.

Pasting a file or link on the **Discover** page (outside any input box) works the same as dropping it in.

## Remember the source

When importing from a link or a source index, **Remember the source to check for updates later** at the bottom of the import preview is ticked by default. With it ticked, new versions from the author can be taken on the **Workflows** page; see [Check for and take updates](/dsh-workflow-lite/en/sources/updates/).

## When GitHub is unreachable

When a GitHub address cannot be reached, a few download mirrors are listed under the error and each is speed-tested; the fastest is marked **Recommended**.

| Action | Effect |
|---|---|
| **Use and retry** | Sets **Download mirror** in [plugin settings](/dsh-workflow-lite/en/settings/plugin/) to this mirror and reads the same link again. Later GitHub downloads go through it. |
| Hover over **Unreachable** | Shows why this mirror failed. |

A source read through a mirror shows **via** and the mirror name after its address; hover to see the address actually requested. A mirror only changes where files are downloaded from; the original address is what gets remembered, so sources keep working after the mirror is changed or turned off.

## Notes

- A package or source index in a newer format than the plugin understands is rejected; update the plugin first.
- Skills in a package may contain scripts; only import from sources you trust.
