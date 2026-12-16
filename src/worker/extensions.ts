// Keep the browser client’s argument and result types tied to the worker implementations.
// Only the explicitly exported operations can be dispatched by the worker.
export {
  organisePages, cropPages, resizePages, nUpPdf, bookletPdf, interleavePdf,
  readBookmarks, splitByBookmarks, findBlankPages, removeBlankPages,
} from '../lib/page-workspace'
export { applyEditor, imageWatermark } from '../lib/editor-ops'
export { inspectDocument, readMetadata, editMetadata, readFormFields, fillForm, flattenForms, extractImages, extractAttachments } from '../lib/document-tools'
export { rebuildWithPageImages } from '../lib/pdf-replace-pages'
export { processScan } from '../lib/scan-pixels'
export { readEditableBookmarks, writeBookmarks } from '../lib/bookmark-editor'
export { splitBySize, splitSpreads, contactSheet } from '../lib/print-tools'
