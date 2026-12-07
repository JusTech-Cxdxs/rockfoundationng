/**
 * The few words that depend on how many workshops the business runs
 * (@ejo/utils/edition EDITION.multiBranch). One workshop (this edition):
 * the customer reads "the workshop", never "your branch" or "the branch".
 * Several branches: the words as before. Pure, shared by every customer page.
 */
import { EDITION } from '@ejo/utils/edition';

/** Whether the business runs several branches. Off: one workshop. */
export function multiBranchInEdition(): boolean {
  return EDITION.multiBranch;
}

/** "your branch" (several branches) or "the workshop" (one workshop), mid-sentence. */
export function yourBranch(multi: boolean = multiBranchInEdition()): string {
  return multi ? 'your branch' : 'the workshop';
}

/** "Your branch" or "The workshop", at the start of a sentence or as a title. */
export function YourBranch(multi: boolean = multiBranchInEdition()): string {
  const w = yourBranch(multi);
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** The label in front of the branch's (or the workshop's) name: "Branch" or "Workshop". */
export function branchLabel(multi: boolean = multiBranchInEdition()): string {
  return multi ? 'Branch' : 'Workshop';
}
