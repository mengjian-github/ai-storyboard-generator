import { Cards } from "@/components/Layout";
import { parseScript } from "@/lib/storyboard";
import { sourceLabel, excerptLine } from "@/components/ScriptBreakdownExample";
import { UNHEADED_SAMPLE } from "@/lib/shot-list-samples";

// The unheaded sample this page describes: the paste first, and under it the
// rows the same local parser returns when no scene heading is present.
export function UnheadedBreakdownExample() {
  const shots = parseScript(UNHEADED_SAMPLE, "script");
  const scriptLines = UNHEADED_SAMPLE.split("\n");

  return (
    <div data-unheaded-breakdown-example>
      <Cards className="sb-script-comparison">
        <section aria-labelledby="unheaded-script-title">
          <h3 id="unheaded-script-title">Unheaded script</h3>
          <ol className="sb-script-lines" aria-label="Unheaded script with line numbers">
            {scriptLines.map((line, index) => {
              const number = index + 1;
              return (
                <li id={`unheaded-line-${number}`} data-script-line={number} key={number} title={line || undefined}>
                  <code>{line ? excerptLine(line) : "\u00a0"}</code>
                </li>
              );
            })}
          </ol>
          <h3 id="unheaded-rows-title">Rows the parser returns for it</h3>
          <ol className="sb-example-shot-list" aria-label="Shot rows generated from the unheaded script">
            {shots.map((shot, index) => {
              const number = index + 1;
              const start = shot.sourceStartLine ?? 1;
              const end = shot.sourceEndLine ?? start;
              return (
                <li key={shot.id}>
                  <article
                    className="sb-example-shot"
                    data-example-shot={shot.id}
                    data-shot-number={number}
                    data-source-start={start}
                    data-source-end={end}
                    aria-labelledby={`unheaded-shot-${number}`}
                  >
                    <header className="sb-example-shot-head">
                      <h4 id={`unheaded-shot-${number}`}>Shot {number}</h4>
                    </header>
                    {shot.scene ? <p className="sb-example-scene">{shot.scene}</p> : null}
                    {shot.action ? <p>{shot.action}</p> : null}
                    {shot.dialogue ? <p><strong>{shot.speaker}</strong><br />“{shot.dialogue}”</p> : null}
                    <footer className="sb-example-shot-meta">
                      <a data-source-reference href={`#unheaded-line-${start}`}>{sourceLabel(start, end)}</a>
                      <span>{shot.camera} · {shot.duration}s</span>
                    </footer>
                  </article>
                </li>
              );
            })}
          </ol>
        </section>
      </Cards>
    </div>
  );
}
