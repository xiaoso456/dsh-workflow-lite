---
title: Publish your own source
description: Use Publish to folder to write workflow packages and a source index into one folder; put it online and others can add it as a source.
sidebar:
  order: 4
---

When exporting a workflow, choose **Publish to folder** and the plugin writes the workflow package and the source index `wflite.json` into the same folder. Put the folder online, and others can add its address to import, and later take the new versions you publish.

:::note[Beta]
Sources and updates are in beta: mostly stable, with details still being polished.
:::

![Delivery: download, or publish to folder](../../../../assets/shots/en/pack-publish.webp)

## Publish

1. Select a workflow on the **Workflows** page of the **Workflow hub**, click **Export**, and choose **Workflow package** under **Export as**.
2. Choose versions and tick external resources, the same as for [export](/dsh-workflow-lite/en/manage/import-export/#export).
3. In the third step, **Delivery**, choose **Publish to folder**.
4. Click **Choose folder** and pick a folder on this machine.
5. Optional: fill in **Folder URL (optional)**, the address the folder will have online.
6. Click **Publish to folder**. A message says which file was written and how many workflows the index lists.

Several workflows can be published to the same folder, one entry each in the index. Publishing the same workflow again updates only its entry and leaves the rest alone.

When a folder URL is filled in, the index address is written into the package as its publish address: even if the package is passed around, whoever imports it knows where to check for updates.

## Put it online

Put the whole folder somewhere files can be downloaded directly:

| Where | Address others add |
|---|---|
| The root of a GitHub or Gitee repository | The repository address, such as `https://github.com/<user>/<repo>`. |
| A folder in a repository | The folder link, such as `https://github.com/<user>/<repo>/tree/main/<folder>`. |
| GitHub Pages, object storage, an intranet server | The index address, such as `https://<domain>/<folder>/wflite.json`. |

To publish a new version: save the version here, publish to the same folder again, then upload the folder again. Those who imported it see the update the next time they check.

## Publish a single package

To skip the folder, fill in **Publish address** at the top of **Delivery** with the address the package will be downloaded from, choose **Download**, and put the downloaded `.wflite.zip` at that address. Whoever imports it remembers the address and can check for updates later.

## Notes

- Package addresses in the index are relative to the index, so keep the packages and `wflite.json` in the same folder and upload them together.
- Only addresses that can be downloaded without a login are supported.
- The plugin maintains the index; there is no need to write it by hand. If you edit it, publishing again rewrites only that workflow's entry.
