# Design decisions

## Local processing

Files, settings and intermediate results live in the current tab. Mixing photos and PDFs or passing a result to another tool does not require a server. Clipboard, camera and sharing actions are explicit. Camera access is limited to this origin; the microphone is disabled. See [privacy and test coverage](PRIVACY.md).

## Static hosting

Hash routes keep every tool addressable from a single HTML file. The build targets Workers Static Assets with no server-side script, bindings or paid services. The asset checker enforces the free-tier size and file limits. Engines, fonts, language data and the optional [background model](features/background.md) are served from the app’s own origin.

## Interface

The first of [eight design concepts](designs.html) combines file selection, paste, search and Quick picks on Home. All tools use the same controls and theme. The theme is remembered across visits. The interface language, recent tools and [workspace](features/workspace.md) last only for this tab.

## Processing quality

Compression shows the actual byte counts and offers the original if the result is no smaller. OCR recognises one language per run and allows review before saving a searchable copy. The interface language does not choose the OCR language. [Tool limits](TOOLS.md) explain fidelity, resource and format trade-offs.

## Offline copy

Registration requires a visitor action. The [offline copy](features/offline.md) contains only selected app assets and their inventory. The full copy includes English, Hindi and Gujarati OCR. Background removal is a separate choice. A failed update leaves the previous complete copy usable.

## Dependencies

Check licences and redistribution rights before adding dependencies, models or fonts. Preserve third-party notices and use permissively licensed components. The PDF asset step excludes Liberation Sans from the deployed files; the test fixture generator can still read it from the installed dependency.
