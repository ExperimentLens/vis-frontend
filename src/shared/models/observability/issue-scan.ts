export const CLEARS_CATEGORIES = ['Correctness', 'Latency', 'Execution', 'Adherence', 'Relevance', 'Safety'] as const;
export type ClearsCategory = typeof CLEARS_CATEGORIES[number];

/** A step the trace recorded as failed (level ERROR or a status message). */
export interface FailedStep {
    name: string;
    type: string;
    message: string;
}

export interface IssueScanTraceInput {
    traceId: string;
    question: string;
    answer: string;
    /** Given to the judge as facts, so it doesn't have to guess failures from the answer. */
    errors: FailedStep[];
}

export interface IssueScanRequest {
    traces: IssueScanTraceInput[];
    categories: string[];
    model: string;
}

export interface DetectedIssue {
    traceId: string;
    category: string | null;
    severity: 'low' | 'medium' | 'high' | null;
    explanation: string | null;
    /** 'trace': read from the trace's own error status, no LLM involved. Absent means the LLM judge. */
    source?: 'trace' | 'llm';
}

export interface IssueScanResponse {
    issues: DetectedIssue[];
    failedTraceIds: string[];
    scannedCount: number;
}
