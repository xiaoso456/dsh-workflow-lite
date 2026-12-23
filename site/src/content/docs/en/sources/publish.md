---
title: Make your own source
description: List your workflows in a source index on the Discover page and put it online, so others can import and update them.
sidebar:
  order: 4
---

A source of your own is a source index (`wflite.json`) that lists workflows and where each package is. Put it online with the packages, and others can add its address to import, and later take the new versions you release.

:::note[Beta]
Sources and updates are in beta: mostly stable, with details still being polished.
:::

![A source you made: the title, description and every workflow can be edited in place](../../../../assets/shots/en/source-maker.webp)

## Make a source

1. On the **Discover** page of the **Workflow hub**, click **+** next to the search box, then **Get started** in the **Make your own source** row. A new source appears on the left, with its title ready to be renamed.
2. Below the title, click **Describe it in a sentence; others see this after adding it** and write an introduction.
3. Add workflows: click **Pick local** and choose a workflow with saved versions, and its name, version, address and tags are filled in; or click **Fill in** to enter them yourself.
4. [Export](/dsh-workflow-lite/en/manage/import-export/#export) each of these workflows as a package on the **Workflows** page.
5. Click **Open folder** to find `wflite.json`, and put it online with the exported packages.

Changes are saved as they are made; there is no save button. Click a workflow to edit it, or the ✕ at the row end to remove it from the source. **Preview** at the top right shows the content of `wflite.json` and lets you copy it.

If you already have a `wflite.json`, choose that file under **Add a source or workflow**; it becomes a source of your own that you can keep editing.

## Fields of a workflow

| Field | Description |
|---|---|
| **Name** | Required; the workflow name others see. |
| **Version** | The latest version number in the package. After replacing the package, raise the number so people who imported it see an update. |
| **Address** | Required; the package's download URL, or a file path. A path starts from the folder `wflite.json` is in; use just the file name if they sit together. |
| **Description**, **Tags** | Optional; shown in the source's list. |

**Pick local** fills in an address that assumes the package sits next to `wflite.json`; change it to the right URL if the package is elsewhere.

## Put it online

Put the files somewhere they can be downloaded directly:

| Where | Address others add |
|---|---|
| The root of a GitHub or Gitee repository | The repository address, such as `https://github.com/<user>/<repo>`. |
| A folder in a repository | The folder link, such as `https://github.com/<user>/<repo>/tree/main/<folder>`. |
| GitHub Pages, object storage, an intranet server | The index address, such as `https://<domain>/<folder>/wflite.json`. |

## Release a new version

1. Save the version here, export the package again and replace the old one online.
2. In the source, click the workflow and change **Version** to the new version number.
3. Upload `wflite.json` again. Those who imported it see the update the next time they check.

Sharing a single workflow does not need a source: put the package online, and others paste its download address to import it and remember the source.

## Notes

- Only addresses that can be downloaded without a login are supported.
- For a file in a repository, use its raw file URL; the page that shows the file does not give the package.
- Removing a source you made also deletes its `wflite.json` on this machine and cannot be undone; workflows are not affected.
