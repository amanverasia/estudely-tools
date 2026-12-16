# Read QR code and barcodes (`#/read-qr`)

Select one image and choose **Run**, or choose **Start camera** and hold one code in view. A successful camera scan stops the video, replaces the selection with the matching frame (`camera.png`) in tab memory and shows the result automatically. The result identifies the symbology separately from the plain text. The `.txt` download contains just the value, including any leading zeros. Check it before copying or sharing: it can contain private information, including Wi-Fi credentials.

## Privacy review

- The app uses one document for all hash routes. `Permissions-Policy: camera=(self)` lets this origin **ask** for camera access; it cannot grant browser or OS permission. `microphone=()`, `geolocation=()` and `interest-cohort=()` stay in force. CSP still disallows framing and restricts connections to the site. No new server, external script, model, network destination or storage permission is needed.
- Only **Start camera** calls `getUserMedia`, with video and `audio: false`. No device enumeration, audio, recording or automatic restart. Opening the reader, reading a file or granting permission on a previous visit does not start capture. Other tools’ file-picker capture is separate.
- The preview uses a muted inline video with a `MediaStream` source. The app samples frames locally. It stops every track on recognition, **Stop camera** or Escape, timeout, error, changing the selection, **Clear**, hiding the tab, page exit or leaving the tool. A permission prompt belongs to the browser; if it resolves after cancellation, the app immediately stops the returned tracks. Returning to the tab requires a fresh action.
- Only the matching still becomes a selected file. **Clear** or leaving the tool drops the task, decoded result and download link. The browser decides when to reclaim memory. The app puts no frame, name or decoded value in a request, route, log, error or persistent storage. An offline copy stores app assets only. Copy, download, share and handoff need separate actions.
- Decoded URLs, markup, contact data, payment strings and network settings stay inert. The app never opens a link, initiates a payment or joins a network. Decoder and device errors use fixed messages.

## Formats and limits

- Bundled decoders: QR code (jsQR, readable text), EAN-13, EAN-8 and UPC-A. The retail reader checks the start, centre and end guards, digit patterns, parity and check digit. A leading-zero EAN-13 is the same symbol as UPC-A and is reported as the 12-digit UPC-A.
- A browser’s optional `BarcodeDetector` can add Aztec, Codabar, Code 39, Code 93, Code 128, Data Matrix, ITF, PDF417 and UPC-E. The tool lists the extra formats reported by the current browser. Device and browser availability varies.
- Keep the full code and blank margins visible. For retail barcodes, hold the bars upright or horizontal. A sharp, well-lit close-up works best. Tilt, glare, blur, fine bars, tiny codes and multiple codes can cause misses or incorrect results. The reader returns one result. Selected images use the browser’s image decoder. Scanning limits the longest side to 2,048 pixels for files and 960 pixels for camera frames.
- Camera access requires a secure context and a working camera. If access is denied or unavailable, select an image instead. A scan without a match stops after 20 seconds. Native permission prompts, camera focus, orientation and the camera-use indicator still need physical-device checks.

`src/utilities/{barcode,scanner,qr}.test.ts` cover synthetic symbols, the optional native API, capture lifetimes and QR round trips. `e2e/scanner.spec.ts` exercises selected images, mocked video, keyboard controls, a 320 px viewport and the privacy boundary. `e2e/headers.spec.ts` pins the served permission policy.
