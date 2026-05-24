function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Stored captures are metadata lines + HTML fragment; wrap for iframe display. */
export function wrapProofCaptureHtml(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "<!DOCTYPE html><html><body><p>Empty capture</p></body></html>";
  }

  const split = trimmed.indexOf("\n\n");
  const header = split >= 0 ? trimmed.slice(0, split) : "";
  const body = split >= 0 ? trimmed.slice(split + 2) : trimmed;
  const hasMeta = /^(URL:|Title:|Snippet:)/m.test(header);

  const metaBlock =
    hasMeta && header
      ? `<pre class="proof-meta">${escapeHtml(header)}</pre>`
      : header
        ? `<pre class="proof-meta">${escapeHtml(header)}</pre>`
        : "";

  const bodyContent =
    body.includes("<") && /<[a-z][\s\S]*>/i.test(body)
      ? body
      : `<pre class="proof-body">${escapeHtml(body || trimmed)}</pre>`;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { font: 13px/1.5 ui-sans-serif, system-ui, sans-serif; margin: 0; padding: 16px; color: #0a0a0a; background: #fff; }
  pre.proof-meta { background: #f4f4f5; padding: 12px; border-radius: 8px; white-space: pre-wrap; margin: 0 0 16px; font: 12px/1.4 ui-monospace, monospace; }
  pre.proof-body { white-space: pre-wrap; margin: 0; }
  img { max-width: 100%; height: auto; }
</style>
</head>
<body>
${metaBlock}
${bodyContent}
</body>
</html>`;
}
