export type ModelDataClass = 'S0' | 'S1' | 'S2' | 'S3';

export type ModelRequest = {
  requestId: string;
  purpose: string;
  dataClass: ModelDataClass;
  systemInstruction: string;
  userContent: string;
  allowedSourceIds: string[];
  maxOutputTokens: number;
};

export type ModelResponse = {
  provider: string;
  model: string;
  text: string;
  inputTokens?: number;
  outputTokens?: number;
};

export interface ModelGateway {
  generate(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse>;
}

/**
 * No provider implementation is registered in the skeleton.
 * S4 is intentionally excluded from ModelDataClass and must never be submitted.
 */
