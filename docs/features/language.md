# Interface language and tool discovery

Choose **English**, **हिन्दी** or **ગુજરાતી** in the header. The picker shows a short label on small screens. Use Enter or Space to open it, arrow keys to move, Enter to choose and Escape to dismiss. The choice lasts across tool changes in this tab. Reloading starts in English.

Both the directory and the Tools menu (Ctrl/⌘ + K) search all three languages, regardless of the interface language. Try `pdf jodo`, `फोटो ५० KB`, `સહી ૧૦–૨૦ કેબી`, `फोटो से PDF` or `PDF માંથી ફોટો`. The last two search in opposite directions. The search index normalizes script variants, common transliterations and numbers. For a [size request](taskSearch.md), only **Use these settings** applies the proposed limits. Opening an ordinary result uses the tool’s defaults.

Changing the language updates the current interface in place. It keeps the selected files, form values, work in progress and result links. It does not change OCR language, recognize another language, translate documents or change downloaded files. OCR can be wrong; check the recognized text. UI counts may use Indic digits. Numeric fields and file formats keep their own input rules. Browser-owned prompts, generated reports and untranslated interface messages can remain in English.

## Implementation and checks

- `src/i18n/language.ts` owns the picker and document language. Dictionaries ship with the app. There is no language request, URL parameter or storage key.
- `directory.ts` pairs English catalog titles with Hindi and Gujarati titles, descriptions and optional keywords. Add an entry when a tool is added or renamed. `src/tools/search.ts` builds the shared local index.
- `translate.ts` handles exact English UI strings, including punctuation and spaces. `dynamic.ts` handles known message shapes and numeric captures. Missing entries fall back to English. Use `translate()` for native confirmation text.
- `view.ts` observes direct UI text and selected attributes, keeping English sources in weak maps. Keep names and derived text separate from labels, for example `h('bdi', {}, name)`. Use `translate="no"` for data regions or independently localized components. Never pass input values or file contents to the translator or read a translated caption as application state.
- `src/i18n/*.test.ts` checks catalog coverage, ranking, direction, UI updates and data boundaries. `e2e/language.spec.ts` covers keyboard and narrow-screen use, both finders, reload, OCR independence, validation, result preservation and privacy.
