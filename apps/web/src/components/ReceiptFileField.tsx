"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Eye, EyeOff, FileCheck2, Trash2 } from "lucide-react";

export const MAX_RECEIPT_BYTES = 1048576;
export const SUPPORTED_RECEIPT_ACCEPT =
  ".pdf,.png,.jpg,.jpeg,.txt,application/pdf,image/png,image/jpeg,text/plain";

const ALLOWED_EXT = /\.(pdf|png|jpe?g|txt)$/i;
const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/jpg",
  "text/plain",
]);

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateReceiptFile(
  file: File | null,
  contextLabel = "claim",
): string | null {
  if (!file || !file.name) return null;
  if (file.size === 0) {
    return `"${file.name}" is empty (0 bytes). Choose a non-empty PDF, PNG, JPG, or TXT file. Your ${contextLabel} was not saved.`;
  }
  if (file.size > MAX_RECEIPT_BYTES) {
    return `"${file.name}" is ${formatBytes(file.size)}, which exceeds the 1 MB limit. Your ${contextLabel} was not saved.`;
  }
  const typeOk =
    (file.type && ALLOWED_MIME.has(file.type.toLowerCase())) ||
    ALLOWED_EXT.test(file.name);
  if (!typeOk) {
    return `"${file.name}" is not a supported file type. Upload a PDF, PNG, JPG, or TXT file up to 1 MB. Your ${contextLabel} was not saved.`;
  }
  return null;
}

export async function encodeValidatedReceipt(
  file: File | null,
  contextLabel = "claim",
) {
  if (!file || !file.size) return {};
  const err = validateReceiptFile(file, contextLabel);
  if (err) throw new Error(err);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return {
    receipt: btoa(binary),
    receiptName: file.name,
  };
}

type ReceiptFileFieldProps = {
  label: string;
  inputName?: string;
  disabled?: boolean;
  contextLabel?: "claim" | "clarification reply";
  file: File | null;
  onChange: (file: File | null) => void;
};

export function ReceiptFileField({
  label,
  inputName = "file",
  disabled,
  contextLabel = "claim",
  file,
  onChange,
}: ReceiptFileFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [textSnippet, setTextSnippet] = useState("");

  useEffect(() => {
    setShowPreview(false);
    setPreviewUrl("");
    setTextSnippet("");
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    if (file.type === "text/plain" || /\.txt$/i.test(file.name)) {
      void file.text().then((t) => setTextSnippet(t.slice(0, 1500))).catch(() => {});
    }
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const isPdf =
    Boolean(file) &&
    (file!.type === "application/pdf" || /\.pdf$/i.test(file!.name));
  const isImage =
    Boolean(file) &&
    (file!.type === "image/png" ||
      file!.type === "image/jpeg" ||
      /\.(png|jpe?g)$/i.test(file!.name));

  return (
    <div className="receipt-upload-field">
      <label>
        {label}
        <span className="receipt-rules">
          Supported files: <b>PDF, PNG, JPG/JPEG, or TXT</b> · Max size:{" "}
          <b>1 MB (1 MiB)</b>
        </span>
        <input
          ref={inputRef}
          name={inputName}
          type="file"
          accept={SUPPORTED_RECEIPT_ACCEPT}
          disabled={disabled}
          onChange={(e) => {
            const picked = e.currentTarget.files?.[0] || null;
            if (!picked) {
              setLocalError("");
              onChange(null);
              return;
            }
            const err = validateReceiptFile(picked, contextLabel);
            if (err) {
              setLocalError(err);
              e.currentTarget.value = "";
              onChange(null);
              return;
            }
            setLocalError("");
            onChange(picked);
          }}
        />
      </label>

      {localError && (
        <p className="desk-warning" role="alert">
          {localError}
        </p>
      )}

      {file && (
        <div className="receipt-attached-box">
          <div className="receipt-attached-head">
            <span className="receipt-attached-name">
              <FileCheck2 size={16} aria-hidden="true" />
              <b>{file.name}</b> ({formatBytes(file.size)})
            </span>
            <div className="receipt-attached-actions">
              {(isImage || isPdf || textSnippet) && (
                <button
                  type="button"
                  className="secondary-btn"
                  style={{ width: "auto", marginBottom: 0 }}
                  onClick={() => setShowPreview((v) => !v)}
                >
                  {showPreview ? <EyeOff size={15} /> : <Eye size={15} />}
                  {showPreview ? "Hide preview" : "Preview"}
                </button>
              )}
              {previewUrl && (
                <a
                  href={previewUrl}
                  download={file.name}
                  className="receipt-download-btn"
                >
                  <Download size={15} aria-hidden="true" />
                  Download
                </a>
              )}
              <button
                type="button"
                className="secondary-btn"
                style={{ width: "auto", marginBottom: 0 }}
                onClick={() => {
                  setLocalError("");
                  if (inputRef.current) inputRef.current.value = "";
                  onChange(null);
                }}
              >
                <Trash2 size={15} aria-hidden="true" />
                Remove
              </button>
            </div>
          </div>

          {showPreview && previewUrl && (
            <div className="receipt-preview-frame">
              {isImage ? (
                <img
                  className="desk-receipt"
                  src={previewUrl}
                  alt={`Preview of ${file.name}`}
                />
              ) : isPdf ? (
                <iframe
                  className="desk-receipt"
                  src={previewUrl}
                  title={`Preview of ${file.name}`}
                />
              ) : textSnippet ? (
                <pre className="desk-text-preview">{textSnippet}</pre>
              ) : null}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
