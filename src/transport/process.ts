import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";

export interface ManagedProcessOptions {
	command: string;
	args: string[];
	cwd: string;
	env?: Record<string, string | undefined>;
	signal?: AbortSignal;
	maxStderrBytes?: number;
	onStdoutChunk?: (chunk: Buffer) => void;
	onStderrChunk?: (chunk: Buffer) => void;
	onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
	onError?: (error: Error) => void;
}

export interface ProcessExitInfo {
	code: number | null;
	signal: NodeJS.Signals | null;
}

export class ManagedProcess {
	private readonly child: ChildProcessByStdio<Writable, Readable, Readable>;
	private readonly maxStderrBytes: number;
	private stderrBuffer = "";
	private exited = false;
	private exitInfo: ProcessExitInfo | null = null;
	private exitPromise: Promise<ProcessExitInfo>;
	private resolveExit!: (info: ProcessExitInfo) => void;

	constructor(options: ManagedProcessOptions) {
		this.maxStderrBytes = options.maxStderrBytes ?? 64 * 1024;
		this.exitPromise = new Promise<ProcessExitInfo>((resolve) => {
			this.resolveExit = resolve;
		});

		const mergedEnv: NodeJS.ProcessEnv = {
			...process.env,
			...options.env,
		};

		// On Windows, .cmd/.bat wrappers require shell-free invocation only for .exe/com;
		// for .cmd/.bat we invoke cmd.exe explicitly with /c and never shell: true on raw strings.
		const isWinCmd =
			process.platform === "win32" && /\.(cmd|bat)$/i.test(options.command);
		const spawnCmd = isWinCmd ? "cmd.exe" : options.command;
		const spawnArgs = isWinCmd ? ["/d", "/s", "/c", options.command, ...options.args] : options.args;

		this.child = spawn(spawnCmd, spawnArgs, {
			cwd: options.cwd,
			env: mergedEnv,
			shell: false,
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});

		this.child.stdout.on("data", (chunk: Buffer) => {
			options.onStdoutChunk?.(chunk);
		});

		this.child.stderr.on("data", (chunk: Buffer) => {
			const text = chunk.toString("utf8");
			this.stderrBuffer += text;
			if (this.stderrBuffer.length > this.maxStderrBytes) {
				this.stderrBuffer = this.stderrBuffer.slice(-this.maxStderrBytes);
			}
			options.onStderrChunk?.(chunk);
		});

		this.child.on("error", (err: Error) => {
			options.onError?.(err);
			if (!this.exited) {
				this.exited = true;
				this.exitInfo = { code: null, signal: null };
				this.resolveExit(this.exitInfo);
			}
		});

		this.child.on("close", (code, signal) => {
			if (!this.exited) {
				this.exited = true;
				this.exitInfo = { code, signal };
				options.onExit?.(code, signal);
				this.resolveExit(this.exitInfo);
			}
		});

		if (options.signal) {
			if (options.signal.aborted) {
				void this.terminate(1500);
			} else {
				options.signal.addEventListener(
					"abort",
					() => {
						void this.terminate(1500);
					},
					{ once: true },
				);
			}
		}
	}

	get pid(): number | undefined {
		return this.child.pid;
	}

	get stdin(): Writable {
		return this.child.stdin;
	}

	get stdout(): Readable {
		return this.child.stdout;
	}

	get stderr(): Readable {
		return this.child.stderr;
	}

	get isRunning(): boolean {
		return !this.exited;
	}

	getRecentStderr(): string {
		return this.stderrBuffer;
	}

	waitForExit(): Promise<ProcessExitInfo> {
		return this.exitPromise;
	}

	async terminate(graceMs = 2000): Promise<ProcessExitInfo> {
		if (this.exited) return this.exitInfo ?? { code: null, signal: null };

		try {
			if (this.child.stdin.writable) {
				this.child.stdin.end();
			}
		} catch {
			// Ignore stdin close errors during teardown.
		}

		if (process.platform !== "win32") {
			try {
				this.child.kill("SIGTERM");
			} catch {
				// Process may already be gone.
			}
		} else if (this.child.pid) {
			// On Windows, try gentle kill first; escalate with taskkill /T /F after graceMs.
			try {
				this.child.kill();
			} catch {
				// Ignore.
			}
		}

		const timeoutPromise = new Promise<"timeout">((resolve) => {
			setTimeout(() => resolve("timeout"), graceMs);
		});

		const outcome = await Promise.race([this.exitPromise.then(() => "exited" as const), timeoutPromise]);
		if (outcome === "timeout" && !this.exited) {
			await this.forceKillTree();
		}

		return this.exitPromise;
	}

	private async forceKillTree(): Promise<void> {
		if (this.exited) return;
		const pid = this.child.pid;
		if (process.platform === "win32" && pid) {
			await new Promise<void>((resolve) => {
				const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
					shell: false,
					stdio: "ignore",
					windowsHide: true,
				});
				killer.on("close", () => resolve());
				killer.on("error", () => resolve());
			});
		} else {
			try {
				this.child.kill("SIGKILL");
			} catch {
				// Ignore.
			}
		}
	}
}

export async function runOneShotProcess(options: {
	command: string;
	args: string[];
	cwd: string;
	timeoutMs?: number;
	signal?: AbortSignal;
	stdinText?: string;
}): Promise<{ code: number | null; stdout: string; stderr: string }> {
	const stdoutChunks: Buffer[] = [];
	const stderrChunks: Buffer[] = [];
	const controller = new AbortController();
	const timeoutMs = options.timeoutMs ?? 60_000;
	const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);

	const onParentAbort = () => controller.abort(options.signal?.reason ?? "parent_cancelled");
	options.signal?.addEventListener("abort", onParentAbort, { once: true });

	let spawnError: Error | null = null;
	const proc = new ManagedProcess({
		command: options.command,
		args: options.args,
		cwd: options.cwd,
		signal: controller.signal,
		onStdoutChunk: (chunk) => stdoutChunks.push(chunk),
		onStderrChunk: (chunk) => stderrChunks.push(chunk),
		onError: (err) => {
			spawnError = err;
		},
	});

	if (options.stdinText !== undefined && proc.stdin.writable) {
		proc.stdin.write(options.stdinText, "utf8");
		proc.stdin.end();
	}

	const exit = await proc.waitForExit();
	clearTimeout(timer);
	options.signal?.removeEventListener("abort", onParentAbort);

	if (spawnError) throw spawnError;

	return {
		code: exit.code,
		stdout: Buffer.concat(stdoutChunks).toString("utf8"),
		stderr: Buffer.concat(stderrChunks).toString("utf8"),
	};
}
