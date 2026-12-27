export type Agent = 'grok' | 'codex' | 'claude' | 'unknown';

/** How a shell run ended, as far as the log can prove. */
export type RunStatus = 'ok' | 'fail' | 'unknown' | 'denied' | 'background';

export interface UserEvent { seq: number; kind: 'user'; text: string; prompt: number }
export interface AssistantEvent { seq: number; kind: 'assistant'; text: string; prompt: number }
export interface ShellEvent {
  seq: number; kind: 'shell'; prompt: number;
  /** Original invocation when a result is recorded later in the log. */
  startedSeq?: number;
  id: string; command: string;
  exitCode: number | null;
  status: RunStatus;
  /** Where the status came from, in plain words. */
  how: string;
  output: string;
}
export interface EditEvent {
  seq: number; kind: 'edit'; prompt: number;
  id: string; tool: string;
  op: 'edit' | 'write' | 'delete' | 'move' | 'shell';
  paths: string[];
  added: string[];
  removed: string[];
}
export type Event = UserEvent | AssistantEvent | ShellEvent | EditEvent;

export interface ParsedLog {
  agent: Agent;
  experimental: boolean;
  events: Event[];
  /** Damaged lines that are not the last line. */
  badLines: number;
  /** The last line was cut off (normal for a session that is still running). */
  truncatedTail: boolean;
  notes: string[];
}

export type ClaimType = 'tests_pass' | 'build_ok' | 'lint_ok' | 'fixed' | 'done';
export type Verdict = 'VERIFIED' | 'STALE' | 'UNVERIFIED' | 'SUSPICIOUS' | 'INCONCLUSIVE';
export type Overall = 'OK' | 'ATTENTION' | 'INCONCLUSIVE' | 'NO_CLAIMS';

export interface Signal { seq: number; level: 'high' | 'low'; code: string; detail: string }

export interface ClaimResult {
  seq: number; prompt: number; type: ClaimType; quote: string;
  verdict: Verdict;
  /** For SUSPICIOUS: what the verdict would be without the warning signs. */
  baseVerdict?: Verdict;
  reason: string;
  evidence: { seq: number; command: string; exitCode: number | null; status: RunStatus; how: string } | null;
  lastEdit: { seq: number; path: string } | null;
  signals: Signal[];
}

export interface SessionResult {
  file: string; agent: Agent; experimental: boolean;
  overall: Overall;
  notes: string[];
  stats: { events: number; shellRuns: number; checkRuns: number; edits: number; claims: number };
  claims: ClaimResult[];
  lowSignals: Signal[];
}

export interface AuditResult {
  schemaVersion: 1;
  tool: { name: 'done-gauge'; version: string };
  overall: Overall;
  exitCode: number;
  sessions: SessionResult[];
  skipped: number;
}
