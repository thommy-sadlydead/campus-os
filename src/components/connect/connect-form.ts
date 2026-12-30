"use client";

import { startTransition, useActionState, useRef, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";

/**
 * Runs a Connect action, turning a dropped connection into an error the form
 * can show. Letting it through swaps the page for error.tsx, and what the
 * student pasted goes with it.
 */
export async function orConnectionError<T extends { error?: string } | undefined>(run: Promise<T>): Promise<T> {
  try {
    return await run;
  } catch (e) {
    // A redirect (logged out meanwhile) arrives as a throw too.
    unstable_rethrow(e);
    return { error: "Couldn't reach Campus OS. Check your connection and try again. What you entered is still here." } as T;
  }
}

/**
 * `useActionState` for a Connect form, keeping every field after an error.
 * React resets a form once its `action` finishes, which emptied the token or
 * secret over a typo in the address, and Canvas shows a token only once. The
 * server never sends a secret back, so the browser has to hold on to it:
 * submitting from onSubmit skips the reset. `action` stays on the form for
 * its pending state and for a submit before the page is interactive.
 */
export function useConnectForm<S extends { error?: string } | undefined>(
  action: (prev: S | undefined, data: FormData) => Promise<S | undefined>
) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, formAction] = useActionState<S | undefined, FormData>(async (prev, data) => {
    const result = await orConnectionError(action(prev, data));
    // Saved: don't leave the secret sitting in the page.
    if (!result?.error) ref.current?.reset();
    return result;
  }, undefined);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => formAction(data));
  }

  return { state, form: { ref, action: formAction, onSubmit } };
}
