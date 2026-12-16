# Compare folders and trim audio

## Compare folders · `#/compare-folders`

Pick **Original** and **Revised** separately. Run compares only the files exposed by the two local directory pickers. The tool has no write or sync operation. If `webkitdirectory` is unavailable, or the browser supplies files without relative paths, the page explains the limitation. An ordinary multi-file selection cannot reconstruct a tree. Empty directories are invisible, and each side needs at least one file. The operating system or picker can omit hidden or inaccessible files.

The comparison drops one top-level folder name from each side and pairs the remaining paths exactly, including case and Unicode spelling. Identical leaf names under different parents stay separate. Duplicate full paths on one side, mixed roots and malformed paths stop that selection. Renaming or moving a file appears as one removal and one addition.

| At a relative path | Verify contents (default) | Quick check |
| --- | --- | --- |
| Only in Revised / Original | Added / Removed | Added / Removed |
| Different byte counts | Modified | Modified |
| Equal byte counts | Verified match if all bytes agree, otherwise Modified | Same size (unverified) |

The two sides show exact byte counts and browser-reported UTC modification times. Dates alone do not change a match. Filter the results by change or a case-insensitive path substring; the view renders 25 entries per page. **`folder-comparison.json` always covers the whole comparison**, including relative paths, statuses, sizes and dates, with `null` for an absent side. The report omits the two picker roots and all file contents. Paths are JSON values, with markup and directional controls escaped in the report source. The review uses text nodes.

Limits per side: 5,000 files, 4,096 UTF-16 code units per picker path and 1,048,576 total path units. Verification budgets 512 MiB per side across equal-size pairs before reading. It reads a pair of 1 MiB slices at a time, stops on the first mismatch in each pair and checks cancellation between slices. Quick check reads no file contents. Both modes yield during long metadata passes. Cancel discards the run, including any late reads. Replacing a picker invalidates the report. Clear or leaving the tool drops both sets of file references.

## Trim audio · `#/trim-audio`

Select one short recording. The tool checks its duration and channels before decoding it locally. Enter decimal start and end seconds, or seek and use **Set start here** / **Set end here**. The start is included; the end is excluded. Both snap to the nearest decoded frame. The slider covers only the selection. Play starts at the cursor, or at the start after reaching the end. Pause, seek, edit or reset the range as needed. **Run exports the whole selection**, independently of the cursor.

### Before decoding

The encoded file limit is 16 MiB. The time limit is 120 seconds and the channel limit is two. Preflight uses the file contents rather than the extension to identify the format. If it cannot establish a duration and channel count, it asks for a short PCM WAV instead of attempting a full decode.

| Input | Local checks |
| --- | --- |
| RIFF/WAVE | Inspect the first 4 KiB and skip over payloads by chunk size, reading at most 48 additional bytes per chunk, with a 128-chunk limit. Use data size, validated frame alignment and sample rate rather than the reported average byte rate. Accept a single PCM or IEEE float data chunk, including standard extensible subtypes. |
| MP3 / raw AAC | Count MPEG Layer III or ADTS frames, skipping an initial ID3 tag. The 16,384-frame scan limit includes variable-bitrate streams. |
| FLAC / Ogg | Read FLAC STREAMINFO, or the channel count and final granule of one Vorbis or Opus stream. Account for Opus pre-skip. Bound Ogg inspection to 16,384 pages and 65,536 segments. |
| M4A / audio WebM | Check one self-contained MP4 audio track or one WebM audio track, with a 512-box/element inspection budget. Both `.weba` and `.webm` reach this check even when the picker reports a generic type. Video tracks are refused. Read track timing and channel information without decoding packets. |

Compressed input inspection reuses the size-limited buffer passed to Web Audio. All timing and channel checks read file bytes directly. WebKit can turn even a `Blob` assigned to `srcObject` into a media URL that violates the page CSP, so the tool never opens a media element. Unrecognised, malformed, unsupported multi-track or unmeasurable recordings can be refused even if another player can open them.

### Format and resource decisions

- **Decode:** read uncompressed WAV samples into an `AudioBuffer`, deinterleaving channels, clipping values to the playback range and replacing non-finite floats with silence. An offline audio graph resamples to 48 kHz when needed. Compressed input (and older browsers without the `AudioBuffer` constructor) uses `OfflineAudioContext.decodeAudioData` at 48 kHz. The decoded frame and channel counts are checked again. Native codec availability depends on the browser and OS. Unsupported, empty and unreadable files receive a fixed message. There is no remote fallback.
- **Preview:** Play opens an `AudioContext` on user action. A buffer source receives the selected offset and remaining duration in a single `start` call. The audio clock enforces the end even when the visual cursor stops repainting. No media URL, microphone or media-element fetch is needed. Edits and export stop playback. Replacement, Clear and route disposal disconnect the source, stop animation and close the playback context.
- **Export:** `trimmed.wav` contains a 44-byte RIFF header and interleaved little-endian signed 16-bit PCM at 48 kHz with the decoded channel count. Conversion can resample, round and clip samples. Compressed inputs can have codec delay or padding. The result omits tags and artwork and may be larger than the source.
- **Licensing and size:** the browser supplies its own codecs. The WAV writer is local project code. No new codec binaries, libraries, licence notices, permissions or external assets are required for this path. This does not establish redistribution rights for a future bundled codec.
- **Memory:** a 30-minute 8 kHz 8-bit mono WAV fits in 16 MiB but would expand to about 330 MiB of 48 kHz float32 audio. Its conventional header stops the job after the first 4 KiB. WAV resampling temporarily holds the original-rate float32 samples (at most four times the PCM byte count) alongside the 48 kHz result. At 48 kHz, two minutes of stereo is 46,080,000 bytes of retained float32 samples and at most 23,040,044 bytes of WAV. The writer works in 131,072-frame blocks (at most 512 KiB of mutable PCM). These are buffer calculations, not a browser memory ceiling. Container metadata can misstate decoded size. Decoder scratch space, copies, device buffers and peak memory are unmeasured.
- **Cancellation:** Cancel decoding stops waiting and discards late replies. WAV conversion and export yield between blocks. Whole-file reads and native Web Audio operations cannot be forcibly interrupted; a retry or replacement normally waits for the pending operation to settle. A stalled `decodeAudioData` call times out after 30 seconds. The direct WAV path remains available, but another native decode waits for the abandoned one to return or a reload. No cancelled operation publishes a partial download.

## Verification and follow-ups

`src/utilities/folders*.test.ts` and `media*.test.ts` cover the comparison engine, picker and review states, frame arithmetic, PCM output, playback scheduling, resource cleanup, unsupported inputs and cancellation. `media-preflight.test.ts` uses generated WAVs, compressed frame and container metadata, and a stalled decoder to check early rejection, timeout and recovery. `e2e/folders-media.spec.ts` exercises the routes, synthetic downloads, narrow layouts and privacy checks. Chromium gets synthetic directories on disk; other engines get equivalent `File` objects at the picker boundary. Audio checks include the long low-rate and multichannel WAV regressions, 8 kHz stereo resampling, an MPEG preflight under the page CSP and a generated PCM WAV for observing playback and inspecting the saved samples. Automation cannot establish audible quality, physical picker behaviour or mobile memory headroom.

Before expanding media tools:

1. Check playback, interruption, cancellation, memory and saving on physical phones. Exercise actual codec/container combinations per browser. Add gain, fades, normalisation and joins against the same frame boundaries with clipping feedback and a combined decoded-memory budget. Evaluate pitch/tempo processing separately. Recording requires a separate permission and capture-lifecycle review.
2. For video edits, measure native decode **and** encode availability, demux/mux correctness, keyframe behaviour and audio sync. Review codec patents and redistribution licences for any fallback; keep assets lazy, same-origin and within the static-hosting limits. Bound decoded pixels, duration and buffers before exposing large edits.
3. For GIFs, validate transparency, disposal, timing, looping and palette quality on synthetic frame sequences. Bound total frame pixels and output size; release frames incrementally and cancel between frames.
4. Start subtitles with local SRT/VTT cue parsing, escaping and timestamp round-trips. Then test offset editing, overlap checks and synchronised seeking without interpreting cue text as HTML. Automatic transcription needs its own on-device model and licence assessment.
