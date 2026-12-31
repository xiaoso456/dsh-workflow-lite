---
title: Plugin settings and themes
description: Appearance, entry, storage, canvas and model settings on the Settings page of the workflow hub.
sidebar:
  order: 2
---

Plugin settings apply to all workflows. Open **Workflow hub** → **Settings**: the top part is **Appearance** (color themes and the look of display cards), and the rest is split into six groups, **Entry**, **Storage**, **Canvas**, **Model**, **Triggers** and **Import and updates**.

![The Settings page: entry, storage, canvas and other plugin settings](../../../../assets/shots/en/hub-settings.webp)

## Use

1. Change a setting.
2. The bottom shows "N unsaved changes"; click **Save**, or **Discard**.
3. A setting that differs from its default has **Reset to default** on its right; hover to see the default.

For settings marked **After restart**, restart DSH after saving.

## Settings

| Group | Setting | Default | Effect |
|---|---|---|---|
| Entry | Show in the sidebar | On | Adds a **Workflow** row to the DSH left sidebar, so workflows open outside a session too; see [Open from the sidebar](/dsh-workflow-lite/en/running/run/#open-from-the-sidebar). |
| Storage | Data folder | `~/.dsh/workflow-lite` | Where workflows, versions and instance records are kept. Takes effect after restart. |
| Canvas | Max steps per workflow | 400 steps | Beyond this the canvas stops auto-arranging and the workflow cannot run. |
| Canvas | Autosave delay | 400 ms | How long the canvas waits after you stop before writing to disk. |
| Model | Load the tool on demand | Off | When on, a session gets the workflow tool only after it loads one of the workflow guides, so it takes no context until then. When off, every session always carries it. Has no effect while **Guides for the model** is off. |
| Model | Model read limit | 256 KB | The most the model gets when it reads a workflow or run state; raise it if reading a very large workflow fails. |
| Model | Guides for the model | On | Registers four guides the model reads on demand: designing a workflow, recording run state, writing a canvas dashboard, adding triggers. Takes effect after restart. |
| Triggers | HTTP trigger listen address | This machine only (127.0.0.1) | Where [HTTP trigger](/dsh-workflow-lite/en/trigger/http/) requests are received: this machine only, all interfaces (0.0.0.0) or one interface address of this machine. Picking anything other than this machine asks for confirmation first: requests are plain HTTP, so use it only on a trusted network. |
| Triggers | HTTP trigger port | 3791 | Port for HTTP trigger addresses; only taken while an HTTP trigger is enabled. Changing it changes the addresses, so update the callers. |
| Triggers | Default shell | Automatic on Windows, System default elsewhere | Used by [scheduled checks](/dsh-workflow-lite/en/trigger/check/) and [watches](/dsh-workflow-lite/en/trigger/listen/) that follow the default. Windows picks the first available shell in this order, Git Bash, PowerShell 7, Windows PowerShell, then cmd. An installed shell can also be selected manually. |
| Triggers | Recent output kept | 300 lines | How many lines of output each trigger that runs a command keeps (20 to 5000); older lines are dropped, and lines over 2000 characters are cut. |
| Import and updates | Download mirror | Off | Downloads packages and source indexes from GitHub through a mirror: gh-proxy.com, gh-proxy.org, jsDelivr, or a custom prefix; when the mirror fails, the original address is tried once more. |

**Show in the sidebar** and **Load the tool on demand** can also be switched on the DSH **Plugins** page: open **Workflow Lite** and use the switches under **Workflow settings** in its details; each saves on click. Select **Workflow hub → Settings** there to open the rest.

![Workflow settings in the plugin details](../../../../assets/shots/en/plugin-detail.webp)

**Listening** at the bottom of the **Triggers** group shows whether HTTP triggers are being received right now and on which address; when the port cannot be opened (for example it is taken), the reason is shown there. After you change the listen address or port and save, it updates within a few seconds.

## Notes

- On Windows, restart DSH after installing a shell to refresh the automatic choice.
- Changing the **Data folder** does not move existing data; change it back to the original path to see it again.
- Number settings accept digits only; hover to see the allowed range. When you leave the field, a value out of range snaps to the nearest limit and an empty one goes back to the saved value. Clearing **Data folder** also goes back to the saved path.
- When the current DSH has no settings service, or its configuration does not allow editing here, the settings are read-only and the top of the page says why.

## Appearance

The canvas has four light and four dark color themes, following DSH's light and dark mode. The choice applies to the current device only and takes effect as soon as you click.

### Choose a theme

Open **Workflow hub** → **Settings** and choose a **Light theme** and a **Dark theme** under **Appearance** at the top; the one in use is marked **In use**.

![Appearance: eight color themes and the look of display cards](../../../../assets/shots/en/theme-picker.webp)

![The canvas in a light theme](../../../../assets/shots/en/canvas-light.webp)

| Light | Character |
|---|---|
| Daylight (default) | Light gray canvas, pure white cards, the clearest contrast. |
| Swiss | Neutral gray, square corners and hairlines, Helvetica type. |
| Mist | Cool white base with blue accents. |
| Sage | Warm white base with green accents. |

| Dark | Character |
|---|---|
| Slate (default) | Cool dark slate gray. |
| Ink | True black base with more vivid colors; saves power on OLED screens. |
| Ocean | A dark base with a hint of blue. |
| Umber | A dark base with warm brown and amber accents. |

### Displays on the canvas

**Displays on the canvas** sets the look of display cards for everything, **Soft cut-out** by default; a single card can pick another under **Canvas display**. The four looks are described in [Canvas display](/dsh-workflow-lite/en/display/overview/).

The interface language supports Chinese and English, following DSH's language setting.
