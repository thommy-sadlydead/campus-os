"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { renewCanvasTokenAction, type RenewCanvasTokenState } from "@/app/connect/canvas/actions";

function SaveButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn btn-primary flex-none">
      {pending ? "Checking…" : "Save and sync"}
    </button>
  );
}

/** Pastes a new Canvas access token over the old one, keeping the school's address (renewCanvasTokenAction). */
export function RenewCanvasTokenForm() {
  const [state, formAction] = useActionState<RenewCanvasTokenState, FormData>(renewCanvasTokenAction, undefined);

  return (
    <form action={formAction} className="mt-5 flex flex-col">
      <label htmlFor="newAccessToken" className="field-label">
        New access token
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="newAccessToken"
          name="accessToken"
          type="password"
          required
          autoComplete="off"
          placeholder="Paste the token you just made"
          className="field min-w-0 sm:flex-1"
        />
        <SaveButton />
      </div>
      {state?.error && <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{state.error}</p>}
    </form>
  );
}
