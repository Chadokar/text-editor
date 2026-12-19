import { createHash } from 'node:crypto';
import { getDocument, OPS, Util } from 'pdfjs-dist/legacy/build/pdf.mjs';

export type ImagePlacement = { page: number; box: number[]; width: number; height: number };
export type PdfReport = {
  pages: number;
  text: string[];
  images: ImagePlacement[];
  operators: string[];
  raster: string[];
};
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
export async function inspectPdf(
  bytes: Uint8Array,
  options: { expectedImages?: number; expectedText?: string[]; raster?: boolean } = {},
): Promise<PdfReport> {
  const pdf = await getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    isEvalSupported: false,
  }).promise;
  const report: PdfReport = {
    pages: pdf.numPages,
    text: [],
    images: [],
    operators: [],
    raster: [],
  };
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n),
        viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent(),
        operators = await page.getOperatorList();
      const texts = content.items.filter(
        (item): item is import('pdfjs-dist/types/src/display/api').TextItem => 'str' in item,
      );
      report.text.push(texts.map((item) => item.str + (item.hasEOL ? '\n' : '')).join(''));
      let matrix = [1, 0, 0, 1, 0, 0];
      const stack: number[][] = [];
      const pageImages: ImagePlacement[] = [];
      for (let i = 0; i < operators.fnArray.length; i++) {
        const op = operators.fnArray[i],
          args = operators.argsArray[i];
        if (op === OPS.save) stack.push([...matrix]);
        else if (op === OPS.restore) matrix = stack.pop() ?? [1, 0, 0, 1, 0, 0];
        else if (op === OPS.transform) matrix = Util.transform(matrix, args);
        else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) {
          const points = [
            [0, 0],
            [0, 1],
            [1, 0],
            [1, 1],
          ].map((p) => Util.applyTransform(p, matrix));
          const xs = points.map((p) => p[0]),
            ys = points.map((p) => p[1]);
          const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
          if (
            box[0] < -1 ||
            box[1] < -1 ||
            box[2] > viewport.width + 1 ||
            box[3] > viewport.height + 1
          )
            throw new Error(`Image exceeds the page box on page ${n}: ${box.join(', ')}`);
          pageImages.push({
            page: n,
            box: box.map((v) => Math.round(v * 1000) / 1000),
            width: op === OPS.paintImageXObject ? args[1] : args[0].width,
            height: op === OPS.paintImageXObject ? args[2] : args[0].height,
          });
        }
      }
      report.images.push(...pageImages);
      const bodyText = texts.filter(
        (item) =>
          item.str.trim() &&
          !pageImages.some(
            (image) =>
              item.transform[4] >= image.box[0] - 1 &&
              item.transform[4] <= image.box[2] + 1 &&
              item.transform[5] >= image.box[1] - 1 &&
              item.transform[5] <= image.box[3] + 1,
          ),
      );
      const bottom = Math.min(...bodyText.map((item) => item.transform[5]));
      if (bodyText.some((item) => Math.abs(item.transform[5] - bottom) < 1 && item.height > 10.2))
        throw new Error(`A heading is orphaned at the bottom of page ${n}.`);
      report.operators.push(
        digest(
          JSON.stringify({
            ops: operators.fnArray,
            text: texts.map((item) => [item.str, item.transform, item.width, item.height]),
            images: pageImages,
          }),
        ),
      );
      if (options.raster) {
        // PDF.js exposes its optional native canvas factory for Node verification.
        type RasterTarget = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };
        const factory = pdf.canvasFactory as {
          create(width: number, height: number): RasterTarget;
          destroy(target: RasterTarget): void;
        };
        const target = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvasContext: target.context, viewport }).promise;
        const pixels = target.context.getImageData(
          0,
          0,
          target.canvas.width,
          target.canvas.height,
        ).data;
        report.raster.push(
          digest(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)),
        );
        factory.destroy(target);
      }
      page.cleanup();
    }
    if (!report.text.join(' ').trim()) throw new Error('The PDF contains no selectable text.');
    for (const expected of options.expectedText ?? [])
      if (!report.text.join(' ').includes(expected))
        throw new Error(`Missing PDF text: ${expected}`);
    if (options.expectedImages !== undefined && report.images.length !== options.expectedImages)
      throw new Error(
        `Expected ${options.expectedImages} unsplit figures; found ${report.images.length} image placements.`,
      );
    return report;
  } finally {
    await pdf.destroy();
  }
}
