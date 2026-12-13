"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker, RenderTask } from "pdfjs-dist";

export function PdfReceiptPreview({ src }: { src: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [pageNumber, setPageNumber] = useState(1);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    let worker: Worker | undefined;
    let pdfWorker: PDFWorker | undefined;
    async function load() {
      const [pdfjs, data] = await Promise.all([
        import("pdfjs-dist"),
        fetch(src).then((response) => response.arrayBuffer()),
      ]);
      if (!active) return;
      worker = new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), {
        type: "module",
      });
      pdfWorker = pdfjs.PDFWorker.create({ port: worker });
      task = pdfjs.getDocument({
        data,
        worker: pdfWorker,
        enableXfa: false,
        useWasm: false,
      });
      const pdf = await task.promise;
      if (active) setDocument(pdf);
    }
    void load().catch(() => {
      if (active) setStatus("error");
    });
    return () => {
      active = false;
      const closeWorker = () => {
        pdfWorker?.destroy();
        worker?.terminate();
      };
      if (task) void task.destroy().catch(() => {}).finally(closeWorker);
      else closeWorker();
    };
  }, [src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!document || !canvas) return;
    let active = true;
    let render: RenderTask | undefined;
    setStatus("loading");
    async function draw(pdf: PDFDocumentProxy, target: HTMLCanvasElement) {
      const page = await pdf.getPage(pageNumber);
      if (!active) return;
      // Bound the canvas size even for unusually large PDFs.
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: Math.min(2, 1800 / Math.max(original.width, original.height)),
      });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      render = page.render({ canvas: target, viewport, annotationMode: 0 });
      await render.promise;
      if (active) setStatus("ready");
    }
    void draw(document, canvas).catch(() => {
      if (active) setStatus("error");
    });
    return () => {
      active = false;
      render?.cancel();
    };
  }, [document, pageNumber]);

  return (
    <div className="pdf-receipt-preview">
      {document && document.numPages > 1 && (
        <div className="pdf-receipt-pages" aria-label="Receipt pages">
          <button type="button" disabled={pageNumber === 1 || status === "loading"} onClick={() => setPageNumber(pageNumber - 1)}>
            Previous
          </button>
          <span>Page {pageNumber} of {document.numPages}</span>
          <button type="button" disabled={pageNumber === document.numPages || status === "loading"} onClick={() => setPageNumber(pageNumber + 1)}>
            Next
          </button>
        </div>
      )}
      <div className="desk-receipt pdf-receipt-page">
        {status !== "ready" && (
          <p role="status">
            {status === "loading" ? "Loading receipt preview…" : "This PDF could not be previewed. Use Download receipt to view it."}
          </p>
        )}
        <canvas ref={canvasRef} hidden={status !== "ready"} role="img" aria-label={`Receipt page ${pageNumber}`} />
      </div>
    </div>
  );
}
