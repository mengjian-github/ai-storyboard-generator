import { Cards } from "@/components/Layout";
import { parseScript } from "@/lib/storyboard";

// The two-scene handoff already described by this page. The cards below are
// rendered from the same local parser used by the paste-and-generate tool.
export const KEY_HANDOFF_SCRIPT = `INT. STATION CAFE - DAWN
MARA sets a brass key beside a cup.

MARA
It opens the side door.

Ivo pockets the key.

EXT. STATION - DAWN
Ivo tests the key in a red door.`;

export function sourceLabel(start: number, end: number) {
  return start === end ? `Source line ${start}` : `Source lines ${start}–${end}`;
}

// Scene headings stay verbatim; longer action and dialogue lines are shown as
// excerpts so the paste column does not repeat the sentences the shot cards
// already carry (the cards show the parser's full text).
const EXCERPT_LIMIT = 18;
export function excerptLine(line: string) {
  if (/^(?:INT\.|EXT\.|EST\.|I\/E\.)/.test(line) || line.length <= EXCERPT_LIMIT) return line;
  const cut = line.slice(0, EXCERPT_LIMIT).replace(/\s+\S*$/, "");
  return `${cut}…`;
}

export function ScriptBreakdownExample() {
  const shots = parseScript(KEY_HANDOFF_SCRIPT);
  const scriptLines = KEY_HANDOFF_SCRIPT.split("\n");

  const original = (
    <ol className="sb-script-lines" aria-label="Original script with line numbers">
      {scriptLines.map((line, index) => {
        const number = index + 1;
        return (
          <li id={`script-line-${number}`} data-script-line={number} key={number} title={line || undefined}>
            <code>{line ? excerptLine(line) : "\u00a0"}</code>
          </li>
        );
      })}
    </ol>
  );

  const generated = (
    <ol className="sb-example-shot-list" aria-label="Shot cards generated from the original script">
      {shots.map((shot, index) => {
        const number = index + 1;
        const start = shot.sourceStartLine ?? 1;
        const end = shot.sourceEndLine ?? start;
        const isTransition = index > 0 && shot.scene !== shots[index - 1]?.scene;
        const kind = shot.dialogue ? "Dialogue" : isTransition ? "Scene transition" : "Action";
        return (
          <li key={shot.id}>
            <article
              className="sb-example-shot"
              data-example-shot={shot.id}
              data-shot-number={number}
              data-shot-kind={kind.toLowerCase().replace(" ", "-")}
              data-source-start={start}
              data-source-end={end}
              aria-labelledby={`example-shot-${number}`}
            >
              <header className="sb-example-shot-head">
                <h4 id={`example-shot-${number}`}>Shot {number}</h4>
                <span className="sb-shot-kind" data-shot-type={kind.toLowerCase().replace(" ", "-")}>{kind}</span>
              </header>
              {shot.scene ? <p className="sb-example-scene">{shot.scene}</p> : null}
              {shot.action ? <p>{shot.action}</p> : null}
              {shot.dialogue ? <p><strong>{shot.speaker}</strong><br />“{shot.dialogue}”</p> : null}
              <footer className="sb-example-shot-meta">
                <a data-source-reference href={`#script-line-${start}`}>{sourceLabel(start, end)}</a>
                <span>{shot.camera} · {shot.duration}s</span>
              </footer>
            </article>
          </li>
        );
      })}
    </ol>
  );

  return (
    <div data-script-breakdown-example>
      <Cards className="sb-script-comparison">
        <section aria-labelledby="original-script-title">
          <h3 id="original-script-title">Original script</h3>
          {original}
        </section>
        <section aria-labelledby="generated-shots-title">
          <h3 id="generated-shots-title">Numbered shot cards from the local rules</h3>
          {generated}
        </section>
      </Cards>
    </div>
  );
}
