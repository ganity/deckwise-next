---
name: ppt-import
description: Enrich an imported PPTX with missing teaching while preserving its pages and existing narration.
---

Keep the imported PPTX as the document source. Use the Host's import report and logical page mapping; surface unsupported content and diagnostics without claiming full fidelity. Age, grade and subject tune teaching policy and do not change this task into topic-based generation.

Keep the source's native animation order and timing. Reuse a matching effect when binding a teaching cue. Add a new entrance, emphasis or exit only when the approved lesson calls for it and the saved page has an identified target.

Before an Office binding exists, read `courseware_workflow_get`, collect missing requirements in the main Chat and save confirmed teaching settings before source attachment. Use the main Chat's authorized file picker for selection; an already imported source can be opened from the main Chat. Use `courseware_page_teaching_get` to inspect the saved courseware without opening Office. Native selection edits still require a fresh editor binding. File/shell tools and local converters are not an alternative import or editing path.

When enriching an imported PPTX, generate new narration for pages without saved teaching. Use the slide, its notes and any lesson plan as reference. Write separate spoken blocks for distinct explanations, examples and learner turns instead of copying each page's notes as one action. Respect the narration source the user already chose. Use verbatim notes or `courseware_narration_import` only when the user explicitly asks to adopt that source as the spoken script. Preserve existing saved speech unless the user requests a rewrite. Preserve page teaching locks and bind direct narration saves to the source and teaching revisions.

Once the PPTX is imported, use the shared teaching workflow in `deckwise/ppt-edit` for narration, final scripts, plan activities, audio and synchronized effects. User-supplied inline activity requirements work without a lesson-plan attachment. Use its Office editing workflow only for changing slide content. Generate previews from a fixed current snapshot through the Host conversion route. Saving does not continuously rebuild previews. Do not regenerate the imported deck from a title or restore old SVG intermediates over it.

## Saved-page narration

For writing missing narration, read the target page with `courseware_page_teaching_get`, then submit Pi-authored final words with `courseware_page_teaching_edit(kind:draft)`. Use the returned pageToken. In the same draft include attention {type, objectIds, animation?} on each segment needing focus. TTS automatically times these effects. No editor binding, visible preview or manual navigation is required. Process only missing pages and never submit concurrent changes to the same page. Continue without user confirmation between pages, preserving successful pages. If a page write fails, reread that page before retrying and do not replace existing speech without an explicit user request. Never ask for candidate review or adoption.


For a complete teaching course, follow `deckwise/ppt-edit`'s final content check:
call `courseware_content_review()` after media is ready and
require `contentReview.ready:true` as well as saved completion. A correct answer
does not establish a correct analysis. Preserve original images, scripts and
successful audio when repairing; report protected or unresolved content.
