import type { ActivityItem, AgentStep, Application, CaseFile, Decision, Signal, Stage, StreamEvent } from '@/lib/types';

/** Stages shown in the progress strip, in display order. */
export const STAGE_ORDER: Stage[] = [
  'intake', 'identify', 'company', 'website', 'news', 'founders', 'founder-history', 'sanctions', 'network',
  'classify', 'signals', 'rules', 'agent', 'narrate', 'persist',
];

export const STAGE_LABEL: Record<Stage, string> = {
  intake: 'Intake', identify: 'Identify', company: 'Company', website: 'Website', news: 'News',
  founders: 'Founders', 'founder-history': 'Founder history', sanctions: 'Sanctions', network: 'Network', classify: 'Classify',
  signals: 'Signals', rules: 'Rules', agent: 'Agent', narrate: 'Narrate', persist: 'Save',
};

export interface LiveState {
  stages: Stage[]; // started, in arrival order
  application?: Application;
  activity: ActivityItem[];
  startedAt?: number;
  signals: Signal[];
  steps: AgentStep[];
  decision?: Decision;
  trustScore?: number;
  humanChecklist: string[];
  summary?: string;
  caseFile?: CaseFile;
  error?: string;
  done: boolean;
}

export const INITIAL_LIVE_STATE: LiveState = { stages: [], activity: [], signals: [], steps: [], humanChecklist: [], done: false };

/** Pure reducer for SSE events. Idempotent: replays and out-of-order events never corrupt state. */
export function applyStreamEvent(state: LiveState, e: StreamEvent): LiveState {
  switch (e.type) {
    case 'started':
      return { ...state, application: e.application, startedAt: state.startedAt ?? e.at };
    case 'activity': {
      const i = state.activity.findIndex((a) => a.key === e.item.key);
      const activity = i >= 0 ? state.activity.map((a, j) => (j === i ? e.item : a)) : [...state.activity, e.item];
      return { ...state, activity, startedAt: state.startedAt ?? e.at };
    }
    case 'stage_started':
      return state.stages.includes(e.stage) ? state : { ...state, stages: [...state.stages, e.stage] };
    case 'signal': {
      const i = state.signals.findIndex((s) => s.id === e.signal.id);
      const signals = i >= 0 ? state.signals.map((s, j) => (j === i ? e.signal : s)) : [...state.signals, e.signal];
      return { ...state, signals };
    }
    case 'agent_step': {
      const i = state.steps.findIndex((s) => s.index === e.step.index);
      const steps = i >= 0 ? state.steps.map((s, j) => (j === i ? e.step : s)) : [...state.steps, e.step].sort((a, b) => a.index - b.index);
      return { ...state, steps };
    }
    case 'decision':
      return { ...state, decision: e.decision, trustScore: e.trustScore, humanChecklist: e.humanChecklist };
    case 'summary':
      return { ...state, summary: e.summary };
    case 'done':
      return {
        ...state,
        caseFile: e.caseFile,
        decision: e.caseFile.decision,
        trustScore: e.caseFile.trustScore,
        summary: e.caseFile.summary || state.summary,
        done: true,
      };
    case 'error':
      return { ...state, error: e.message };
    default:
      return state;
  }
}

/** The stage currently running = last started, until done. */
export function currentStage(state: LiveState): Stage | undefined {
  if (state.done) return undefined;
  return state.stages[state.stages.length - 1];
}
