import { Canvas } from '@napi-rs/canvas'
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { extractImages } from './document-tools'
import { inspectPdf, selectPages, splitPdf } from './pdf-ops'
import { safetyNotices } from './safety-notices'

const N = PDFName.of
function jpeg(colour: string) {
  const canvas = new Canvas(8, 8)
  const g = canvas.getContext('2d')
  g.fillStyle = colour
  g.fillRect(0, 0, 8, 8)
  return new Uint8Array(canvas.encodeSync('jpeg'))
}
const red = jpeg('#ff0000'), green = jpeg('#00ff00'), blue = jpeg('#0000ff')

async function sharedImages() {
  const doc = await PDFDocument.create()
  const ctx = doc.context
  const objects = ctx.obj({ Red: (await doc.embedJpg(red)).ref, Green: (await doc.embedJpg(green)).ref })
  const resources = ctx.register(ctx.obj({ XObject: ctx.register(objects) }))
  const add = (commands: string) => {
    const page = doc.addPage([100, 100])
    page.node.set(PDFName.Resources, resources)
    page.node.set(PDFName.Contents, ctx.register(ctx.flateStream(`q 100 0 0 100 0 0 cm ${commands} Q\n`)))
    return page
  }
  const first = add('/Red Do'), second = add('/Green Do')
  return { doc, ctx, objects, resources, add, first, second }
}

// Check the actual streams as well as the app's extractable image list. A
// dangling stream would not show in the latter but would still ship in the PDF.
async function expectImages(bytes: Uint8Array, expected: Uint8Array[]) {
  const doc = await PDFDocument.load(bytes)
  const streams = doc.context.enumerateIndirectObjects().flatMap(([, obj]) =>
    obj instanceof PDFRawStream && obj.dict.lookup(N('Subtype')) === N('Image') ? [obj.contents] : [])
  const files = (await extractImages(bytes)).files.map(f => f.bytes)
  for (const images of [streams, files]) {
    expect(images).toHaveLength(expected.length)
    expect(images).toEqual(expect.arrayContaining(expected))
  }
}

describe('shared resources in page copies', () => {
  it('extract/delete omit the JPEG used only by the discarded page', async () => {
    const { doc } = await sharedImages()
    const input = await doc.save()
    await expectImages(input, [red, green])
    await expectImages(await selectPages(input, [0]), [red])
    await expectImages(await selectPages(input, [1]), [green])
  })

  it('keeps a JPEG used by both pages, unions retained uses and restores resources between split groups', async () => {
    const { doc, ctx, objects, second, add } = await sharedImages()
    second.node.set(PDFName.Contents, ctx.register(ctx.stream('/Red Do /Green Do\n')))
    objects.set(N('Blue'), (await doc.embedJpg(blue)).ref)
    add('/Blue Do')
    const parts = await splitPdf(await doc.save(), [[0], [1], [2, 0], [2]])
    await expectImages(parts[0]!, [red])
    await expectImages(parts[1]!, [red, green])
    await expectImages(parts[2]!, [red, blue])
    await expectImages(parts[3]!, [blue])
  })

  it('resolves inherited resources and escaped names spanning two streams', async () => {
    const { doc, ctx, resources, first } = await sharedImages()
    doc.catalog.Pages().set(PDFName.Resources, resources)
    for (const page of doc.getPages()) page.node.delete(PDFName.Resources)
    first.node.set(PDFName.Contents, ctx.obj([
      ctx.register(ctx.flateStream('q /R#')), ctx.register(ctx.stream('65d\0Do Q\n')),
    ]))
    await expectImages(await selectPages(await doc.save(), [0]), [red])
  })

  it('preserves nested form and annotation appearance uses of the same resource dictionary', async () => {
    const { doc, ctx, resources, objects, first, second } = await sharedImages()
    const form = (commands: string) => ctx.register(ctx.flateStream(commands, {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Resources: resources,
    }))
    objects.set(N('Inner'), form('/Red Do'))
    objects.set(N('Outer'), form('/Inner Do'))
    objects.set(N('Blue'), (await doc.embedJpg(blue)).ref)
    first.node.set(PDFName.Contents, ctx.register(ctx.stream('/Outer Do')))
    first.node.set(PDFName.Annots, ctx.obj([ctx.register(ctx.obj({
      Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 20, 20], AS: 'On', AP: { N: { On: form('/Green Do') } },
    }))]))
    second.node.set(PDFName.Contents, ctx.register(ctx.stream('/Blue Do')))
    const output = await selectPages(await doc.save(), [0])
    await expectImages(output, [red, green])
    const page = (await PDFDocument.load(output)).getPage(0)
    const kept = page.node.Resources()!.lookup(PDFName.XObject, PDFDict)
    expect(kept.keys().map(k => k.decodeText()).sort()).toEqual(['Green', 'Inner', 'Outer', 'Red'])
  })

  it('retains uncertain resources and explains the limitation before selection', async () => {
    const { doc, ctx, first } = await sharedImages()
    const hex = Buffer.from('/Red Do\n').toString('hex')
    first.node.set(PDFName.Contents, ctx.register(ctx.stream(`${hex}>`, { Filter: 'ASCIIHexDecode' })))
    const input = await doc.save()
    const safety = await inspectPdf(input)
    for (const tool of ['extract', 'delete'] as const) {
      expect(safetyNotices(tool, [{ name: 'shared.pdf', safety }]).join(' ')).toMatch(/Shared images can remain.*sensitive content/)
    }
    await expectImages(await selectPages(input, [0]), [red, green])
  })
})
