/**
 * Renders page 1 of a PDF into a canvas with pdf.js, scaled to fit the given box.
 * Used for the Badge Studio preview so it shows the exact badge PDF, whole,
 * instead of relying on the browser's PDF viewer (which may zoom and crop it).
 * pdf.js is loaded on demand, so it does not weigh on the main bundle.
 */
export async function renderPdfFirstPage(
  pdfBytes: ArrayBuffer,
  canvas: HTMLCanvasElement,
  maxCssWidth: number,
  maxCssHeight: number
): Promise<void> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(pdfBytes) }).promise;
  try {
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const cssScale = Math.min(maxCssWidth / base.width, maxCssHeight / base.height);
    const ratio = Math.max(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: cssScale * ratio });
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    canvas.style.width = `${Math.round(base.width * cssScale)}px`;
    canvas.style.height = `${Math.round(base.height * cssScale)}px`;
    await page.render({ canvas, viewport }).promise;
  } finally {
    void pdf.destroy();
  }
}
