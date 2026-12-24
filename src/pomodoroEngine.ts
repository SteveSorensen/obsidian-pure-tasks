import {
  DEFAULT_POMODORO_SETTINGS,
  PomodoroPhase,
  PomodoroSessionEntry,
  PomodoroSettings,
  PureTask,
} from "./types";
import { todayISO } from "./recurrence";

export type PomodoroStatus = "idle" | "running" | "paused";

export type PomodoroFocusTarget =
  | { kind: "general" }
  | {
      kind: "task";
      taskId: string;
      filePath: string;
      title: string;
      projectName: string;
      tags: string[];
    };

export interface PomodoroSnapshot {
  phase: PomodoroPhase;
  status: PomodoroStatus;
  remainingSec: number;
  totalSec: number;
  completedWorkInCycle: number;
  todayWorkCount: number;
  dailyGoal: number;
  target: PomodoroFocusTarget;
  settings: PomodoroSettings;
}

export function formatPomodoroTime(totalSec: number): string {
  const safe = Math.max(0, Math.ceil(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function playPomodoroChime(isBreakStarting: boolean, volume = 0.6): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const gainLevel = Math.max(0.05, Math.min(1, volume)) * 0.22;

    // Gentle two-note harmonic bell: descending warm chime for break, ascending bright chime for focus
    const freqs = isBreakStarting ? [659.25, 523.25] : [523.25, 659.25];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.22);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.22);
      gain.gain.exponentialRampToValueAtTime(gainLevel, now + idx * 0.22 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.22 + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.22);
      osc.stop(now + idx * 0.22 + 0.6);
    });

    window.setTimeout(() => {
      void ctx.close();
    }, 1200);
  } catch {
    // Ignore audio context restrictions if blocked
  }
}

export class PomodoroEngine {
  private getSettings: () => PomodoroSettings;
  private getLog: () => PomodoroSessionEntry[];
  private onLogSession: (entry: PomodoroSessionEntry) => Promise<void>;

  private phase: PomodoroPhase = "work";
  private status: PomodoroStatus = "idle";
  private totalSec: number;
  private remainingSec: number;
  private endTimestampMs = 0;
  private sessionStartedAt = 0;
  private completedWorkInCycle = 0;
  private target: PomodoroFocusTarget = { kind: "general" };

  private tickHandle: number | null = null;
  private listeners = new Set<(snap: PomodoroSnapshot) => void>();

  constructor(opts: {
    getSettings: () => PomodoroSettings;
    getLog: () => PomodoroSessionEntry[];
    onLogSession: (entry: PomodoroSessionEntry) => Promise<void>;
  }) {
    this.getSettings = opts.getSettings;
    this.getLog = opts.getLog;
    this.onLogSession = opts.onLogSession;
    const s = this.cfg();
    this.totalSec = Math.max(1, s.workMinutes) * 60;
    this.remainingSec = this.totalSec;
  }

  private cfg(): PomodoroSettings {
    return { ...DEFAULT_POMODORO_SETTINGS, ...this.getSettings() };
  }

  private phaseDurationSec(phase: PomodoroPhase): number {
    const s = this.cfg();
    if (phase === "work") return Math.max(1, s.workMinutes) * 60;
    if (phase === "shortBreak") return Math.max(1, s.shortBreakMinutes) * 60;
    return Math.max(1, s.longBreakMinutes) * 60;
  }

  public getTodayWorkCount(): number {
    const today = todayISO();
    return this.getLog().filter((e) => e.date === today && e.phase === "work" && !e.skipped).length;
  }

  public getSnapshot(): PomodoroSnapshot {
    const s = this.cfg();
    return {
      phase: this.phase,
      status: this.status,
      remainingSec: this.remainingSec,
      totalSec: this.totalSec,
      completedWorkInCycle: this.completedWorkInCycle,
      todayWorkCount: this.getTodayWorkCount(),
      dailyGoal: Math.max(1, s.dailyGoal),
      target: this.target,
      settings: s,
    };
  }

  public subscribe(fn: (snap: PomodoroSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      fn(snap);
    }
  }

  public syncSettings(): void {
    if (this.status === "idle") {
      this.totalSec = this.phaseDurationSec(this.phase);
      this.remainingSec = this.totalSec;
    }
    this.emit();
  }

  public setTargetGeneral(): void {
    this.target = { kind: "general" };
    this.emit();
  }

  public setTargetTask(task: PureTask): void {
    this.target = {
      kind: "task",
      taskId: task.id,
      filePath: task.filePath,
      title: task.title,
      projectName: task.projectName,
      tags: [...task.tags],
    };
    this.emit();
  }

  public setPhase(phase: PomodoroPhase): void {
    this.stopTicker();
    this.phase = phase;
    this.status = "idle";
    this.totalSec = this.phaseDurationSec(phase);
    this.remainingSec = this.totalSec;
    this.sessionStartedAt = 0;
    this.emit();
  }

  public start(): void {
    if (this.status === "running") return;
    if (this.status === "idle") {
      this.totalSec = this.phaseDurationSec(this.phase);
      this.remainingSec = this.totalSec;
      this.sessionStartedAt = Date.now();
    } else if (!this.sessionStartedAt) {
      this.sessionStartedAt = Date.now();
    }
    this.status = "running";
    this.endTimestampMs = Date.now() + this.remainingSec * 1000;
    this.startTicker();
    this.emit();
  }

  public pause(): void {
    if (this.status !== "running") return;
    this.remainingSec = Math.max(0, Math.ceil((this.endTimestampMs - Date.now()) / 1000));
    this.status = "paused";
    this.stopTicker();
    this.emit();
  }

  public toggle(): void {
    if (this.status === "running") this.pause();
    else this.start();
  }

  public reset(): void {
    this.stopTicker();
    this.status = "idle";
    this.totalSec = this.phaseDurationSec(this.phase);
    this.remainingSec = this.totalSec;
    this.sessionStartedAt = 0;
    this.emit();
  }

  public skip(): void {
    const elapsedSec = Math.max(0, this.totalSec - this.remainingSec);
    const wasRunningOrPaused = this.status !== "idle";
    const finishedPhase = this.phase;
    this.stopTicker();

    // Log skipped work interval if user had actually started it
    if (finishedPhase === "work" && wasRunningOrPaused && elapsedSec >= 5) {
      void this.recordSession("work", elapsedSec, true);
    }

    this.advancePhase(finishedPhase, false);
  }

  private completeCurrentPhase(): void {
    const finishedPhase = this.phase;
    const duration = this.totalSec;
    this.stopTicker();

    const s = this.cfg();
    if (s.soundEnabled) {
      playPomodoroChime(finishedPhase === "work", s.soundVolume);
    }

    void this.recordSession(finishedPhase === "work" ? "work" : "break", duration, false);

    if (finishedPhase === "work") {
      this.completedWorkInCycle += 1;
    }

    this.advancePhase(finishedPhase, true);
  }

  private advancePhase(finishedPhase: PomodoroPhase, allowAutoStart: boolean): void {
    const s = this.cfg();
    let nextPhase: PomodoroPhase;
    if (finishedPhase === "work") {
      const every = Math.max(1, s.intervalsBeforeLongBreak);
      nextPhase =
        this.completedWorkInCycle > 0 && this.completedWorkInCycle % every === 0
          ? "longBreak"
          : "shortBreak";
    } else {
      nextPhase = "work";
    }

    this.phase = nextPhase;
    this.totalSec = this.phaseDurationSec(nextPhase);
    this.remainingSec = this.totalSec;
    this.status = "idle";
    this.sessionStartedAt = 0;

    const shouldAuto =
      allowAutoStart &&
      ((nextPhase !== "work" && s.autoStartBreak) || (nextPhase === "work" && s.autoStartWork));

    if (shouldAuto) {
      this.start();
    } else {
      this.emit();
    }
  }

  private async recordSession(
    phase: "work" | "break",
    durationSec: number,
    skipped: boolean
  ): Promise<void> {
    const entry: PomodoroSessionEntry = {
      id: `pom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date: todayISO(),
      startedAt: this.sessionStartedAt || Date.now() - durationSec * 1000,
      durationSec: Math.round(durationSec),
      phase,
      skipped,
      ...(this.target.kind === "task"
        ? {
            taskTitle: this.target.title,
            projectName: this.target.projectName,
            tags: this.target.tags,
          }
        : {}),
    };
    await this.onLogSession(entry);
    this.emit();
  }

  private startTicker(): void {
    this.stopTicker();
    this.tickHandle = window.setInterval(() => {
      const left = Math.ceil((this.endTimestampMs - Date.now()) / 1000);
      if (left <= 0) {
        this.remainingSec = 0;
        this.completeCurrentPhase();
      } else if (left !== this.remainingSec) {
        this.remainingSec = left;
        this.emit();
      }
    }, 250);
  }

  private stopTicker(): void {
    if (this.tickHandle !== null) {
      window.clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
  }

  public destroy(): void {
    this.stopTicker();
    this.listeners.clear();
  }
}
