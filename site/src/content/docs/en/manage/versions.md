---
title: Versions
description: Save versions of a workflow, compare differences, and switch back at any time.
sidebar:
  order: 1
---

Save a good state as a version, and switch back if later edits go wrong. A version stores the steps, connections and workflow settings as they were.

![The version timeline: a version without a note says which cards changed](../../../../assets/shots/en/versions.webp)

## Use

1. Click **Versions** in the canvas top bar.
2. Write a short note (optional) and click **Save version**.
3. To go back to a version, click its row to see the changes that switching to it brings; point at the row, click the switch button at its end and confirm.

If the current content has not been saved as a version, one is saved automatically before switching, with the note "Auto-saved before switching to vN", so you can always switch back.

Versions are laid out on a timeline, newest first. A version without a note says which cards were added, changed or removed since the previous one. The version matching the current content is marked **Current**; when there are unsaved changes, an **Unsaved** row appears at the top and the **Versions** icon shows a yellow dot.

Point at a row to switch to that version, edit its description or delete it.

## Limits

- A note is at most 500 characters; each workflow keeps at most 100 versions, so delete the oldest once it is full.

## Versions of memories

The dialog has two tabs, **Workflow** and **Memory**. Tick "With N memories" when saving a workflow version and each memory is saved as a version too; unchanged ones are skipped. See [Memory](/dsh-workflow-lite/en/materials/memory/).

## Notes

- Deleting a workflow deletes all its versions with it, and this cannot be undone.
- Export includes saved versions only; see [Import and export](/dsh-workflow-lite/en/manage/import-export/).
