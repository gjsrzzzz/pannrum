import { format } from 'prettier/standalone';
import babel from 'prettier/plugins/babel';
import estree from 'prettier/plugins/estree';
import highlighter from 'highlight.js/lib/core';
import typescript from 'highlight.js/lib/languages/typescript';

highlighter.registerLanguage('typescript', typescript);

export function createTypeScriptViewer(dialog) {
  const code = dialog.querySelector('code');
  const pane = code.parentElement;
  let request = 0;

  dialog.addEventListener('close', () => {
    if (!dialog.open) code.replaceChildren();
  });

  return async source => {
    const opening = ++request;
    code.textContent = source;
    dialog.showModal();
    pane.scrollTo(0, 0);

    const formatted = await format(source, { parser: 'babel-ts', plugins: [babel, estree], printWidth: 92 })
      .catch(() => source);
    if (opening !== request || !dialog.open) return;

    code.textContent = formatted;
    delete code.dataset.highlighted;
    highlighter.highlightElement(code);
  };
}
