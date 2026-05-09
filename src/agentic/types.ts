type AgenticRole = 'system' | 'user' | 'assistant' | 'tool';

type AgenticToolCall = {
  id: string;
  name: string;
  arguments: Record<string, any>;
  raw?: any;
};

type AgenticToolResult = {
  callId: string;
  name: string;
  ok: boolean;
  result?: any;
  error?: string;
};

type AgenticPart =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; toolCall: AgenticToolCall }
  | { type: 'tool_result'; toolResult: AgenticToolResult };

type AgenticLoopEvent = {
  type: 'step_start' | 'text_delta' | 'tool_start' | 'tool_result' | 'step_finish' | 'plan_start' | 'plan_ready' | 'section_start' | 'section_finish' | 'final_text' | 'done' | 'error';
  step?: number;
  tool?: string;
  callId?: string;
  input?: any;
  output?: any;
  text?: string;
  message?: string;
  finishReason?: string;
};

type AgenticMessage = {
  role: AgenticRole;
  content: string;
  name?: string;
  tool_call_id?: string;
  tool_calls?: any[];
};

module.exports = {};
