/**
 * LifeOS Worker process entry.
 *
 * No queue consumer is registered in the skeleton.
 * A persistent job runner will be introduced after the database contract
 * and idempotency/lease semantics have been implemented and reviewed.
 */
async function main(): Promise<void> {
  if (process.env.NODE_ENV !== 'test') {
    process.stdout.write('[lifeos-worker] skeleton ready; no jobs registered\n');
  }
}

void main();
