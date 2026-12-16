# Signature shadow removal

In **Signature resizer** (`#/signature`) or the **Signature · JPEG** section of **Exam application kit** (`#/exam-pack`), select a photograph of the handwriting. In the kit, the second image is the signature.

- Set the required pixel dimensions and KB range. The whole image fits on white without stretching. The defaults are 300 × 100 px and 10–20 KB.
- Compare **Before** with the JPEG preview. **Shadow removal** starts at 90%. Increase it to lighten uneven paper, or reduce it if delicate lines fade. Uncheck **Whiten pale paper behind the signature** or set the slider to 0% to skip correction.
- **Reset cleanup** restores 90% and turns correction on. Replacing or removing the signature also resets cleanup. Adding a certificate keeps the current setting.
- Check the final byte count and pen strokes before saving `signature.jpg` or the kit ZIP. Resizing and JPEG compression can affect fine lines. The requested size range may be out of reach.

The comparison uses the same fitted pixels as the output. A small colour grid estimates the paper behind narrow marks, excluding the white margins. The correction lightens the original pixels and tapers off on dark or strongly coloured ink. It does not trace or redraw handwriting. Heavy shadows, texture and broad marks can make the estimate less reliable.

Processing stays in the tab. The fitted thumbnail is released on replacement, Clear or leaving the tool. The JPEG preview and export use the same size-targeting encoder.
