"use client";
import { Fragment, useCallback, useRef, useState } from "react";
import { Field, PrimaryAction, ToolFrame } from "@/components/Layout";
import { KEY_HANDOFF_SCRIPT, sourceLabel } from "@/components/ScriptBreakdownExample";
import { UNHEADED_SAMPLE } from "@/lib/shot-list-samples";
import { makeProject, parseScript, totalSeconds, type Camera, type Movement, type Project, type Shot } from "@/lib/storyboard";
import { downloadBlob, exportCsv } from "@/lib/storyboard-export";
import { track } from "@/lib/shipsite-events";

// The shot list is the same local parser the storyboard tool runs, shown as
// numbered rows with the CSV the crew takes to set. Nothing new runs behind it:
// parseScript reads the paste, exportCsv writes the rows.
const CAMERAS: Camera[] = ["wide", "medium", "close"];
const MOVEMENTS: Movement[] = ["static", "pan", "track"];

const words = {
  scriptLabel: "Paste your script",
  scriptPlaceholder: "INT. STATION CAFE - DAWN\nMara sets a brass key beside a cup.\n\nMARA\nIt opens the side door.",
  create: "Create the shot list",
  trySample: "Try the sample script",
  moreOptions: "More options",
  startOver: "Start over",
  defaultDuration: "Default duration (s)",
  defaultCamera: "Default camera",
  template: "Sample script",
  headed: "Headed screenplay",
  unheaded: "Unheaded draft",
  needScript: "Paste a script first, or try the sample script.",
  working: "Reading the script",
  resultTitle: "Shot list",
  shot: "Shot",
  scene: "Scene",
  title: "Title",
  action: "Action",
  speaker: "Speaker",
  dialogue: "Dialogue",
  camera: "Camera",
  movement: "Movement",
  duration: "Duration (s)",
  source: "Source lines",
  edit: "Edit",
  done: "Done",
  exportCsv: "Export CSV",
  exporting: "Preparing the CSV",
  exported: "CSV downloaded.",
  exportError: "The CSV could not be exported. Try again.",
  noRows: "There are no rows to export yet.",
  rows: "rows",
  total: "total",
  privacy: "Your script is read in this browser tab. Nothing is uploaded.",
  wide: "Wide",
  medium: "Medium",
  close: "Close",
  static: "Static",
  pan: "Pan",
  track: "Track",
} as const;

type State = "idle" | "working" | "success" | "error";
type Template = "headed" | "unheaded";

export function ShotListWorkspace({ toolId }: { toolId: string }) {
  const [source, setSource] = useState("");
  const [project, setProject] = useState<Project | null>(null);
  const [state, setState] = useState<State>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [exportFailure, setExportFailure] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [defDuration, setDefDuration] = useState(3);
  const [defCamera, setDefCamera] = useState<Camera>("medium");
  const [tuned, setTuned] = useState(false);
  const [template, setTemplate] = useState<Template>("headed");
  const [sample, setSample] = useState(false);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const editRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const fail = (message: string, fromExport = false) => {
    setStatus("");
    setExportFailure(fromExport);
    setError(message);
    setState("error");
  };

  const generate = useCallback(async (text: string) => {
    if (!text.trim()) {
      fail(words.needScript);
      sourceRef.current?.focus();
      return;
    }
    setError("");
    setExportFailure(false);
    setStatus("");
    setEditing(null);
    setState("working");
    setProgress(40);
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    const parsed = parseScript(text, "script");
    const shots = tuned ? parsed.map((shot) => ({ ...shot, duration: defDuration, camera: defCamera })) : parsed;
    setProgress(100);
    if (!shots.length) {
      fail(words.needScript);
      return;
    }
    const isSample = [KEY_HANDOFF_SCRIPT, UNHEADED_SAMPLE].some((sampleText) => sampleText.trim() === text.trim());
    setSample(isSample);
    setProject(makeProject("script", shots, text.split("\n")[0]?.slice(0, 60) || words.resultTitle));
    setState("success");
  }, [tuned, defDuration, defCamera]);

  const trySample = () => {
    const text = template === "headed" ? KEY_HANDOFF_SCRIPT : UNHEADED_SAMPLE;
    setSource(text);
    void generate(text);
  };

  const startOver = () => {
    setProject(null);
    setSource("");
    setEditing(null);
    setError("");
    setStatus("");
    setExportFailure(false);
    setState("idle");
  };

  // Every change writes straight back into the row, so the list and the CSV
  // always agree and there is never an unsaved edit to lose.
  const updateShot = (index: number, patch: Partial<Shot>) => {
    setSample(false);
    setProject((current) => (current
      ? { ...current, shots: current.shots.map((shot, i) => (i === index ? { ...shot, ...patch } : shot)), updatedAt: new Date().toISOString() }
      : current));
  };

  const closeEditor = (index: number) => {
    setEditing(null);
    requestAnimationFrame(() => editRefs.current[index]?.focus());
  };

  const doExport = () => {
    if (!project || !project.shots.length) {
      fail(words.noRows, true);
      return;
    }
    try {
      setStatus(words.exporting);
      const blob = exportCsv(project);
      if (!sample) track("export", { tool: toolId, format: "csv", bytes: blob.size });
      downloadBlob(blob, `${(project.title || "shot-list").replace(/[^\w-]+/g, "-").toLowerCase()}.csv`);
      if (state === "error") {
        setError("");
        setExportFailure(false);
        setState("success");
      }
      setStatus(words.exported);
      setTimeout(() => setStatus((current) => (current === words.exported ? "" : current)), 2500);
    } catch {
      fail(words.exportError, true);
    }
  };

  const total = project ? totalSeconds(project.shots) : 0;

  return (
    <div data-capability={toolId} data-operation={toolId} data-state={state} data-tool-id={toolId}>
      <ToolFrame id="shot-list" label={words.resultTitle} state={state} className="sb-tool" error={error || undefined}
        input={<div className="sb-inputs">
          <Field label={words.scriptLabel} htmlFor="shot-list-source">
            <textarea id="shot-list-source" ref={sourceRef} data-tool-input="source" value={source} onChange={(event) => setSource(event.target.value)} rows={7} placeholder={words.scriptPlaceholder} />
          </Field>
          <div className="sb-input-actions">
            <PrimaryAction onClick={() => { void generate(source); }} aria-disabled={!source.trim()} data-tool-run data-tool-primary data-jtbd-action="script">{words.create}</PrimaryAction>
            <button type="button" data-shipsite-sample="" onClick={trySample}>{words.trySample}</button>
          </div>
          {state === "error" && !exportFailure && error ? <p role="alert">{error}</p> : null}
          <details className="sb-more">
            <summary>{words.moreOptions}</summary>
            {project ? <button type="button" className="quiet" onClick={startOver}>{words.startOver}</button> : null}
            <div className="sb-more-grid">
              <Field label={words.defaultDuration} htmlFor="shot-list-default-duration">
                <input id="shot-list-default-duration" type="number" min={1} max={30} value={defDuration} onChange={(event) => { setTuned(true); setDefDuration(Math.max(1, Math.min(30, Number(event.target.value) || 3))); }} />
              </Field>
              <Field label={words.defaultCamera} htmlFor="shot-list-default-camera">
                <select id="shot-list-default-camera" value={defCamera} onChange={(event) => { setTuned(true); setDefCamera(event.target.value as Camera); }}>
                  {CAMERAS.map((camera) => <option key={camera} value={camera}>{words[camera]}</option>)}
                </select>
              </Field>
            </div>
            <div className="sb-input-actions" role="group" aria-label={words.template}>
              <span className="ss-field-label">{words.template}</span>
              <button type="button" className="quiet" aria-pressed={template === "headed"} onClick={() => setTemplate("headed")}>{words.headed}</button>
              <button type="button" className="quiet" aria-pressed={template === "unheaded"} onClick={() => setTemplate("unheaded")}>{words.unheaded}</button>
            </div>
          </details>
          <p className="sb-privacy">{words.privacy}</p>
        </div>}
      >
        {state === "working" ? (
          <div className="sb-working" role="status" aria-live="polite">
            <p>{words.working}</p>
            <div role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label={words.working}><span style={{ width: `${progress}%` }} /></div>
          </div>
        ) : project && project.shots.length > 0 ? (
          <div className="sb-result" data-tool-output data-shipsite-sample={sample || undefined}>
            <p className="sb-count">{project.shots.length} {words.rows} · {total}s {words.total}</p>
            <div className="ss-scroll">
              <table aria-label={words.resultTitle}>
                <thead>
                  <tr>
                    <th scope="col">{words.shot}</th>
                    <th scope="col">{words.scene}</th>
                    <th scope="col">{words.title}</th>
                    <th scope="col">{words.action}</th>
                    <th scope="col">{words.speaker}</th>
                    <th scope="col">{words.dialogue}</th>
                    <th scope="col">{words.camera}</th>
                    <th scope="col">{words.movement}</th>
                    <th scope="col">{words.duration}</th>
                    <th scope="col">{words.source}</th>
                    <th scope="col">{words.edit}</th>
                  </tr>
                </thead>
                <tbody>
                  {project.shots.map((shot, index) => (
                    <Fragment key={shot.id}>
                      <tr>
                        <th scope="row">{index + 1}</th>
                        <td>{shot.scene || "—"}</td>
                        <td>{shot.title}</td>
                        <td>{shot.action}</td>
                        <td>{shot.speaker || "—"}</td>
                        <td>{shot.dialogue || "—"}</td>
                        <td>{words[shot.camera]}</td>
                        <td>{words[shot.movement]}</td>
                        <td>{shot.duration}s</td>
                        <td>{sourceLabel(shot.sourceStartLine ?? 1, shot.sourceEndLine ?? shot.sourceStartLine ?? 1)}</td>
                        <td>
                          <button type="button" ref={(element) => { editRefs.current[index] = element; }} aria-expanded={editing === index} aria-controls={`shot-list-row-${index}`} onClick={() => (editing === index ? closeEditor(index) : setEditing(index))}>
                            {editing === index ? words.done : words.edit}
                          </button>
                        </td>
                      </tr>
                      {editing === index ? (
                        <tr id={`shot-list-row-${index}`}>
                          <td colSpan={11}>
                            <div className="sb-editor" role="group" aria-label={`${words.edit} ${words.shot} ${index + 1}`}>
                              <div className="sb-editor-head">
                                <h3>{words.shot} {index + 1}</h3>
                                <div className="sb-editor-actions">
                                  <button type="button" onClick={() => closeEditor(index)}>{words.done}</button>
                                </div>
                              </div>
                              <div className="sb-editor-grid">
                                <Field label={words.title} htmlFor={`shot-list-title-${index}`}>
                                  <input id={`shot-list-title-${index}`} value={shot.title} onChange={(event) => updateShot(index, { title: event.target.value })} />
                                </Field>
                                <Field label={words.action} htmlFor={`shot-list-action-${index}`}>
                                  <textarea id={`shot-list-action-${index}`} rows={2} value={shot.action} onChange={(event) => updateShot(index, { action: event.target.value })} />
                                </Field>
                                <Field label={words.speaker} htmlFor={`shot-list-speaker-${index}`}>
                                  <input id={`shot-list-speaker-${index}`} value={shot.speaker} onChange={(event) => updateShot(index, { speaker: event.target.value })} />
                                </Field>
                                <Field label={words.dialogue} htmlFor={`shot-list-dialogue-${index}`}>
                                  <input id={`shot-list-dialogue-${index}`} value={shot.dialogue} onChange={(event) => updateShot(index, { dialogue: event.target.value })} />
                                </Field>
                                <Field label={words.camera} htmlFor={`shot-list-camera-${index}`}>
                                  <select id={`shot-list-camera-${index}`} value={shot.camera} onChange={(event) => updateShot(index, { camera: event.target.value as Camera })}>
                                    {CAMERAS.map((camera) => <option key={camera} value={camera}>{words[camera]}</option>)}
                                  </select>
                                </Field>
                                <Field label={words.movement} htmlFor={`shot-list-movement-${index}`}>
                                  <select id={`shot-list-movement-${index}`} value={shot.movement} onChange={(event) => updateShot(index, { movement: event.target.value as Movement })}>
                                    {MOVEMENTS.map((movement) => <option key={movement} value={movement}>{words[movement]}</option>)}
                                  </select>
                                </Field>
                                <Field label={words.duration} htmlFor={`shot-list-duration-${index}`}>
                                  <input id={`shot-list-duration-${index}`} type="number" min={1} max={60} value={shot.duration} onChange={(event) => updateShot(index, { duration: Math.max(1, Math.min(60, Number(event.target.value) || 1)) })} />
                                </Field>
                                {shot.source ? (
                                  <Field label={words.source} htmlFor={`shot-list-source-${index}`}>
                                    <textarea id={`shot-list-source-${index}`} rows={2} readOnly value={shot.source} />
                                  </Field>
                                ) : null}
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="sb-exports">
              <button type="button" className="ss-primary" data-shipsite-export="csv" data-export="csv" onClick={doExport}>{words.exportCsv}</button>
              {state === "error" && exportFailure ? <span role="alert">{error}</span> : status ? <span role="status" aria-live="polite">{status}</span> : null}
            </div>
          </div>
        ) : null}
      </ToolFrame>
    </div>
  );
}
