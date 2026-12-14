// Builds ../shepower-register-app.php from app.css, app.html, app.js and snippet-head.php.
// Assets become single-quoted PHP strings (no heredoc/nowdoc: the Code Snippets validator rejects "<<<").
// Usage: node integrations/wordpress/register-app/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').replace(/\n$/, '');
const q = (s) => "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const fn = (name, file) => `function ${name}(): string {\n    return ${q(read(file))};\n}\n`;
const out = read('snippet-head.php').replace(/\n+$/, '\n\n')
  + '// ---- Generated from integrations/wordpress/register-app/ (app.css, app.html, app.js) by build.mjs. Edit those files, then rebuild.\n'
  + fn('shepower_reg_css', 'app.css') + '\n' + fn('shepower_reg_html', 'app.html') + '\n' + fn('shepower_reg_js', 'app.js');
writeFileSync(join(dir, '..', 'shepower-register-app.php'), out);
console.log('built shepower-register-app.php', out.length, 'bytes');
