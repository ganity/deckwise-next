# Source parity: models, files and permission requests

Verified on 2026-11-10 against `../deckwise-desktop-worktrees/courseware-par-A`. All implementation changes are inside `deckwise-next`; the source worktree was read-only. This directory is not a Git repository, so no commit was created. Existing source-worktree changes were not touched.

## What changed

### Model settings

Reference: `ProviderSetupDialog.tsx`, `ModelConfigPage.tsx`, `ModelSelectionPanes.tsx`, `useProviderModels.ts`, `styles/model-config.css`.

- Replaced the single-model generic form with a 1040 × 720 bounded native dialog: compact credentials, header actions, available/chosen model panes, independent searches and scrolling. Inset tray colors, rounded corners and dark/light presentation follow the source. Manual model entry lives in the chosen pane. Narrow windows stack the panes.
- Reused original service presets and binding constructors via `scripts/copy-composer-foundation.mjs`; provenance remains in `native/origin/composer-source.json`. Unsupported wire protocols are not offered as new configurations.
- Added select/remove filtered models, manual IDs, aliases, context/output limits, image capability overrides, supported/default thinking levels, first/default model ordering and custom headers.
- Added provider enable/disable, copy without credentials, and global default selection from ready providers. Managed/plugin/OAuth rows do not enter the generic credential editor.
- Editing preserves provider identity/authentication, secrets when blank, unedited binding metadata, and configured models omitted by discovery. New services become the global default; editing its first model synchronizes that default. If creation succeeds but the default write fails, retry updates the returned provider instead of creating another one.
- `providers.listModels` previously returned only the core cache. The HTTP adapter now uses the original `model-discovery.ts` for live discovery, preserves cached/configured rows on failure, and reports the error. An edited endpoint never receives a saved key without an explicit new key. Only the still-current saved endpoint can update its cache.
- Fixed Google configurations incorrectly falling through to OpenAI Completions: the existing Pi Google adapter now handles them. Local HTTP tests verify the Google URL, API-key header and omitted thinking controls. Binding thinking levels also inform the runtime's reasoning capability.

Files: `native/ProviderSettings.tsx`, `native/provider-config.ts`, `native/Settings.tsx`, `backend/provider-models.mjs`, `backend/models.mjs`, `backend/server.mjs`. Shared `Action.text` separates concise visual captions from unique accessible action names.

### Workspace files

Reference: `components/workpanel/FilesTab.tsx`.

- Replaced destructive directory navigation with an expandable tree; child directories stay under their parents and other files remain visible. Added selected-row treatment and original folder/file icons.
- Markdown opens as rendered content using the existing file-preview component, with source/preview switching. HTML routes through the existing guarded preview path. PDF/Office keep the existing attachment-preview flow.
- Per-directory and per-file request generations reject stale results. An old slow file read cannot replace a newer selected file or edited content.
- Saving is single-flight; leaving waits for it. Editing is disabled during the write, and a post-save external change does not silently clear the local dirty state. Read-only sessions do not offer file creation or saving; unsupported editable extensions remain read-only.
- Existing dirty-file confirmation and hash conflict protection remain in place.

Files: `native/Files.tsx`, `native/Workbench.tsx`.

### Permissions

Reference: `components/PermissionCard.tsx`, `lib/pending-permissions.ts`.

- Display the oldest request with the remaining queue count, Host-reported risk, full scrollable arguments, workspace and countdown; no longer stack every approval card or truncate arguments at 1600 characters.
- Key cards by request ID, retaining in-flight resolution across polling. A successful click stays disabled until the pending request disappears.
- Enforce the original 120-second policy in the backend even with no UI. Expiration rejects the tool, clears the timer/request, and cannot be converted into a session grant by a late approval. Stop/close cancels pending timers too.

Files: `native/PermissionCard.tsx`, `NativeChat.tsx`, `backend/permissions.mjs`.

## Verification

No paid model/media calls or user project writes. Host tests use temporary directories, actual copied Host Core/SQLite and local HTTP endpoints. Native tests run real GTK with explicit mocked HTTP; they do not prove live account availability.

| Check | Result | Artifact in `.tools/results/` |
| --- | --- | --- |
| Full backend business suite | 102 passed | `deep-parity-business.log` |
| Host/workflow suite (`npm test`) | 7 passed | `deep-parity-host.log` |
| Model/permission + composer focused suite | 18 passed (overlaps backend suite) | `deep-parity-backend.log` |
| Native model/permission/tree parity | 4 passed | `deep-parity-native.xml` |
| Native file preview/save/read-only/conflict | 3 passed | `deep-parity-files.xml` |
| Native provider preset/partial-save retry | 1 passed | `deep-parity-provider-retry.xml` |
| Existing interaction regression | 14 passed | `deep-parity-interaction.xml` |
| File leave regression after final safety change | 1 passed (overlaps interaction suite) | `deep-parity-file-leave.xml` |
| Existing queue regression | 19 passed | `deep-parity-queue.xml` |
| Typecheck and native build | passed | `deep-parity-build.log` |
| Runtime verification | 519 files, 82 confined links, 3016 Office assets | `deep-parity-runtime.log` |
| Frozen renderer integrity | 1119 copies and 809 confined links | `deep-parity-renderer.log` |

Native screenshots were inspected: `deep-parity-provider-dark.png`, `deep-parity-provider-light.png`, `deep-parity-permission.png`, `deep-parity-file-tree.png`, `deep-parity-files-readonly.png`. The existing reference screenshot `renderer/provider-setup.png` was inspected alongside the current source/CSS. These are not identical-state pixel-diff evidence.

Runtime inventory initially failed because the existing scene-preview JS/CSS outputs were not in its manifest. Rebuilt with `scripts/build-scene-preview.mjs` and added only those two hashes. All other recorded runtime file hashes were unchanged. `model-discovery.ts` already matched the recorded original hash.

## Remaining differences (not claimed complete)

- Model setup does not yet provide the original OAuth login/account manager, catalog-wide metadata enrichment/refresh, credential connection test, imported configuration formats, or the complete document-capability controls. Live discovery is explicit on demand and on opening an existing provider, not the source's 600 ms input debounce.
- Full source visual fidelity still requires same-state screenshots and platform testing; provider row density, native select controls, tool-detail syntax rendering and some keyboard/focus behavior differ.
- Files retain the existing bounded previews and write-extension allowlist; SQL/professional viewers and full SVG editing are not ported. Cross-process writes after the local check can still occur; no filesystem lock was introduced.
- Permission details show formatted JSON rather than all original specialized tool blocks; subagent-origin labels are unavailable in the current projection. Expiration begins at the backend request, not when the UI first sees it.
- The source has further unported courseware changes: plain-PPT project preview/auto-open, new teaching-question overlay, assessment speech animation and player timeline behavior. `verify:renderer-local` reports 26 changed and 9 new source files while confirming the frozen local snapshot is intact. They were deliberately not bulk-copied into a different runtime without lifecycle/contract validation.
- Team publishing/online editing, the complete classroom player, full plugin compatibility, translations and cross-platform packaging remain outside this verified increment. Existing NSH props-destructuring warnings remain in untouched components.

The result is a substantial functional/native-UI increment, not a claim that all 45 entry points are now equivalent to the source application.
