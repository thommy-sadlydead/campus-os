"use client";

import { disconnectEmailAction } from "@/app/email/actions";

const REST = "This can't be undone. Your Gmail isn't changed, and changes you already accepted stay.";

/**
 * Disconnects Gmail and deletes the emails saved from it, after asking. With
 * `leftovers`, Gmail is already disconnected and only saved emails remain.
 */
export function DisconnectGmailButton({ leftovers = false }: { leftovers?: boolean }) {
  const question = leftovers
    ? `Delete the emails Campus OS saved from Gmail? ${REST}`
    : `Disconnect Gmail and delete the emails Campus OS saved from it? ${REST}`;
  return (
    <form
      action={disconnectEmailAction}
      onSubmit={(e) => {
        if (!confirm(question)) e.preventDefault();
      }}
    >
      <button className="btn btn-ghost btn-sm hover:bg-danger-soft hover:text-danger">
        {leftovers ? "Delete saved emails" : "Disconnect"}
      </button>
    </form>
  );
}
