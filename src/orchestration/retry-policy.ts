import { ExecutionError } from "../adapters/contracts";

export interface RetryPolicyOptions {
	maxAttempts?: number;
	baseDelayMs?: number;
	maxDelayMs?: number;
	circuitFailureThreshold?: number;
	circuitCooldownMs?: number;
}

export class CircuitBreaker {
	private consecutiveFailures = 0;
	private openUntil = 0;

	constructor(
		private readonly threshold = 3,
		private readonly cooldownMs = 60_000,
	) {}

	isOpen(): boolean {
		if (Date.now() < this.openUntil) return true;
		if (this.openUntil !== 0 && Date.now() >= this.openUntil) {
			this.openUntil = 0;
			this.consecutiveFailures = 0;
		}
		return false;
	}

	recordSuccess(): void {
		this.consecutiveFailures = 0;
		this.openUntil = 0;
	}

	recordFailure(): void {
		this.consecutiveFailures += 1;
		if (this.consecutiveFailures >= this.threshold) {
			this.openUntil = Date.now() + this.cooldownMs;
		}
	}
}

export function isNonRetryableError(err: unknown): boolean {
	if (err instanceof ExecutionError) {
		if (
			err.code === "AUTH_REQUIRED" ||
			err.code === "POLICY_DENIED" ||
			err.code === "NOT_INSTALLED" ||
			err.code === "CANCELLED" ||
			err.code === "UNSUPPORTED_CAPABILITY"
		) {
			return true;
		}
		return !err.retryable;
	}
	return false;
}

export class RetryPolicy {
	private readonly maxAttempts: number;
	private readonly baseDelayMs: number;
	private readonly maxDelayMs: number;
	readonly circuitBreaker: CircuitBreaker;

	constructor(options: RetryPolicyOptions = {}) {
		this.maxAttempts = options.maxAttempts ?? 3;
		this.baseDelayMs = options.baseDelayMs ?? 1000;
		this.maxDelayMs = options.maxDelayMs ?? 30_000;
		this.circuitBreaker = new CircuitBreaker(
			options.circuitFailureThreshold ?? 3,
			options.circuitCooldownMs ?? 60_000,
		);
	}

	computeDelayMs(attempt: number, retryAfterMs?: number): number {
		if (retryAfterMs !== undefined && retryAfterMs > 0) {
			return Math.min(retryAfterMs, this.maxDelayMs);
		}
		const exp = this.baseDelayMs * Math.pow(2, Math.max(0, attempt - 1));
		const jitter = Math.floor(Math.random() * Math.min(500, exp * 0.25));
		return Math.min(exp + jitter, this.maxDelayMs);
	}

	async execute<T>(
		fn: () => Promise<T>,
		options: { signal?: AbortSignal; onRetry?: (attempt: number, delayMs: number, error: unknown) => void } = {},
	): Promise<T> {
		if (this.circuitBreaker.isOpen()) {
			throw new ExecutionError("QUOTA_EXCEEDED", "Circuit breaker is open due to repeated provider failures", {
				retryable: false,
			});
		}

		let lastError: unknown;
		for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
			if (options.signal?.aborted) {
				throw new ExecutionError("CANCELLED", "Operation aborted before attempt");
			}
			try {
				const result = await fn();
				this.circuitBreaker.recordSuccess();
				return result;
			} catch (err) {
				lastError = err;
				if (isNonRetryableError(err) || attempt >= this.maxAttempts) {
					if (err instanceof ExecutionError && (err.code === "QUOTA_EXCEEDED" || err.code === "TIMEOUT")) {
						this.circuitBreaker.recordFailure();
					}
					throw err;
				}
				const retryAfter = err instanceof ExecutionError ? err.retryAfterMs : undefined;
				const delayMs = this.computeDelayMs(attempt, retryAfter);
				options.onRetry?.(attempt, delayMs, err);
				await sleepWithAbort(delayMs, options.signal);
			}
		}
		throw lastError;
	}
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) {
		throw new ExecutionError("CANCELLED", "Operation aborted during backoff");
	}
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(new ExecutionError("CANCELLED", "Operation aborted during backoff"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}
