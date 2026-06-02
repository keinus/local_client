export type AgenticOperation = 'read' | 'write' | 'execute';

export interface AgenticHomePaths {
  root: string;
  stateDbPath: string;
  memoriesDir: string;
  profileMemoryPath: string;
  userMemoryPath: string;
  workspaceMemoriesDir: string;
  tracesDir: string;
  approvalsPath: string;
  processesDir: string;
  kanbanDir: string;
  cronDir: string;
  cacheDir: string;
}

export interface AgenticWorkspacePolicy {
  version: number;
  readRoots: string[];
  writeMode: 'ask' | 'allow' | 'deny';
  executeMode: 'ask' | 'allow' | 'deny';
  denyPatterns: string[];
  allowSymlinks: boolean;
  secrets: {
    denyPatterns: string[];
  };
}

export interface AgenticWorkspace {
  id: string;
  displayName: string;
  root: string;
  rootLabel: string;
  policyHash: string;
  policy: AgenticWorkspacePolicy;
  createdAt: string;
  updatedAt: string;
  lastActiveAt: string;
}

export interface AgenticRuntimeEvent {
  type: string;
  step?: number;
  tool?: string;
  callId?: string;
  message?: string;
  input?: unknown;
  output?: unknown;
  at?: string;
}
