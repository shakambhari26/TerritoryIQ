"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MAX_RECORD_SECONDS, playClip, startRecording, voiceSupported, type Recording } from "@/features/globe/voice";
import { readAnswer } from "../clients/answer";
import { saveDebrief } from "../clients/save";
import { fetchSpeech } from "../clients/speak";
import {
  applicable,
  check,
  describe,
  KIND_NAME,
  KINDS,
  LANG_NAME,
  LANGS,
  todayInIndia,
  type Answer,
  type AnswerValue,
  type Kind,
  type Lang,
  type Question,
} from "../questions";
import { fill, MISSING, UI } from "../ui-text";

/**
 * The rep's debrief screen: language, whom they visited, then one question at a time. Each question is read aloud
 * (Gemini's voice) and answered by speaking, tapping or typing; the answer is shown back as "I understood: ..." and
 * only a confirmed answer moves on. Answers are saved after each one, so a reload resumes; Submit closes the debrief.
 * The recording lives in memory until it is sent and is never stored.
 */

export interface InterviewProps {
  token: string;
  visit: { customerName: string; location: string | null; frontierType: string | null; kind: Kind | null };
  saved: { lang: Lang | null; kind: Kind | null; answers: Answer[] };
  /** Gemini is configured: voice answers and spoken questions work. */
  ai: boolean;
}

type Stage = "lang" | "kind" | "ask" | "review" | "done";
type Answers = Record<string, Answer>;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const valuesOf = (answers: Answers) => Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, a.value]));
/** Where to carry on: the first question that applies and has no answer, or the review when all are answered. */
function nextOpen(kind: Kind, answers: Answers, after = -1): number {
  const list = applicable(kind, valuesOf(answers));
  return list.findIndex((q, i) => i > after && !answers[q.id]);
}

const noSubscribe = () => () => {};

/** Plays spoken text from Gemini's voice; one sound at a time. */
function useSpeaker(token: string, enabled: boolean) {
  const clip = useRef<{ stop(): void } | null>(null);
  const silence = useCallback(() => {
    clip.current?.stop();
    clip.current = null;
  }, []);
  const say = useCallback(
    async (text: string) => {
      if (!enabled || !text) return;
      silence();
      try {
        const res = await fetchSpeech({ token, text });
        if (!res.ok) return;
        const blob = await res.blob();
        silence();
        clip.current = playClip(blob);
      } catch {
        /* the question is on screen; sound is a help, not a must */
      }
    },
    [enabled, silence, token],
  );
  useEffect(() => silence, [silence]);
  return { say, silence };
}

export function Interview({ token, visit, saved, ai }: InterviewProps) {
  const today = useMemo(() => todayInIndia(), []);
  const [lang, setLang] = useState<Lang | null>(saved.lang);
  const [kind, setKind] = useState<Kind | null>(saved.kind ?? visit.kind);
  const [answers, setAnswers] = useState<Answers>(() => Object.fromEntries(saved.answers.map((a) => [a.q, a])));
  const list = useMemo(() => (kind ? applicable(kind, valuesOf(answers)) : []), [kind, answers]);
  const [stage, setStage] = useState<Stage>(() => (!saved.lang ? "lang" : !saved.kind || !saved.answers.length ? "kind" : nextOpen(saved.kind, Object.fromEntries(saved.answers.map((a) => [a.q, a]))) === -1 ? "review" : "ask"));
  const [index, setIndex] = useState(() => (saved.kind ? Math.max(nextOpen(saved.kind, Object.fromEntries(saved.answers.map((a) => [a.q, a]))), 0) : 0));
  const [voiceOn, setVoiceOn] = useState(ai);
  const [notSaved, setNotSaved] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { say, silence } = useSpeaker(token, ai && voiceOn);
  const canRecord = useSyncExternalStore(noSubscribe, () => ai && voiceSupported(), () => false);

  const persist = useCallback(
    async (next: Answers, nextKind: Kind | null, submit: boolean): Promise<string | null> => {
      try {
        const res = await saveDebrief({ token, lang, kind: nextKind, answers: Object.values(next), submit });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setNotSaved(!submit);
          return data.error ?? "not saved";
        }
        setNotSaved(false);
        return null;
      } catch {
        setNotSaved(true);
        return lang ? UI.notSaved[lang] : "not saved";
      }
    },
    [lang, token],
  );

  const chooseLang = (l: Lang) => {
    setLang(l);
    // Resume where the rep stopped; a fresh debrief starts with "Whom did you visit?" (Frontier's type pre-selected).
    if (kind && saved.kind && Object.keys(answers).length) {
      setStage(nextOpen(kind, answers) === -1 ? "review" : "ask");
    } else {
      setStage("kind");
      if (ai && voiceOn) void say(UI.whom[l]);
    }
  };

  const chooseKind = (k: Kind) => {
    const next = k === kind ? answers : {};
    setKind(k);
    setAnswers(next);
    void persist(next, k, false);
    const open = nextOpen(k, next);
    setIndex(Math.max(open, 0));
    setStage(open === -1 ? "review" : "ask");
  };

  const confirm = (answer: Answer) => {
    if (!kind) return;
    silence();
    const merged = { ...answers, [answer.q]: answer };
    // An answer can switch later questions on or off: keep only the ones that still apply.
    const still = new Set(applicable(kind, valuesOf(merged)).map((x) => x.id));
    const kept = Object.fromEntries(Object.entries(merged).filter(([k]) => still.has(k)));
    setAnswers(kept);
    void persist(kept, kind, false);
    const pos = applicable(kind, valuesOf(kept)).findIndex((x) => x.id === answer.q);
    const open = nextOpen(kind, kept, pos);
    if (open === -1) setStage("review");
    else setIndex(open);
  };

  const submit = async () => {
    if (!kind) return;
    silence();
    setSubmitting(true);
    setProblem(null);
    const error = await persist(answers, kind, true);
    setSubmitting(false);
    if (error) {
      setProblem(error);
      return;
    }
    setStage("done");
    if (lang) void say(UI.done[lang]);
    // Tell Frontier's screen (WebView or frame) the debrief is in, so it can close this page. No personal data.
    const message = JSON.stringify({ type: "territoryiq:debrief-submitted" });
    try {
      (window as unknown as { ReactNativeWebView?: { postMessage(m: string): void } }).ReactNativeWebView?.postMessage(message);
      if (window.parent !== window) window.parent.postMessage(message, "*");
    } catch {
      /* not inside Frontier */
    }
  };

  // ---------------------------------------------------------------- screens --
  if (stage === "lang" || !lang) {
    return (
      <Panel>
        <h2 className="text-lg font-semibold text-ink">Choose your language · अपनी भाषा चुनें · আপনার ভাষা বেছে নিন</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {LANGS.map((l) => (
            <BigButton key={l} selected={lang === l} onClick={() => chooseLang(l)}>
              {LANG_NAME[l]}
            </BigButton>
          ))}
        </div>
      </Panel>
    );
  }

  const voiceToggle = ai ? (
    <button
      type="button"
      onClick={() => {
        silence();
        setVoiceOn((v) => !v);
      }}
      className="shrink-0 rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-muted hover:bg-surface-muted"
      aria-pressed={voiceOn}
    >
      {voiceOn ? `🔊 ${UI.voiceOn[lang]}` : `🔇 ${UI.voiceOff[lang]}`}
    </button>
  ) : null;

  if (stage === "kind" || !kind) {
    return (
      <Panel>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold text-ink">{UI.whom[lang]}</h2>
          {voiceToggle}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {KINDS.map((k) => (
            <BigButton key={k} selected={kind === k} onClick={() => chooseKind(k)}>
              <span className="block">{KIND_NAME[k][lang]}</span>
              {visit.kind === k ? (
                <span className="mt-1 block text-xs font-medium text-ink-muted">
                  {UI.fromFrontier[lang]}
                  {visit.frontierType ? `: ${visit.frontierType}` : ""}
                </span>
              ) : null}
            </BigButton>
          ))}
        </div>
        <div className="mt-5">
          <button type="button" onClick={() => setStage("lang")} className="h-11 rounded-xl border border-line px-5 font-semibold text-ink hover:bg-surface-muted">
            {UI.back[lang]}
          </button>
        </div>
      </Panel>
    );
  }

  if (stage === "done") {
    return (
      <Panel>
        <p className="text-2xl" aria-hidden="true">
          ✅
        </p>
        <h2 className="mt-2 text-lg font-semibold text-ink">{UI.done[lang]}</h2>
        <p className="mt-1 text-sm text-ink-muted">{UI.doneHint[lang]}</p>
        <AnswerReview kind={kind} answers={answers} lang={lang} />
      </Panel>
    );
  }

  const q = list[index];
  if (stage === "review" || !q) {
    return (
      <Panel>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold text-ink">{UI.review[lang]}</h2>
          {voiceToggle}
        </div>
        <p className="mt-1 text-sm text-ink-muted">{KIND_NAME[kind][lang]}</p>
        <AnswerReview
          kind={kind}
          answers={answers}
          lang={lang}
          onChange={(qId) => {
            setIndex(Math.max(list.findIndex((x) => x.id === qId), 0));
            setStage("ask");
          }}
        />
        {problem ? <Alert>{problem}</Alert> : null}
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" onClick={() => setStage("kind")} className="h-12 rounded-xl border border-line px-5 font-semibold text-ink hover:bg-surface-muted">
            {UI.back[lang]}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={submitting || list.some((x) => !answers[x.id])}
            className="h-12 flex-1 rounded-xl bg-primary px-5 font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {submitting ? UI.submitting[lang] : UI.submit[lang]}
          </button>
        </div>
      </Panel>
    );
  }

  const had = answers[q.id];
  const start: Draft = had
    ? { value: had.value, heard: had.heard, english: had.english, via: had.via }
    : q.shape.type === "person"
      ? { value: { name: visit.customerName, location: visit.location ?? undefined }, via: "frontier" }
      : { value: {}, via: "tap" };
  return (
    <QuestionStep
      key={`${kind}:${q.id}:${lang}`}
      token={token}
      kind={kind}
      lang={lang}
      q={q}
      position={index + 1}
      total={list.length}
      start={start}
      today={today}
      canRecord={canRecord}
      voice={ai && voiceOn}
      voiceToggle={voiceToggle}
      say={say}
      silence={silence}
      notSaved={notSaved}
      onBack={() => {
        silence();
        if (index === 0) setStage("kind");
        else setIndex(index - 1);
      }}
      onConfirm={confirm}
    />
  );
}

interface Draft {
  value: AnswerValue;
  heard?: string;
  english?: string;
  via: Answer["via"];
}

interface StepProps {
  token: string;
  kind: Kind;
  lang: Lang;
  q: Question;
  position: number;
  total: number;
  start: Draft;
  today: string;
  canRecord: boolean;
  voice: boolean;
  voiceToggle: React.ReactNode;
  say: (text: string) => Promise<void>;
  silence: () => void;
  notSaved: boolean;
  onBack: () => void;
  onConfirm: (a: Answer) => void;
}

/** One question. Mounted afresh for each question (keyed), so its draft starts from the saved answer or the prefill. */
function QuestionStep({ token, kind, lang, q, position, total, start, today, canRecord, voice, voiceToggle, say, silence, notSaved, onBack, onConfirm }: StepProps) {
  const [draft, setDraft] = useState<Draft>(start);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState<null | "listening" | "thinking">(null);
  const [problem, setProblem] = useState<string | null>(null);
  const recording = useRef<Recording | null>(null);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);

  // Read the question aloud (with the name Frontier sent, for "Whom did you meet?") and put focus on it.
  useEffect(() => {
    heading.current?.focus();
    const pre = q.shape.type === "person" && start.value.name ? ` ${describe(q, start.value, lang)}?` : "";
    void say(`${q.ask[lang]}${pre}`);
    return () => {
      recording.current?.cancel();
      if (stopTimer.current) clearTimeout(stopTimer.current);
    };
    // Once per question (this component is keyed by it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function read(input: { audio: string } | { text: string }) {
    setBusy("thinking");
    setProblem(null);
    try {
      const res = await readAnswer({ token, kind, lang, q: q.id, ...input });
      const data = (await res.json()) as { error?: string; heard?: string; english?: string; value?: AnswerValue; ok?: boolean; readback?: string | null };
      if (!res.ok) {
        setProblem(data.error ?? UI.notHeard[lang]);
        return;
      }
      if (!data.heard && "audio" in input) {
        setProblem(UI.notHeard[lang]);
        void say(UI.notHeard[lang]);
        return;
      }
      // Keep what the rep already tapped for fields the reading left empty.
      const filled = Object.fromEntries(Object.entries(data.value ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));
      setDraft((d) => ({
        value: { ...d.value, ...filled },
        heard: data.heard || ("text" in input ? input.text : undefined),
        english: data.english || undefined,
        via: "audio" in input ? "voice" : "typed",
      }));
      if (data.ok && data.readback) void say(`${UI.understood[lang]}: ${data.readback}`);
    } catch {
      setProblem(UI.notSaved[lang]);
    } finally {
      setBusy(null);
    }
  }

  async function finishRecording() {
    if (stopTimer.current) clearTimeout(stopTimer.current);
    const rec = recording.current;
    recording.current = null;
    if (!rec) return;
    setBusy("thinking");
    const wav = await rec.stop();
    if (!wav) {
      setBusy(null);
      setProblem(UI.notHeard[lang]);
      return;
    }
    await read({ audio: wav });
  }

  async function toggleMic() {
    if (recording.current) return finishRecording();
    silence();
    try {
      recording.current = await startRecording();
      setBusy("listening");
      setProblem(null);
      stopTimer.current = setTimeout(() => void finishRecording(), MAX_RECORD_SECONDS * 1000);
    } catch {
      setProblem(UI.micBlocked[lang]);
    }
  }

  const edit = (patch: Partial<AnswerValue>) => setDraft((d) => ({ ...d, value: { ...d.value, ...patch }, via: d.via === "frontier" ? "tap" : d.via }));
  const checked = check(q, draft.value, today);
  const confirm = () => {
    if (!checked.ok) return;
    onConfirm({ q: q.id, value: checked.value, heard: draft.heard, english: draft.english, via: draft.via, at: new Date().toISOString() });
  };

  return (
    <Panel>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
          {fill(UI.questionOf[lang], { n: position, m: total })} · {KIND_NAME[kind][lang]}
        </p>
        {voiceToggle}
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted" aria-hidden="true">
        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${(position / total) * 100}%` }} />
      </div>

      <h2 ref={heading} tabIndex={-1} className="mt-4 text-xl font-semibold leading-snug text-ink outline-none">
        {q.ask[lang]}
      </h2>
      <p className="mt-1 text-sm text-ink-muted">{q.hint[lang]}</p>
      {voice ? (
        <button type="button" onClick={() => void say(q.ask[lang])} className="mt-2 text-xs font-semibold text-primary-ink hover:underline">
          ↻ {UI.hearAgain[lang]}
        </button>
      ) : null}

      {/* Speak */}
      <div className="mt-5">
        {canRecord ? (
          <button
            type="button"
            onClick={() => void toggleMic()}
            disabled={busy === "thinking"}
            aria-pressed={busy === "listening"}
            className={`flex h-16 w-full items-center justify-center gap-3 rounded-2xl text-lg font-semibold text-white transition-colors disabled:opacity-60 ${busy === "listening" ? "bg-red-600 hover:bg-red-700" : "bg-primary hover:bg-primary-hover"}`}
          >
            <span aria-hidden="true">{busy === "listening" ? "⏹" : "🎤"}</span>
            {busy === "listening" ? UI.stop[lang] : busy === "thinking" ? UI.thinking[lang] : UI.speak[lang]}
          </button>
        ) : (
          <p className="rounded-lg bg-surface-muted px-3 py-2 text-sm text-ink-muted">{UI.noVoice[lang]}</p>
        )}
        {busy === "listening" ? (
          <p className="mt-2 text-center text-sm font-medium text-red-700" role="status">
            ● {UI.listening[lang]}
          </p>
        ) : null}
      </div>

      {/* Tap */}
      <div className="mt-5">
        <Editor q={q} value={draft.value} lang={lang} today={today} onEdit={edit} />
      </div>

      {/* Type */}
      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim()) void read({ text: typed.trim() });
        }}
      >
        <label className="sr-only" htmlFor="debrief-typed">
          {UI.typeInstead[lang]}
        </label>
        <input
          id="debrief-typed"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={UI.typeInstead[lang]}
          maxLength={600}
          className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 text-ink placeholder:text-ink-subtle"
        />
        <button type="submit" disabled={!typed.trim() || busy !== null} className="h-11 rounded-xl border border-line px-4 font-semibold text-ink hover:bg-surface-muted disabled:opacity-50">
          {UI.send[lang]}
        </button>
      </form>

      {/* What was understood */}
      <div className="mt-5 rounded-xl border border-line bg-surface-muted p-4" aria-live="polite">
        {draft.heard ? (
          <p className="text-sm text-ink-muted">
            <span className="font-semibold">{UI.youSaid[lang]}:</span> “{draft.heard}”
          </p>
        ) : null}
        <p className="mt-1 text-base text-ink">
          <span className="font-semibold">{UI.understood[lang]}:</span> {describe(q, checked.value, lang) || "—"}
        </p>
        {!checked.ok && hasSomething(draft.value) ? <p className="mt-1 text-sm font-medium text-warn-ink">{MISSING[checked.missing][lang]}</p> : null}
      </div>

      {problem ? <Alert>{problem}</Alert> : null}
      {notSaved ? <p className="mt-2 text-xs text-warn-ink">{UI.notSaved[lang]}</p> : null}

      <div className="mt-5 flex gap-3">
        <button type="button" onClick={onBack} className="h-12 rounded-xl border border-line px-5 font-semibold text-ink hover:bg-surface-muted">
          {UI.back[lang]}
        </button>
        <button type="button" onClick={confirm} disabled={!checked.ok || busy !== null} className="h-12 flex-1 rounded-xl bg-accent px-5 font-semibold text-white hover:bg-accent-ink disabled:opacity-50">
          ✓ {UI.confirm[lang]}
        </button>
      </div>
    </Panel>
  );
}

const hasSomething = (v: AnswerValue) => Object.values(v).some((x) => x !== undefined && x !== "" && !(Array.isArray(x) && x.length === 0));

// ------------------------------------------------------------------ editors --

function Editor({ q, value, lang, today, onEdit }: { q: Question; value: AnswerValue; lang: Lang; today: string; onEdit: (p: Partial<AnswerValue>) => void }) {
  const s = q.shape;
  const input = "h-11 w-full rounded-xl border border-line bg-surface px-3 text-ink";
  const detailBox = (show: boolean) =>
    show ? (
      <label className="mt-3 block text-sm font-medium text-ink">
        {UI.details[lang]}
        <input value={value.detail ?? ""} onChange={(e) => onEdit({ detail: e.target.value })} maxLength={300} className={`${input} mt-1`} />
      </label>
    ) : null;
  switch (s.type) {
    case "person":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium text-ink">
            {UI.name[lang]}
            <input value={value.name ?? ""} onChange={(e) => onEdit({ name: e.target.value })} maxLength={120} className={`${input} mt-1`} />
          </label>
          <label className="block text-sm font-medium text-ink">
            {UI.location[lang]}
            <input value={value.location ?? ""} onChange={(e) => onEdit({ location: e.target.value })} maxLength={120} className={`${input} mt-1`} />
          </label>
        </div>
      );
    case "choice": {
      const opt = s.options.find((o) => o.id === value.choice);
      return (
        <div>
          <div className="flex flex-wrap gap-2">
            {s.options.map((o) => (
              <Chip key={o.id} selected={value.choice === o.id} onClick={() => onEdit({ choice: o.id })}>
                {o.label[lang]}
              </Chip>
            ))}
          </div>
          {detailBox(Boolean(opt?.detail))}
        </div>
      );
    }
    case "multi": {
      const chosen = value.choices ?? [];
      const toggle = (id: string) => {
        const o = s.options.find((x) => x.id === id);
        if (o?.exclusive) return onEdit({ choices: chosen.includes(id) ? [] : [id] });
        const rest = chosen.filter((c) => !s.options.find((x) => x.id === c)?.exclusive);
        onEdit({ choices: rest.includes(id) ? rest.filter((c) => c !== id) : [...rest, id] });
      };
      return (
        <div>
          <div className="flex flex-wrap gap-2">
            {s.options.map((o) => (
              <Chip key={o.id} selected={chosen.includes(o.id)} onClick={() => toggle(o.id)}>
                {o.label[lang]}
              </Chip>
            ))}
          </div>
          {detailBox(chosen.some((id) => s.options.find((o) => o.id === id)?.detail))}
        </div>
      );
    }
    case "quantity":
      return (
        <div className="flex gap-2">
          <label className="block flex-1 text-sm font-medium text-ink">
            {UI.tonnes[lang]}
            <input type="number" inputMode="decimal" min={0} step="any" value={value.number ?? ""} onChange={(e) => onEdit({ number: e.target.value === "" ? undefined : Number(e.target.value), unit: value.unit ?? "MT" })} className={`${input} mt-1`} />
          </label>
          <div className="flex items-end gap-2">
            {(["MT", "Kg"] as const).map((u) => (
              <Chip key={u} selected={value.unit === u} onClick={() => onEdit({ unit: u })}>
                {u === "Kg" ? "kg" : u}
              </Chip>
            ))}
          </div>
        </div>
      );
    case "count":
      return (
        <div className="flex items-center gap-2">
          <button type="button" aria-label="−1" onClick={() => onEdit({ number: Math.max((value.number ?? 0) - 1, 0) })} className="h-11 w-11 rounded-xl border border-line text-xl font-semibold text-ink hover:bg-surface-muted">
            −
          </button>
          <input type="number" inputMode="numeric" min={0} step={1} aria-label={q.hint[lang]} value={value.number ?? ""} onChange={(e) => onEdit({ number: e.target.value === "" ? undefined : Math.round(Number(e.target.value)) })} className={`${input} w-28 text-center text-lg`} />
          <button type="button" aria-label="+1" onClick={() => onEdit({ number: (value.number ?? 0) + 1 })} className="h-11 w-11 rounded-xl border border-line text-xl font-semibold text-ink hover:bg-surface-muted">
            +
          </button>
        </div>
      );
    case "yesno": {
      const follow = value.yes === undefined ? undefined : value.yes ? s.ifYes : s.ifNo;
      return (
        <div>
          <div className="flex gap-2">
            <Chip selected={value.yes === true} onClick={() => onEdit({ yes: true, number: undefined, detail: undefined, unit: s.ifYes === "inr" ? "INR" : s.ifYes === "mt" ? "MT" : undefined })}>
              {UI.yes[lang]}
            </Chip>
            <Chip selected={value.yes === false} onClick={() => onEdit({ yes: false, number: undefined, detail: undefined, unit: s.ifNo === "inr" ? "INR" : s.ifNo === "mt" ? "MT" : undefined })}>
              {UI.no[lang]}
            </Chip>
          </div>
          {follow === "reason" ? (
            <label className="mt-3 block text-sm font-medium text-ink">
              {UI.reason[lang]}
              <input value={value.detail ?? ""} onChange={(e) => onEdit({ detail: e.target.value })} maxLength={300} className={`${input} mt-1`} />
            </label>
          ) : null}
          {follow === "mt" || follow === "inr" ? (
            <div className="mt-3 flex gap-2">
              <label className="block flex-1 text-sm font-medium text-ink">
                {follow === "inr" ? UI.amount[lang] : UI.tonnes[lang]}
                <input type="number" inputMode="decimal" min={0} step="any" value={value.number ?? ""} onChange={(e) => onEdit({ number: e.target.value === "" ? undefined : Number(e.target.value) })} className={`${input} mt-1`} />
              </label>
              {follow === "mt" ? (
                <div className="flex items-end gap-2">
                  {(["MT", "Kg"] as const).map((u) => (
                    <Chip key={u} selected={(value.unit ?? "MT") === u} onClick={() => onEdit({ unit: u })}>
                      {u === "Kg" ? "kg" : u}
                    </Chip>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      );
    }
    case "date":
      return (
        <div>
          <div className="flex flex-wrap gap-2">
            <Chip selected={value.date === addDays(today, 1)} onClick={() => onEdit({ date: addDays(today, 1) })}>
              {UI.tomorrow[lang]}
            </Chip>
            <Chip selected={value.date === addDays(today, 2)} onClick={() => onEdit({ date: addDays(today, 2) })}>
              {UI.inTwoDays[lang]}
            </Chip>
            <Chip selected={value.date === addDays(today, 7)} onClick={() => onEdit({ date: addDays(today, 7) })}>
              {UI.nextWeek[lang]}
            </Chip>
          </div>
          <input type="date" aria-label={q.hint[lang]} min={addDays(today, -7)} max={addDays(today, 366)} value={value.date ?? ""} onChange={(e) => onEdit({ date: e.target.value || undefined })} className={`${input} mt-3 max-w-xs`} />
        </div>
      );
    case "text":
      return <textarea aria-label={q.hint[lang]} value={value.text ?? ""} onChange={(e) => onEdit({ text: e.target.value })} maxLength={300} rows={2} className="w-full rounded-xl border border-line bg-surface p-3 text-ink" />;
  }
}

function AnswerReview({ kind, answers, lang, onChange }: { kind: Kind; answers: Record<string, Answer>; lang: Lang; onChange?: (q: string) => void }) {
  const values = Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, a.value]));
  return (
    <ol className="mt-4 divide-y divide-line rounded-xl border border-line">
      {applicable(kind, values).map((q, i) => {
        const a = answers[q.id];
        return (
          <li key={q.id} className="flex items-start gap-3 p-3">
            <span className="mt-0.5 w-5 shrink-0 text-xs font-semibold text-ink-subtle">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-ink-muted">{q.ask[lang]}</p>
              <p className="font-semibold text-ink">{a ? describe(q, a.value, lang) : "—"}</p>
            </div>
            {onChange ? (
              <button type="button" onClick={() => onChange(q.id)} className="shrink-0 rounded-lg px-2 py-1 text-sm font-semibold text-primary-ink hover:bg-primary-soft">
                {UI.change[lang]}
              </button>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

// -------------------------------------------------------------------- parts --

function Panel({ children }: { children: React.ReactNode }) {
  return <section className="rounded-card bg-surface p-5 shadow-card sm:p-6">{children}</section>;
}

function BigButton({ children, selected, onClick }: { children: React.ReactNode; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`min-h-16 rounded-2xl border-2 px-4 py-3 text-left text-base font-semibold transition-colors ${selected ? "border-primary bg-primary-soft text-primary-ink" : "border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-muted"}`}
    >
      {children}
    </button>
  );
}

function Chip({ children, selected, onClick }: { children: React.ReactNode; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`min-h-11 rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${selected ? "border-primary bg-primary text-white" : "border-line bg-surface text-ink hover:bg-surface-muted"}`}
    >
      {selected ? "✓ " : ""}
      {children}
    </button>
  );
}


function Alert({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="mt-3 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-sm text-warn-ink">
      {children}
    </p>
  );
}
