import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFObject,
  PDFString,
} from 'pdf-lib';

export const pdfFormatVersion = 2;
export async function normalizePdf(bytes: Uint8Array, title: string, contentHash: string) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const fixedDate = new Date('2000-01-01T00:00:00.000Z');
  pdf.setCreationDate(fixedDate);
  pdf.setModificationDate(fixedDate);
  pdf.setProducer('Document Studio');
  pdf.setCreator('Document Studio');
  pdf.setTitle(title);
  const digest = PDFHexString.of(contentHash.slice(0, 32));
  pdf.context.trailerInfo.ID = pdf.context.obj([digest, digest]);
  pdf.catalog.delete(PDFName.of('Metadata'));

  // Chromium's accessibility node IDs depend on image decode order. Normalize
  // their definitions and references together, keeping the tagged table tree.
  const ids = new Set<string>();
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const id = object.get(PDFName.of('ID'));
    if (
      (id instanceof PDFString || id instanceof PDFHexString) &&
      /^node\d+$/.test(id.decodeText())
    )
      ids.add(id.decodeText());
  }
  const canonical = new Map(
    [...ids].sort().map((id, index) => [id, `node${String(index + 1).padStart(8, '0')}`]),
  );
  const rewrite = (object: PDFObject, strings = false): PDFObject => {
    if (strings && (object instanceof PDFString || object instanceof PDFHexString)) {
      const id = canonical.get(object.decodeText());
      return id ? PDFString.of(id) : object;
    }
    if (object instanceof PDFArray) {
      for (let i = 0; i < object.size(); i++) object.set(i, rewrite(object.get(i), strings));
    } else if (object instanceof PDFDict) {
      for (const [key, value] of object.entries())
        object.set(
          key,
          rewrite(value, ['ID', 'Headers', 'Names', 'Limits'].includes(key.decodeText())),
        );
    }
    return object;
  };
  for (const [, object] of pdf.context.enumerateIndirectObjects()) rewrite(object);
  return pdf.save({ useObjectStreams: false });
}
