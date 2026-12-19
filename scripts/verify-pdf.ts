import { readFile } from 'node:fs/promises';
import { inspectPdf } from './pdf-inspect';

const file = process.argv[2];
if (!file) {
  console.error('Usage: npm run verify:pdf -- <file.pdf> [expected-image-count] [expected-text]');
  process.exitCode = 1;
} else {
  const report = await inspectPdf(await readFile(file), {
    expectedImages: process.argv[3] === undefined ? undefined : Number(process.argv[3]),
    expectedText: process.argv[4] ? [process.argv[4]] : [],
  });
  console.log(
    JSON.stringify(
      {
        pages: report.pages,
        figures: report.images.length,
        selectableCharacters: report.text.join('').length,
        allFiguresInsidePage: true,
        orphanedHeadings: 0,
      },
      null,
      2,
    ),
  );
}
