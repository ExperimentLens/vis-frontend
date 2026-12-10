export interface ReplayRequest {
    observationId: string;
    overrides: Record<string, unknown>;
}

export interface ReplayResult {
    traceId: string;
    observationId: string;
    originalInput: unknown;
    newInput: unknown;
    originalOutput: unknown;
    newOutput: unknown;
    diffRatio: number;
    /** `<provider>/<model>` the replay ran on. */
    replayModel?: string;
    /** The sampling settings the replay was sent with, under the original call's names. */
    parameters?: Record<string, number>;
    /** What couldn't be resent as the original call made it (tool definitions, images…). */
    warnings?: string[];
    createdAt: string;
}
