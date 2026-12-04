/**
 * Gives an employee ID to every staff member who has none (lib/staff-ids.ts),
 * in every organisation. Safe to run any number of times: only empty IDs are
 * filled, and a number taken a moment earlier is retried with the next one.
 * The Staff page does the same for its own organisation as it opens; this is
 * for set-up and after loading people by other means.
 *
 *   npm run staff:ids
 *
 * Prints counts only, never names or emails.
 */
import { prisma } from '@ejo/database';
import { backfillEmployeeIds } from '../lib/staff-ids';

async function main() {
  let total = 0;
  for (;;) {
    const { given } = await backfillEmployeeIds(prisma, { limit: 500 });
    total += given;
    if (given < 500) break;
  }
  console.log(total === 0 ? 'Employee IDs: everyone already has one.' : `Employee IDs: ${total} issued.`);
}

main()
  .catch((err) => {
    console.error('Employee IDs: stopped —', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
