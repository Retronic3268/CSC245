import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../api";

export function JoinRoom({ onClose, onJoined }) {
  const dialogRef = useRef(null);
  const [inviteCode, setInviteCode] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    const code = inviteCode.trim();
    if (!code) {
      setError("Invite code is required.");
      return;
    }

    setIsJoining(true);
    try {
      const room = await api.joinRoom(code);
      if (!room?.id) {
        throw new Error("The server did not return the joined room.");
      }
      onJoined(room);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to join room.");
    } finally {
      setIsJoining(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      class="create-room-dialog"
      aria-labelledby="join-room-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!isJoining) onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current && !isJoining) onClose();
      }}
    >
      <div class="create-room-header">
        <h2 id="join-room-title">Join a room</h2>
        <button
          type="button"
          class="dialog-close-button"
          aria-label="Close join room dialog"
          disabled={isJoining}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <form onSubmit={handleSubmit} class="create-room-form">
        <label>
          Invite code
          <input
            type="text"
            value={inviteCode}
            onInput={(event) => setInviteCode(event.currentTarget.value)}
            autoComplete="off"
            autoFocus
            required
          />
        </label>
        <button
          type="submit"
          class="create-room-submit"
          disabled={isJoining}
        >
          {isJoining ? "Joining..." : "Join room"}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
