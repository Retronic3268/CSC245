import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../api";

const MAX_ROOM_NAME_LENGTH = 32;
const MAX_ROOM_DESCRIPTION_LENGTH = 128;

export function CreateRoom({ user, onClose, onCreated }) {
  const dialogRef = useRef(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    const roomName = name.trim();
    if (!roomName) {
      setError("Room name is required.");
      return;
    }
    if (roomName.length > MAX_ROOM_NAME_LENGTH) {
      setError(`Room name must be ${MAX_ROOM_NAME_LENGTH} characters or fewer.`);
      return;
    }

    const roomDescription = description.trim();
    if (roomDescription.length > MAX_ROOM_DESCRIPTION_LENGTH) {
      setError(
        `Room description must be ${MAX_ROOM_DESCRIPTION_LENGTH} characters or fewer.`,
      );
      return;
    }

    setIsSubmitting(true);

    try {
      const room = await api.createRoom({
        name: roomName,
        description: roomDescription,
      });
      if (!room?.id) {
        throw new Error("Room was created, but the server did not return its ID.");
      }
      onCreated(room);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create room.");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!user) return null;

  return (
    <dialog
      ref={dialogRef}
      class="create-room-dialog"
      aria-labelledby="create-room-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!isSubmitting) onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current && !isSubmitting) onClose();
      }}
    >
      <div class="create-room-header">
        <h2 id="create-room-title">Create a room</h2>
        <button
          type="button"
          class="dialog-close-button"
          aria-label="Close create room dialog"
          disabled={isSubmitting}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <form onSubmit={handleSubmit} class="create-room-form">
        <label>
          Room name
          <input
            type="text"
            value={name}
            maxLength={MAX_ROOM_NAME_LENGTH}
            aria-describedby="room-name-limit"
            onInput={(event) => setName(event.currentTarget.value)}
            required
            autoFocus
          />
          <span id="room-name-limit" class="room-character-counter">
            {name.length}/{MAX_ROOM_NAME_LENGTH}
          </span>
        </label>
        <label>
          Description
          <textarea
            value={description}
            maxLength={MAX_ROOM_DESCRIPTION_LENGTH}
            aria-describedby="room-description-limit"
            onInput={(event) => setDescription(event.currentTarget.value)}
          />
          <span id="room-description-limit" class="room-character-counter">
            {description.length}/{MAX_ROOM_DESCRIPTION_LENGTH}
          </span>
        </label>
        <button
          type="submit"
          disabled={isSubmitting}
          class="create-room-submit"
        >
          {isSubmitting ? "Creating..." : "Create room"}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
