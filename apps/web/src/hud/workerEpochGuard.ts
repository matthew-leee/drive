/**
 * Guards main-thread telemetry/haptic consumers against stale in-flight physics worker
 * messages emitted before an instant retry, spawn change, or vehicle change.
 */
export function shouldAcceptWorkerEpoch(
  messageEpoch: number | undefined,
  currentEpoch: number,
): boolean {
  if (messageEpoch === undefined) {
    return true;
  }
  return messageEpoch === currentEpoch;
}

export class WorkerEpochGuard {
  private epoch = 0;

  get currentEpoch(): number {
    return this.epoch;
  }

  advance(): number {
    this.epoch += 1;
    return this.epoch;
  }

  accepts(messageEpoch: number | undefined): boolean {
    return shouldAcceptWorkerEpoch(messageEpoch, this.epoch);
  }
}
