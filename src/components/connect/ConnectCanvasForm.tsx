"use client";

import { useFormStatus } from "react-dom";
import { connectCanvasAction } from "@/app/connect/canvas/actions";
import { useConnectForm } from "@/components/connect/connect-form";

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="btn btn-primary mt-1 w-full"
    >
      {pending ? "Connecting…" : "Connect Canvas"}
    </button>
  );
}

export function ConnectCanvasForm() {
  const { state, form } = useConnectForm(connectCanvasAction);

  return (
    <form {...form} className="mt-5 flex flex-col gap-4">
      <div className="flex flex-col">
        <label htmlFor="baseUrl" className="field-label">
          Canvas URL
        </label>
        <input
          id="baseUrl"
          name="baseUrl"
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          placeholder="yourschool.instructure.com"
          defaultValue={state?.baseUrl ?? ""}
          className="field"
        />
        <p className="mt-1.5 text-xs text-ink-faint">The address you use to open Canvas.</p>
      </div>
      <div className="flex flex-col">
        <label htmlFor="accessToken" className="field-label">
          Access token
        </label>
        <input
          id="accessToken"
          name="accessToken"
          type="password"
          required
          placeholder="Paste your Canvas access token"
          autoComplete="off"
          aria-describedby="accessToken-help"
          className="field"
        />
        <p id="accessToken-help" className="mt-1.5 text-xs text-ink-faint">
          Don&apos;t have one?{" "}
          <a href="#token-steps" className="font-medium text-ink underline underline-offset-2">
            See how to get it
          </a>
          .
        </p>
      </div>

      {state?.error && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}
        </p>
      )}

      <SubmitButton />
    </form>
  );
}
