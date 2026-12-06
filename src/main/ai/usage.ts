import type { Library } from '../db/library'
import { monthStartIso, type UsageEvent, type UsageSink } from './client'

/** Records AI spending in the library and reads back this month's total. */
export class LibraryUsageSink implements UsageSink {
  constructor(
    private readonly library: Library,
    private readonly now: () => Date = () => new Date()
  ) {}

  record(e: UsageEvent): void {
    this.library.recordAiUsage(e)
  }

  spentThisMonth(): number {
    return this.library.aiSpendSince(monthStartIso(this.now()))
  }
}
