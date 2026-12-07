/**
 * The words in a customer email that depend on how many workshops the
 * business runs (@ejo/utils/edition EDITION.multiBranch). One workshop (this
 * edition): "the workshop", never "the branch". Several branches: as before.
 */
import { EDITION } from '@ejo/utils/edition';

/** "the branch" with several branches; "the workshop" with one. */
export function theBranch(): string {
  return EDITION.multiBranch ? 'the branch' : 'the workshop';
}

/** The label in front of the branch's (or the workshop's) name in a details table. */
export function branchLabel(): string {
  return EDITION.multiBranch ? 'Branch' : 'Workshop';
}
