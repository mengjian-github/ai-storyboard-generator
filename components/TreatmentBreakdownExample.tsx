import { Cards } from "@/components/Layout";
import { parseScript } from "@/lib/storyboard";
import { sourceLabel, excerptLine } from "@/components/ScriptBreakdownExample";

// A treatment with no scene headings, no all-caps character cues and no
// quotation marks. The cards below are rendered from the same local parser
// used by the paste-and-generate tool.
export const TREATMENT_SCRIPT = `Mara waits on the platform with a paper bag.

The clock above the ticket window jumps to 6:40. She checks it twice and folds the top of the bag over.

The train doors open. She steps inside and finds a seat by the window.

She sets the bag on the table with the label facing the wall.

A conductor passes and looks at the bag. Mara turns it so the label shows.`;

export function TreatmentBreakdownExample() {
  const shots = parseScript(TREATMENT_SCRIPT);
  const scriptLines = TREATMENT_SCRIPT.split("\n");

  const original = (
    <ol className="sb-script-lines" aria-label="Treatment text with line numbers">
      {scriptLines.map((line, index) => {
        const number = index + 1;
        return (
          <li id={`treatment-line-${number}`} data-script-line={number} key={number}>
            <code>{line ? excerptLine(line) : "\u00a0"}</code>
          </li>
        );
      })}
    </ol>
  );

  const generated = (
    <ol className="sb-example-shot-list" aria-label="Shot cards generated from the treatment text">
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
              aria-labelledby={`treatment-shot-${number}`}
            >
              <header className="sb-example-shot-head">
                <h4 id={`treatment-shot-${number}`}>Shot {number}</h4>
                <span className="sb-shot-kind" data-shot-type={kind.toLowerCase().replace(" ", "-")}>{kind}</span>
              </header>
              {shot.scene ? <p className="sb-example-scene">{shot.scene}</p> : null}
              {shot.action ? <p>{shot.action}</p> : null}
              {shot.dialogue ? <p><strong>{shot.speaker}</strong><br />“{shot.dialogue}”</p> : null}
              <footer className="sb-example-shot-meta">
                <a data-source-reference href={`#treatment-line-${start}`}>{sourceLabel(start, end)}</a>
                <span>{shot.camera} · {shot.duration}s</span>
              </footer>
            </article>
          </li>
        );
      })}
    </ol>
  );

  return (
    <div data-treatment-breakdown-example>
      <Cards className="sb-script-comparison">
        <section aria-labelledby="treatment-script-title">
          <h3 id="treatment-script-title">The treatment text (no scene headings)</h3>
          {original}
        </section>
        <section aria-labelledby="treatment-shots-title">
          <h3 id="treatment-shots-title">Shot cards the tool actually produces, with their source lines</h3>
          {generated}
        </section>
      </Cards>
    </div>
  );
}
