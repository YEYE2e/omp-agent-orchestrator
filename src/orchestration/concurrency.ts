export class ConcurrencyController {
	private activeImplementers = 0;
	private activePlanners = 0;
	private activeReviewers = 0;

	constructor(
		private readonly maxConcurrentImplementers: number,
		private readonly maxPlanners = 1,
		private readonly maxReviewers = 1,
	) {}

	canStartImplementer(): boolean {
		return this.activeImplementers < this.maxConcurrentImplementers;
	}

	acquireImplementer(): boolean {
		if (!this.canStartImplementer()) return false;
		this.activeImplementers += 1;
		return true;
	}

	releaseImplementer(): void {
		this.activeImplementers = Math.max(0, this.activeImplementers - 1);
	}

	acquirePlanner(): boolean {
		if (this.activePlanners >= this.maxPlanners) return false;
		this.activePlanners += 1;
		return true;
	}

	releasePlanner(): void {
		this.activePlanners = Math.max(0, this.activePlanners - 1);
	}

	acquireReviewer(): boolean {
		if (this.activeReviewers >= this.maxReviewers) return false;
		this.activeReviewers += 1;
		return true;
	}

	releaseReviewer(): void {
		this.activeReviewers = Math.max(0, this.activeReviewers - 1);
	}

	getSnapshot(): { implementers: number; planners: number; reviewers: number } {
		return {
			implementers: this.activeImplementers,
			planners: this.activePlanners,
			reviewers: this.activeReviewers,
		};
	}
}
