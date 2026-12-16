// tesseract.js ships a prebuilt ES module next to its CommonJS entry; it has the
// same API (default export = the Tesseract namespace). See ocr-engine.ts.
declare module 'tesseract.js/dist/tesseract.esm.min.js' {
  const Tesseract: typeof import('tesseract.js')
  export default Tesseract
}
