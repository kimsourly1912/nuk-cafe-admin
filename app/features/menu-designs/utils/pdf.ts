/**
 * A PDF of one page holding one picture (D346): the smallest file the format allows, written here
 * because a library for it would be larger than the editor.
 */
export interface PdfPicture {
  /** The picture, as JPEG. */
  jpeg: Uint8Array<ArrayBuffer>
  /** Its pixels. */
  width: number
  height: number
  widthMm: number
  heightMm: number
}

/** A PDF counts in points: 72 to the inch. */
const points = (mm: number) => (mm / 25.4 * 72).toFixed(2)

export function pdfOf(picture: PdfPicture): Uint8Array<ArrayBuffer> {
  const { jpeg, width, height } = picture
  const page = { width: points(picture.widthMm), height: points(picture.heightMm) }
  const encoder = new TextEncoder()
  const parts: Uint8Array<ArrayBuffer>[] = []
  const offsets: number[] = []
  let length = 0
  const write = (part: string | Uint8Array<ArrayBuffer>) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part
    parts.push(bytes)
    length += bytes.length
  }
  const object = (dictionary: string, stream?: Uint8Array<ArrayBuffer>) => {
    offsets.push(length)
    write(`${offsets.length} 0 obj\n${dictionary}`)
    if (stream) {
      write('\nstream\n')
      write(stream)
      write('\nendstream')
    }
    write('\nendobj\n')
  }

  const draw = encoder.encode(`q ${page.width} 0 0 ${page.height} 0 0 cm /P Do Q`)
  write('%PDF-1.4\n')
  object('<</Type/Catalog/Pages 2 0 R>>')
  object('<</Type/Pages/Kids[3 0 R]/Count 1>>')
  object(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${page.width} ${page.height}]/Resources<</XObject<</P 4 0 R>>>>/Contents 5 0 R>>`)
  object(`<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>`, jpeg)
  object(`<</Length ${draw.length}>>`, draw)

  const table = length
  write(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`)
  write(`trailer\n<</Size ${offsets.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`)

  const file = new Uint8Array(length)
  let at = 0
  for (const part of parts) {
    file.set(part, at)
    at += part.length
  }
  return file
}
