# The "Page not found" crash: two routes to the real fix

For after the trial has started. Nothing here is done yet.

## The fault

Next.js 15.5.28 ships its own copy of React's browser code, and that copy has
three known faults:

1. Now and then, when a "not found" page opens, React crashes (error #310) and
   Next.js shows its blank "Application error" screen.
2. The same fault can leave a page drawn twice, for example two sign-in forms.
3. Now and then a save never reports back, so the button stays on "Saving…".

No 15.5 release fixes them. Next.js 16.4 and later has all three fixes.

Until the real fix, our own code softens them (Part B):

- A plain "Page not found" screen with a "Go back" button in place of the
  blank screen.
- A sign-in form drawn twice still signs in only once.
- Customer forms follow the server's answer, so none stays on "Saving…".

## Route 1: patch Next.js 15.5.28

Copy the three React fixes into our installed Next.js with `patch-package`. A
copy of that patch, taken from another project's tested backport, is kept
outside the repository and can be added back.

- **For:** small and quick, about a day with the full test suite. Nothing else
  changes in the apps.
- **Against:**
  - We carry a patch to a framework.
  - Every Next.js update means checking that the patch still applies.
  - Security releases for 15.5 must be re-patched each time.
- **When:** only as a stop-gap, if the crash shows up during the trial
  despite the softening.

## Route 2: upgrade to Next.js 16.4.1

Move both apps to the release that has the fixes.

- **For:** the fault is gone at its source, with no patch to carry. We stay on
  a supported line for security fixes.
- **Against:** more work, about 3 to 5 days including the full suite and the
  role testers. Next 16 changes things we use:
  - `next lint` is gone, so `eslint` runs directly.
  - `middleware.ts` is renamed `proxy.ts` (the old name still works for now,
    with a warning).
  - Turbopack builds by default.
  - The minimum Node version is 20.9.
  - Each change needs checking on both apps and on Vercel.
- **When:** recommended, as its own piece of work on its own branch, once the
  trial is running.

## Recommendation

Route 2, after the trial starts. Keep Route 1 in reserve in case the crash
shows up during the trial before then.
