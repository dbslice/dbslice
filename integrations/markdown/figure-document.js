// Create the same offline document for a browser download and a command-line export.
//
// figureDocument embeds a trusted dbslice build and stylesheet. Markdown is
// untrusted text, including inside fences. Keep it inert until the reader runs.

export function figureDocument(markdown, bundle, css, { toolbar = "", assets = {} } = {}) {
  // No literal '<' in the JSON means even a closing script tag stays in the note.
  const source = JSON.stringify(markdown).replaceAll("<", "\\u003c");
  const models = JSON.stringify(assets).replaceAll("<", "\\u003c");
  // The viewer embeds this template again for subsequent exports. Keep the
  // HTML parser out of its escaped script states, including in string literals.
  const script = bundle.replace(/<(?=\/?script\b|!--)/gi, "\\x3c");
  // Only the bundled reader and its startup code may run in the exported file.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = btoa(String.fromCharCode(...bytes));
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline';
                 base-uri 'none'; form-action 'none'">
  <title>dbslice · Offline note</title>
  <style id="sheet">${css}</style>
</head>
<body>
  ${toolbar || '<header class="offline"><strong>dbslice</strong> Offline note</header>'}
  <main id="main"></main>
  <script type="application/json" id="note">${source}</script>
  <script type="application/json" id="models">${models}</script>
  <script id="reader" nonce="${nonce}">${script}</script>
</body>
</html>
`;
}
