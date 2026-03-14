/**
 * Model message types
 */
export interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Model completion request
 */
export interface CompletionRequest {
  messages: Message[];
  temperature?: number;
  maxTokens?: number;
  reasoningLevel?: 'low' | 'medium' | 'high' | 'xhigh';
  stream?: boolean;
}

/**
 * Model completion response
 */
export interface CompletionResponse {
  content: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  cost?: number;
  latency: number;
}

/**
 * Streaming chunk
 */
export interface StreamChunk {
  content: string;
  done: boolean;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

/**
 * Model provider interface
 */
export interface ModelProvider {
  name: string;
  complete(request: CompletionRequest): Promise<CompletionResponse>;
  completeStream(
    request: CompletionRequest,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<CompletionResponse>;
}
