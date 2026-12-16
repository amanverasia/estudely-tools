import createModule from '@neslinesli93/qpdf-wasm'
import { instantiateQpdf } from '../lib/qpdf-types'
import type { QpdfFactory, QpdfModule } from '../lib/qpdf-types'

// Under Node the package finds its own qpdf.wasm next to qpdf.js.
export const nodeQpdfFactory: QpdfFactory = ({ printErr }) =>
  instantiateQpdf(createModule as unknown as (o: object) => Promise<QpdfModule>, {}, printErr)
