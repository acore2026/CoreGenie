export interface Fixture {
  name?: string;
  title?: string;
  destination?: string;
  path?: string;
  generate?: string;
  text?: string;
  content?: string;
  image?: boolean;
  paragraphs?: string[];
  table?: string[][];
}

export interface Setup {
  files?: Fixture[];
  control?: string;
  rerunPrompt?: string;
  timeoutMs?: number;
}

export interface Agent {
  id: number;
  name: string;
}
export interface Workspace {
  slug: string;
  createdAt: string;
}
export interface Run {
  id: string;
  status: string;
  finalResponse?: string;
  error?: string;
}
export interface Artifact {
  id: string | number;
  title: string;
  storagePath: string;
  task_id?: string;
}
export interface ArtifactValidation extends Artifact {
  valid: boolean;
  checks: string[];
  error?: string;
  byteSize?: number;
  entries?: string[];
}
export interface Snapshot {
  run: Run;
  traceId?: string;
  events: {
    id: string;
    type: string;
    payload?: {
      execution?: string;
      toolId?: string;
      sourcePath?: string;
      publicationId?: string;
      agent?: Agent;
      activatedSkills?: { name: string; revision: string }[];
    };
  }[];
  tasks?: {
    id: string;
    status: string;
    title: string;
    objective?: string;
    resultSummary?: string;
    result?: unknown;
    successCriteria?: string[];
    writeIntent?: boolean;
    allowedToolIds?: string[];
  }[];
  toolExecutions?: {
    tool_id: string;
    task_id?: string;
    status: string;
    call_id: string;
  }[];
  artifacts?: Artifact[];
  registeredOutputs?: Artifact[];
  artifactValidation?: ArtifactValidation[];
}
export interface Metadata {
  snapshot?: Snapshot;
  observedSnapshot?: Snapshot;
  cancelledSnapshot?: Snapshot;
  agent?: Agent;
  uploads?: { destination: string }[];
}
export interface EvaluationContext {
  evaluationId?: string;
  testCaseId?: string;
  repeatIndex?: number;
  vars?: {
    setup?: Setup | string;
    suiteId?: string;
    caseId?: string;
    agentId?: number;
    agentName?: string;
  };
}
export interface Evaluation {
  evaluationId: string;
  suiteId: string;
  caseId: string;
  attempt: number;
  maxRuntimeMs: number;
}
export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
