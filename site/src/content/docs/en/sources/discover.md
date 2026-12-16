---
title: The Discover page
description: Manage sources on the Discover page of the Workflow hub, browse the workflows in a source and pick which to import.
sidebar:
  order: 2
---

A source is a source index (`wflite.json`) that lists a set of workflows. The **Discover** page lists the added sources on the left and the workflows in the selected source on the right.

:::note[Beta]
Sources and updates are in beta: mostly stable, with details still being polished.
:::

![The Discover page: sources on the left, the workflows in this source on the right](../../../../assets/shots/en/discover-source.webp)

## Add a source

Click **+** next to the search box at the top left and paste the link to a source index or repository; see [Import from a link](/dsh-workflow-lite/en/sources/import-link/). Once read, it is added on the left and selected. With no sources yet, the right side shows **Add a source or workflow** directly.

## The source list

One row per source: its name, how many workflows, and how many have updates. A row with updates ends in a blue dot; an unreachable source is marked **Unreachable** with the time it was last read.

Click the view options button to adjust the list:

| Option | Values |
|---|---|
| Group by | **Type**, or no grouping. |
| Sort by | Name, **Last read**, **Most workflows**. |
| Show | **All sources**, **Has updates**, **Unreachable**. |

The search box matches source names, addresses and the workflows in their indexes.

## Workflows in a source

The top of the right side shows the source name, its address and when it was read; below, one row per workflow: name, description, version number, update time and tags. A long list can be searched.

| Button at the row end | Meaning |
|---|---|
| **Import** | Not on this machine yet. Fetches the package and shows the import preview in place. |
| **View update** | Imported before, and the source has newer versions. Opens the update dialog; see [Check for and take updates](/dsh-workflow-lite/en/sources/updates/). |
| **Imported** | The latest version is already here. Jumps to the **Workflows** page and selects it. |

An imported workflow's name is followed by its local state: **Local vN** or **Latest already local**; if it was renamed here, **Here as "name"** is shown as well.

| Action | Effect |
|---|---|
| **Check** | Reads this source again. |
| Remove the source | Click the delete button at the top right and confirm. Workflows already imported are not affected and can still check for updates. |

Every time the Workflow hub is opened, all sources are read again the first time the **Discover** page is visited.

## Notes

- When a source cannot be read, the right side states when it was last read and why, and still lists what was read then.
- When GitHub cannot be reached, a download mirror can be used; see [When GitHub is unreachable](/dsh-workflow-lite/en/sources/import-link/#when-github-is-unreachable).
