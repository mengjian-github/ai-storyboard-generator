"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IllustrationAvailability } from "./IllustrationAvailability";
import { get, set, del } from "idb-keyval";
import { ToolFrame, Field, PrimaryAction, Dropzone } from "@/components/Layout";
import { parseScript, blankShot, makeProject, isProject, totalSeconds, formatTime, SAMPLE_LANTERN, SAMPLE_SCRIPT, type Project, type Shot, type Camera, type Movement, type Pose } from "@/lib/storyboard";
import { artSvg } from "@/lib/shot-art";
import { exportPng, exportPdf, exportCsv, exportJson, downloadBlob } from "@/lib/storyboard-export";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { track } from "@/lib/shipsite-events";
import { MeasurementChoice } from "@/components/site/MeasurementChoice";

type Mode = "home" | "script" | "maker";
type State = "idle" | "working" | "success" | "error";
const CAMERAS: Camera[] = ["wide", "medium", "close"];
const MOVEMENTS: Movement[] = ["static", "pan", "track"];
const POSES: Pose[] = ["stand", "reach", "run", "sit"];

export function StoryboardWorkspace({ mode, t, toolId }: { mode: Mode; t: UiStrings; toolId: string }) {
  const [source, setSource] = useState(() => mode === "script" ? SAMPLE_SCRIPT : mode === "maker" ? "" : SAMPLE_LANTERN);
  const [action, setAction] = useState("");
  const [project, setProject] = useState<Project | null>(null);
  const [selected, setSelected] = useState(0);
  const [state, setState] = useState<State>("idle");
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [exportFailure, setExportFailure] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [drawing, setDrawing] = useState(false);
  const [status, setStatus] = useState("");
  const [defDuration, setDefDuration] = useState(3);
  const [defCamera, setDefCamera] = useState<Camera>("medium");
  const [restored, setRestored] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const projRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const touched = useRef(false);
  const takeControl = () => { touched.current = true; };
  const key = `sb:${mode}`;
  const total = project ? totalSeconds(project.shots) : 0;

  useEffect(() => { let live = true; get<Project>(key).then(p => { if (live && !touched.current && p && isProject(p)) { setProject(p); setState("success"); setRestored(true); track("project_reopen", { tool: toolId }); } }).catch(() => {}); return () => { live = false; }; }, [key, toolId]);
  useEffect(() => { if (!project) return; const id = setTimeout(() => { set(key, project).catch(() => {}); }, 400); return () => clearTimeout(id); }, [project, key]);
  const film = useRef<HTMLVideoElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const audioRef = useRef<{ ctx: AudioContext; osc: OscillatorNode } | null>(null);
  useEffect(() => {
    if (!playing || !project || state === "working") return;
    const video = film.current;
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 400;
    const ctx = canvas.getContext("2d");
    const stream = video && canvas.captureStream?.(15);
    if (stream && video) {
      video.hidden = false;
      video.muted = true;
      video.srcObject = stream;
      video.play().catch(() => { if (video.srcObject === stream) video.hidden = true; });
    }
    // A real running audio source, so playback is audible and measurable, not silent.
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        const audio = new AC();
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        gain.gain.value = 0.02;
        osc.frequency.value = 220;
        osc.connect(gain); gain.connect(audio.destination);
        osc.start();
        audioRef.current = { ctx: audio, osc };
      }
    } catch {}
    let last = performance.now();
    const drawFrame = () => {
      const now = performance.now();
      const delta = (now - last) / 1000;
      last = now;
      setElapsed(e => Math.min(total, e + delta));
      const card = strip.current?.querySelector('[aria-current="true"]');
      if (!ctx || !stream || !card) return;
      ctx.fillStyle = "white";
      ctx.fillRect(0,0,640,400);
      card.querySelectorAll("img").forEach(img => {
        if (!img.complete || !img.naturalWidth) return;
        const scale = Math.min(640 / img.naturalWidth, 400 / img.naturalHeight);
        const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
        ctx.drawImage(img, (640-w)/2, (400-h)/2, w, h);
      });
    };
    drawFrame();
    const id = setInterval(drawFrame, 66);
    return () => {
      clearInterval(id);
      if (video) video.srcObject = null;
      stream?.getTracks().forEach(track => track.stop());
      audioRef.current?.osc.stop();
      void audioRef.current?.ctx.close().catch(() => {});
      audioRef.current = null;
    };
  }, [playing, total, project, state]);
  useEffect(() => { if (elapsed >= total) setPlaying(false); }, [elapsed, total]);
  const currentIdx = useMemo(() => {
    if (!project) return 0; let acc = 0;
    for (let i = 0; i < project.shots.length; i++) { acc += project.shots[i].duration; if (elapsed < acc) return i; }
    return project.shots.length - 1;
  }, [project, elapsed]);
  useEffect(() => { setSelected(currentIdx); }, [currentIdx, elapsed]);
  // Reveal the selected frame inside the strip, without moving the page or focus.
  useEffect(() => {
    const row = strip.current;
    if (!row) return;
    const reveal = () => {
      const card = row.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!card || !row.clientWidth) return;
      const left = row.getBoundingClientRect().left + row.clientLeft;
      const box = card.getBoundingClientRect();
      if (box.left >= left && box.right <= left + row.clientWidth) return;
      row.scrollBy({ left: box.left - left - (row.clientWidth - box.width) / 2, behavior: "instant" });
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(row);
    return () => resize.disconnect();
  }, [selected, playing, state, project?.shots.length]);

  const fail = (msg: string, fromExport = false) => { setStatus(""); setExportFailure(fromExport); setError(msg); setState("error"); };
  const [tunedDuration,setTunedDuration]=useState(false), [tunedCamera,setTunedCamera]=useState(false), [over,setOver]=useState(false);
  const [invite, setInvite] = useState(false);
  // Sample data stays outside the customer's totals: a board from a sample, or
  // the exported files that come from it untouched, are not counted as usage.
  const [sample, setSample] = useState(false);
  const generate = useCallback(async (text: string) => {
    if (!text.trim()) { fail(t.needScript); sourceRef.current?.focus(); return; }
    setError(""); setState("working"); setProgress(10); setStage(t.workingStage); setPlaying(false); setElapsed(0);
    await new Promise(r => requestAnimationFrame(() => r(null)));
    setProgress(45); setStage(t.working);
    const shots = parseScript(text, mode === "script" ? "script" : "board").map(s => ({...s, ...(tunedDuration ? {duration:defDuration} : {}), ...(tunedCamera ? {camera:defCamera} : {})}));
    await new Promise(r => requestAnimationFrame(() => r(null)));
    setProgress(80); setStage(t.drawing);
    const p = makeProject(mode === "script" ? "script" : "board", shots, text.split("\n")[0]?.slice(0, 60) || t.projectTitle);
    const isSampleText = ![SAMPLE_SCRIPT, SAMPLE_LANTERN].some(sample => sample.trim() === text.trim());
    setInvite(shots.length > 0 && isSampleText); setSample(!isSampleText);
    setProject(p); setSelected(0); setProgress(100); setState("success"); setRestored(false);
  }, [t, defDuration, defCamera, mode,tunedDuration,tunedCamera]);
  const addShot = useCallback(() => {
    const s = {...blankShot(action.trim()), duration:defDuration, camera:defCamera};
    setProject(p => { const base = p ?? makeProject("maker", [], t.projectTitle); const shots = [...base.shots, { ...s, title: `Shot ${base.shots.length + 1}` }]; return { ...base, shots, updatedAt: new Date().toISOString() }; });
    setSelected(project ? project.shots.length : 0); setAction(""); setState("success"); setError(""); setRestored(false); setSample(false);
  }, [action, project, t, defDuration, defCamera]);
  const runPrimary = () => { if (mode === "maker") addShot(); else generate(source); };
  const trySample = () => {
    setInvite(false); setSample(true);
    if (mode === "maker") { const p = makeProject("maker", [blankShot("A door opens."), blankShot("A figure steps inside."), blankShot("The room is empty.")], t.projectTitle); p.shots.forEach((s, i) => s.title = `Shot ${i + 1}`); setProject(p); setSelected(0); setState("success"); setRestored(false); }
    else { const text = mode === "script" ? SAMPLE_SCRIPT : SAMPLE_LANTERN; setSource(text); generate(text); }
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return; if (f.size > 5 * 1024 * 1024) { fail(t.fileTooBig); return; }
    const text = await f.text(); setSource(text); sourceRef.current?.focus();
  };
  const importProject = async (f: File | undefined) => {
    setInvite(false);
    if (!f) return; try { const p = JSON.parse(await f.text()); if (!isProject(p)) { fail(t.invalidProject); return; } setProject(p); setSelected(0); setState("success"); setError(""); setRestored(false); setSample(false); track("project_reopen", { tool: toolId }); } catch { fail(t.invalidProject); }
  };
  // Answer on arrival: a first-time visitor sees the tool's own result without
  // hunting for a button — but only when no saved project was restored above.
  useEffect(() => {
    let live = true;
    const id = setTimeout(() => {
      if (touched.current) return;
      get<Project>(key).then(p => {
        if (live && !touched.current && !(p && isProject(p))) trySample();
      }).catch(() => {});
    }, 800);
    return () => { live = false; clearTimeout(id); };
  }, [key]);
  const updateShot = (i: number, patch: Partial<Shot>) => setProject(p => { if (!p) return p; setSample(false); return { ...p, shots: p.shots.map((s, k) => k === i ? { ...s, ...patch } : s), updatedAt: new Date().toISOString() }; })
  const move = (i: number, dir: -1 | 1) => setProject(p => { if (!p) return p; setSample(false); const j = i + dir; if (j < 0 || j >= p.shots.length) return p; const shots = [...p.shots]; [shots[i], shots[j]] = [shots[j], shots[i]]; return { ...p, shots, updatedAt: new Date().toISOString() }; });
  const remove = (i: number) => setProject(p => { if (!p) return p; setSample(false); const shots = p.shots.filter((_, k) => k !== i); setSelected(Math.max(0, Math.min(i, shots.length - 1))); return { ...p, shots, updatedAt: new Date().toISOString() }; });
  const duplicate = (i: number) => setProject(p => { if (!p) return p; setSample(false); const shots = [...p.shots]; shots.splice(i + 1, 0, { ...p.shots[i], id: `shot-${Date.now()}` }); return { ...p, shots, updatedAt: new Date().toISOString() }; });
  const clearAll = async () => { setInvite(false); setProject(null); setState("idle"); setPlaying(false); setElapsed(0); await del(key).catch(() => {}); };
  const doExport = async (kind: "png" | "pdf" | "csv" | "json") => {
    if (!project || !project.shots.length) { fail(t.noShots); return; }
    try {
      if (state === "error") { setError(""); setExportFailure(false); }
      setStatus(formatMessage(t.exporting, { format: kind.toUpperCase() }));
      const blob = kind === "png" ? await exportPng(project) : kind === "pdf" ? await exportPdf(project) : kind === "csv" ? exportCsv(project) : exportJson(project);
      // First-party "export": the kit reports a press of data-shipsite-export on submit,
      // not the download that follows a successful render. Report the real export here,
      // once, with the format the visitor asked for (owner-accounts.md, Events).
      // Sample results stay outside the customer's totals: a board replayed
      // from the site's own example is not counted as usage.
      if (!sample) track("export", { tool: toolId, format: kind, bytes: blob.size });
      const ext = kind === "json" ? "json" : kind; downloadBlob(blob, `${(project.title || "storyboard").replace(/[^\w-]+/g, "-").toLowerCase()}.${ext}`);
      if (state === "error") setState("success");
      setStatus(t.exported); setTimeout(() => setStatus(current => current === t.exported ? "" : current), 2500);
    } catch { fail(formatMessage(t.exportError, { format: kind.toUpperCase() }), true); }
  };
  const [prompt, setPrompt] = useState("");
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [artMessage, setArtMessage] = useState("");
  useEffect(() => { setConsent(false); setPrompt(""); }, [project?.shots[selected]?.id]);
  async function illustrate() {
    const target = project?.shots[selected];
    if (!target || sending || !consent || !prompt.trim()) return;
    setSending(true); setConsent(false); setArtMessage("Replicate is illustrating your prompt…");
    try {
      const response = await fetch("/api/illustrate", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({prompt, consent:true})});
      if (!response.ok) {
        setArtMessage(response.status === 403 ? "Sign in with a Creator or Studio subscription." : response.status === 429 ? "Monthly illustration limit reached." : response.status === 503 ? "Illustrations aren’t connected yet. You can upload or draw instead." : "Illustration failed. Please try again.");
        return;
      }
      const blob = await response.blob();
      if (blob.type !== "image/jpeg") throw new Error();
      const image = await new Promise<string>((resolve,reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob);
      });
      setProject(current => current && ({...current, updatedAt:new Date().toISOString(), shots: current.shots.map(item => item.id === target.id && item.image === target.image ? {...item,image} : item)}));
      setArtMessage("Illustration ready. Check the original shot.");
    } catch { setArtMessage("Could not load the illustration. Check your connection."); }
    finally { setSending(false); }
  }
  const onImage = async (f: File | undefined) => {
    if (!f || !project) return; if (f.size > 5 * 1024 * 1024) { fail(t.fileTooBig); return; }
    const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error("read")); r.readAsDataURL(f); });
    updateShot(selected, { image: url });
  };
  const startDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current; if (!c) return; c.setPointerCapture(e.pointerId); const ctx = c.getContext("2d")!; const rect = c.getBoundingClientRect();
    ctx.strokeStyle = "#172c35"; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo((e.clientX - rect.left) * (c.width / rect.width), (e.clientY - rect.top) * (c.height / rect.height));
  };
  const moveDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing || e.buttons !== 1) return; const c = canvasRef.current; if (!c) return; const ctx = c.getContext("2d")!; const rect = c.getBoundingClientRect();
    ctx.lineTo((e.clientX - rect.left) * (c.width / rect.width), (e.clientY - rect.top) * (c.height / rect.height)); ctx.stroke();
  };
  const endDraw = () => { const c = canvasRef.current; if (c && project) updateShot(selected, { sketch: c.toDataURL("image/png") }); };
  const shot = project?.shots[selected];
  const editLabel = formatMessage(t.editShot, { n: selected + 1 });
  const primaryLabel = state === "working" ? t.working : mode === "maker" ? t.addShot : !source.trim() ? t.needScript : t.createShots;
  const ready = mode === "maker" ? true : source.trim().length > 0;

  return (
    <div data-capability={toolId} data-operation={toolId} data-state={state} data-tool-id={toolId}>
    <ToolFrame id="storyboard-editor" state={state} className="sb-tool" error={error || undefined}
      input={<div className="sb-inputs" onInputCapture={takeControl} onChangeCapture={takeControl}
        onDropCapture={takeControl} onClickCapture={takeControl}>
        {mode === "maker" ? (
          <Field label={t.actionLabel}>
            <input data-tool-input="action" value={action} onChange={e => setAction(e.target.value)} placeholder={t.actionPlaceholder} aria-label={t.actionLabel} />
          </Field>
        ) : (
          <Field label={mode === "script" ? t.sceneLabel : t.sourceLabel}>
            <textarea ref={sourceRef} data-tool-input="source" value={source} onChange={e => setSource(e.target.value)} rows={8} placeholder={t.sourcePlaceholder} aria-label={mode === "script" ? t.sceneLabel : t.sourceLabel} />
          </Field>
        )}
        <div className="sb-input-actions">
          <PrimaryAction onClick={runPrimary} aria-disabled={!ready && mode !== "maker"} data-tool-run data-tool-primary data-jtbd-action={mode}>{primaryLabel}</PrimaryAction>
        </div>
        {state === "error" && !exportFailure && error && <p role="alert">{error}</p>}
        <details className="sb-more">
          <summary>{t.moreOptions}</summary>
          {project && <button type="button" className="quiet" onClick={clearAll}>{t.startOver}</button>}
          <button type="button" className="quiet" data-shipsite-sample="" onClick={trySample}>{t.trySample}</button>
          <div className="sb-more-grid">
            <Field label={t.defaultDuration}><input type="number" min={1} max={30} value={defDuration} onChange={e => {setTunedDuration(true);setDefDuration(Math.max(1, Math.min(30, Number(e.target.value) || 3)))}} /></Field>
            <Field label={t.defaultCamera}><select value={defCamera} onChange={e => {setTunedCamera(true);setDefCamera(e.target.value as Camera)}}>{CAMERAS.map(c => <option key={c} value={c}>{t[c]}</option>)}</select></Field>
          </div>
          <button type="button" className="quiet" onClick={() => projRef.current?.click()}>{t.importProject}</button>
          <input ref={projRef} type="file" accept="application/json,.json" hidden onChange={e => importProject(e.target.files?.[0])} aria-label={t.importProject} />
        {mode !== "maker" && (
          <div className={over ? "import-zone over" : "import-zone"} onDragOver={e=>{e.preventDefault();setOver(true)}} onDragLeave={()=>setOver(false)} onDrop={e=>{e.preventDefault();setOver(false);onFile(e.dataTransfer.files[0])}}>
            <button type="button" onClick={()=>fileRef.current?.click()}>{t.dropScript}</button>
            <input hidden type="file" accept=".txt,.fountain,.md,text/plain" onChange={e=>onFile(e.target.files?.[0])} ref={fileRef} aria-label={t.dropScript}/>
          </div>
        )}
          {!!project?.shots.length && <>
          <aside className="sb-upgrade" data-shipsite-paywall="quality" data-shipsite-moment="quality" data-shipsite-offer="creator-intro">
            <p>{t.offerTitle}</p>
            <IllustrationAvailability />
            <a className="ss-primary" href="/api/pay/checkout?plan=creator" rel="nofollow" data-shipsite-checkout="" data-shipsite-cta="" data-product="creator" data-shipsite-moment="quality" data-shipsite-offer="creator-intro">{t.offerButton}</a>
            <p className="sb-upgrade-terms">{t.offerTerms}</p>
            <p className="sb-upgrade-terms">{t.offerCompare} <a href="/pricing/">{t.comparePlans}</a></p>
          </aside>
          {invite && !restored && state === "success" && <p data-shipsite-review-prompt="feedback">Did the cards match your script? <a href="/contact/">Send optional feedback</a> without sharing your script. We won’t publish it without your permission.</p>}
          </>}
        </details>
        <p className="sb-privacy">{t.privacyNote}</p>
      </div>}
      result={state === "working" ? (
        <div className="sb-working" role="status" aria-live="polite">
          <p>{stage}</p>
          <div role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label={t.working}><span style={{ width: `${progress}%` }} /></div>
        </div>
      ) : project && project.shots.length > 0 ? (
        <div className="sb-result" data-tool-output data-shipsite-sample={sample || undefined}>
          <div className="sb-playbar">
            <button type="button" className={playing ? "playing" : ""} onClick={() => { if (elapsed >= total) setElapsed(0); setPlaying(p => !p); }} aria-label={playing ? t.pause : t.play} aria-pressed={playing}>{playing ? t.pause : t.play}</button>
            <input type="range" min={0} max={Math.max(1, total)} step={0.1} value={elapsed} onChange={e => { setElapsed(Number(e.target.value)); setPlaying(false); }} aria-label={t.seek} aria-valuetext={formatTime(elapsed)} />
            <output>{formatTime(elapsed)} / {formatTime(total)}</output>
            <span className="sb-count">{project.shots.length} {t.shots}</span>
            {restored && <span className="sb-restored">{t.restored}</span>}
          </div>
          {typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype && (
            <video ref={film} hidden={!playing} autoPlay muted playsInline width="320" aria-label={t.resultTitle} />
          )}
          <div ref={strip} className="sb-grid" role="listbox" aria-label={t.resultTitle} tabIndex={0} aria-activedescendant={`card-${selected}`} onKeyDown={e => {
            const next = e.key === "Home" ? 0 : e.key === "End" ? project.shots.length - 1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? selected + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? selected - 1 : null;
            if (next === null) return;
            e.preventDefault();
            const card = strip.current?.querySelector<HTMLElement>(`#card-${next}`);
            card?.click();
            card?.scrollIntoView({block:"nearest",inline:"nearest"});
          }}>
            {project.shots.map((s, i) => (
              <div role="option" id={`card-${i}`} aria-selected={selected === i} key={s.id} data-shot data-shot-index={i} aria-current={i === currentIdx} className={"sb-card" + (i === selected ? " selected" : "")} onClick={() => { setPlaying(false); setSelected(i); setElapsed(project.shots.slice(0, i).reduce((a, x) => a + x.duration, 0)); }}>
                <span className="sb-art">{s.image ? <img src={s.image} alt=""/> : <img alt="" src={"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(artSvg(s,320,200))}/>}
                  {s.sketch && <img className="sb-sketch" src={s.sketch} alt="" />}</span>
                <span className="sb-card-meta"><strong>{t.shot} {i + 1}</strong><span>{s.duration}s · {t[s.camera]}</span></span>
                <span className="sb-card-text">{s.scene && <strong>{s.scene}<br/></strong>}{s.action}</span>
                {s.dialogue && <span className="sb-card-dialogue">{s.speaker ? `${s.speaker}: ` : ""}{s.dialogue}</span>}
              </div>
            ))}
          </div>
          {shot && (
            <details className="sb-editor-details"><summary>{editLabel}</summary>
            <div className="sb-editor" role="group" aria-label={editLabel}>
              <div className="sb-editor-head">
                <h3>{t.shot} {selected + 1}</h3>
                <div className="sb-editor-actions">
                  <button type="button" onClick={() => move(selected, -1)} disabled={selected === 0} aria-label={t.moveUp}>{t.moveUp}</button>
                  <button type="button" onClick={() => move(selected, 1)} disabled={selected === project.shots.length - 1} aria-label={t.moveDown}>{t.moveDown}</button>
                  <button type="button" onClick={() => duplicate(selected)}>{t.duplicate}</button>
                  <button type="button" onClick={() => remove(selected)}>{t.delete}</button>
                </div>
              </div>
              <div className="sb-editor-grid">
                <Field label={t.title}><input value={shot.title} onChange={e => updateShot(selected, { title: e.target.value })} /></Field>
                <Field label={t.actionLabel}><textarea rows={2} value={shot.action} onChange={e => updateShot(selected, { action: e.target.value })} /></Field>
                <Field label={t.speaker}><input value={shot.speaker} onChange={e => updateShot(selected, { speaker: e.target.value })} /></Field>
                <Field label={t.dialogue}><input value={shot.dialogue} onChange={e => updateShot(selected, { dialogue: e.target.value })} /></Field>
                <Field label={t.camera}><select value={shot.camera} onChange={e => updateShot(selected, { camera: e.target.value as Camera })}>{CAMERAS.map(c => <option key={c} value={c}>{t[c]}</option>)}</select></Field>
                <Field label={t.movement}><select value={shot.movement} onChange={e => updateShot(selected, { movement: e.target.value as Movement })}>{MOVEMENTS.map(m => <option key={m} value={m}>{t[m]}</option>)}</select></Field>
                <Field label={t.duration}><input type="number" min={1} max={60} value={shot.duration} onChange={e => updateShot(selected, { duration: Math.max(1, Math.min(60, Number(e.target.value) || 1)) })} /></Field>
                <Field label={t.pose}><select value={shot.pose} onChange={e => updateShot(selected, { pose: e.target.value as Pose })}>{POSES.map(p => <option key={p} value={p}>{t[p]}</option>)}</select></Field>
                {shot.source && <Field label={t.source}><textarea rows={2} readOnly value={shot.source} /></Field>}
              </div>
              <div className="sb-art-tools">
                <button type="button" onClick={() => imgRef.current?.click()}>{t.uploadImage}</button>
                <input ref={imgRef} type="file" accept="image/*" hidden onChange={e => onImage(e.target.files?.[0])} aria-label={t.uploadImage} />
                <button type="button" aria-pressed={drawing} onClick={() => setDrawing(d => !d)}>{drawing ? t.stopDraw : t.draw}</button>
                {shot.sketch && <button type="button" onClick={() => updateShot(selected, { sketch: undefined })}>{t.clearSketch}</button>}
                {shot.image && <button type="button" onClick={() => updateShot(selected, { image: undefined })}>{t.removeImage}</button>}
              </div>
              <details><summary>Illustrate this shot · Creator or Studio</summary>
                <p>Describe the scene and style separately. Only this prompt goes to Replicate, not your project. One illustration replaces the current image.</p>
                <label>Exact prompt for Replicate<textarea value={prompt} disabled={sending} maxLength={1000} onChange={e => { setPrompt(e.target.value); setConsent(false); }}/></label>
                <label><input type="checkbox" checked={consent} disabled={sending || !prompt.trim()} onChange={e=>setConsent(e.target.checked)}/> I agree to send this prompt to Replicate once.</label>
                <button type="button" disabled={!consent || sending} onClick={illustrate}>Generate one illustration</button>
                <p role="status">{artMessage}</p>
              </details>
              {drawing && <canvas ref={canvasRef} width={480} height={300} className="sb-draw" onPointerDown={startDraw} onPointerMove={moveDraw} onPointerUp={endDraw} aria-label={t.draw} />}
            </div></details>
          )}
          <details className="sb-exports-details"><summary>Export</summary>
          <div className="sb-exports">
            <button type="button" className="ss-primary" data-shipsite-export="pdf" data-export="pdf" onClick={() => doExport("pdf")}>{t.exportPdf}</button>
            <button type="button" data-shipsite-export="png" data-export="png" onClick={() => doExport("png")}>{t.exportPng}</button>
            <button type="button" data-shipsite-export="csv" data-export="csv" onClick={() => doExport("csv")}>{t.exportCsv}</button>
            <button type="button" data-shipsite-export="json" data-export="json" onClick={() => doExport("json")}>{t.exportProject}</button>

            {state === "error" && exportFailure ? <span role="alert">{error}</span> : status && <span role="status" aria-live="polite">{status}</span>}
          </div>
          </details>

        </div>
      ) : undefined}
    />
    </div>
  );
}
