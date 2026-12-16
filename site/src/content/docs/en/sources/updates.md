---
title: Check for and take updates
description: Remember the source when importing, then take new versions from the author version by version; source versions are added to Versions and no local version is deleted.
sidebar:
  order: 3
---

A workflow that remembers its source gets an extra **Source** card on the right of the **Workflows** page, where new versions from the author can be taken. Updates work version by version: the source's versions are added to [Versions](/dsh-workflow-lite/en/manage/versions/) as they are, and you pick which one to use; no content is compared or merged.

:::note[Beta]
Sources and updates are in beta: mostly stable, with details still being polished.
:::

![The update dialog: versions after the update, which version to use, and what lies outside versions](../../../../assets/shots/en/update-dialog.webp)

## The Source card

Select a workflow on the **Workflows** page of the **Workflow hub**; **Source** sits under the title:

| Item | Description |
|---|---|
| **Address** | The address of the source index or package. |
| **In use** | Which version is in use, and whether it is a source version or a local one. |
| **Latest at source** | The newest version number at the source. |
| **Last checked** | When it was last checked; if the source could not be read, the reason is added. |

| Action | Effect |
|---|---|
| **Check for updates** | Checks this workflow now. |
| **View update** | Shown when there is an update; opens the update dialog. |
| **Change address** | Enter the new source index, repository or package address if the author moved it; it is checked once after saving. |
| **Unlink** | Removes only the source; the workflow and its versions stay. Updates are no longer checked. |

## Check for updates

Every time the Workflow hub is opened, updates are checked once the first time the **Workflows** page is visited. You can also click **Check all sources for updates** at the top of the list, or **Check for updates** in the **Source** card.

A workflow with new versions is marked **Update vN** in its row on the left. It is marked **Source unreachable** if the source cannot be read, or **Removed upstream** if the source index no longer lists it; the workflow keeps working here either way.

## Take an update

1. Click **View update** to open "name has N new versions". **View update** on the entry in a source on the **Discover** page works too.
2. Look at **Versions after the update**: new versions are marked **New**, and each version says whether it is **Source vN** or **Local**. Versions identical to one already here are not saved again.
3. Pick an option under **Which version to use**; the default one is marked **Recommended**.
4. Make choices under **Outside versions** if needed.
5. Click **Update**. A message says how many versions were added and which one is now in use.

| Which version to use | Effect |
|---|---|
| Switch to vN (source vM) | Switches to the newest source version. The version in use now stays in Versions and you can switch back at any time; unsaved changes are saved as a version first. |
| Stay on vN | The new versions are added to Versions; switch when you want them. With unsaved changes this option reads **Do not switch yet**. |

If the version in use is a source version, switching is the default; if it was changed here or there are unsaved changes, staying is the default. To carry local changes over to the new version, switch to it and redo them on the canvas.

## Outside versions

| Item | Handling |
|---|---|
| **Assets** | Used from the source if they were not changed here; files changed here too are resolved together with **Use the source’s** or **Keep local**, defaulting to whether you switch versions. |
| **Skill** | Same as on import; installing one needs the confirmation ticked. |
| **Triggers** | Always off in source versions; after switching, choose the session and workspace on the canvas again and turn them on. |
| **Memories** | The ones built up here are used and never overwritten. |

## Notes

- Asset files are not versioned; the whole workflow shares one copy, and you can only keep one side as a whole.
- If the author deletes or rewrites versions, the versions already here are not affected.
- Renaming a workflow here does not break its source; the link follows the workflow.
