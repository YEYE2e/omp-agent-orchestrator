import * as path from "node:path";

/**
 * Prevents two concurrent implementers from writing to the same workspace directory.
 */
export class WorkspaceLockManager {
	private readonly activeLocks = new Map<string, string>();

	acquire(workspacePath: string, ownerId: string): boolean {
		const canonical = path.resolve(workspacePath);
		const currentOwner = this.activeLocks.get(canonical);
		if (currentOwner && currentOwner !== ownerId) {
			return false;
		}
		this.activeLocks.set(canonical, ownerId);
		return true;
	}

	release(workspacePath: string, ownerId: string): void {
		const canonical = path.resolve(workspacePath);
		if (this.activeLocks.get(canonical) === ownerId) {
			this.activeLocks.delete(canonical);
		}
	}

	getOwner(workspacePath: string): string | undefined {
		return this.activeLocks.get(path.resolve(workspacePath));
	}
}
