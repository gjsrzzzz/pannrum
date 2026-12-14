import React, { useRef, useState, useLayoutEffect } from 'react';
import { Dialog } from './panels.jsx';
import { changeRapidText, insertRapidText, rapidGroups, exportRapidText } from './rapid.mjs';

const example = `group Badge
size 400 x 120
ellipse avatar 80 x 80 #336677
text name "Alex" 230 x 48 #142E32 28
avatar.left = 20
avatar.top = 20
name.left -> avatar.right + 16 draglock
name.top -> avatar.top + 12

layout Wide

layout Medium extends Wide
    when width >= 360 and width < 520
    name.text = "Alex Morgan"

layout Compact extends Wide
    when width < 360
    name.text = "Alex"
    name.width = 150`;

export function RapidTextDialog({ project, indices, layerId, apply, close }) {
  const field = useRef(null);
  const [text, setText] = useState(() =>
    indices.length
      ? (rapidGroups(project).find((group) => group.indices.includes(indices[0]))?.text ?? '')
      : example,
  );
  const [error, setError] = useState('');
  const [source, setSource] = useState('');
  useLayoutEffect(() => {
    if (source) {
      field.current.focus();
      field.current.select();
    }
  }, [source]);
  function showSource() {
    try {
      setSource(exportRapidText(project, indices));
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }
  function submit() {
    try {
      const header = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line && !line.startsWith('//'));
      if (/^update\b/.test(header)) {
        if (!indices.length) throw Error('Select a complete Rapid Group before applying an update.');
        apply(changeRapidText(project, indices, text), indices, false);
      } else {
        const next = insertRapidText(project, text, layerId);
        const ids = next.Layers.slice(project.Layers.length).map((_, i) => i + project.Layers.length);
        apply(next, ids, true);
      }
    } catch (err) {
      setError(err.message);
      const match = err.message.match(/line (\d+)/);
      if (match) {
        const lines = text.split('\n'),
          i = Number(match[1]) - 1;
        const start = lines.slice(0, i).reduce((sum, line) => sum + line.length + 1, 0);
        field.current.focus();
        field.current.setSelectionRange(start, start + (lines[i]?.length ?? 0));
      }
    }
  }
  return (
    <Dialog title="Rapid Text" close={close}>
      <p>
        {source ? (
          'Copy this saved group with Ctrl+C. Paste it into Rapid Text in another drawing to create an independent group.'
        ) : indices.length ? (
          <>
            Use <code>update</code> to change the selected group. Omitted connections stay as they are. Set a
            slot to <code>auto</code> to clear it.
          </>
        ) : (
          <>
            Edit the example or paste a group. Select an existing Rapid Group before opening this dialog to
            edit its connections.
          </>
        )}
      </p>
      <p>
        Starting with <code>group</code> inserts a new group at the top left of the canvas.
      </p>
      <textarea
        className="rapid-text"
        ref={field}
        aria-label="Rapid Text source"
        spellCheck={false}
        readOnly={!!source}
        value={source || text}
        onChange={(event) => {
          setText(event.target.value);
          setError('');
        }}
      />
      {error && <p role="alert">{error}</p>}
      <div className="button-wrap">
        {source ? (
          <button onClick={() => setSource('')}>Back to editing</button>
        ) : (
          <button className="accent" onClick={submit} disabled={!text.trim()}>
            Apply text
          </button>
        )}
        {!!indices.length && !source && <button onClick={showSource}>Group source</button>}
        <button
          onClick={() => {
            field.current.focus();
            field.current.select();
          }}
        >
          Select text
        </button>
        {!source && (
          <button
            onClick={() => {
              setText(example);
              setError('');
            }}
          >
            Load example
          </button>
        )}
      </div>
    </Dialog>
  );
}
