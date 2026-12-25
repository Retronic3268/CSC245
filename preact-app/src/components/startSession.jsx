import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../api";

export function StartSession({ roomId, onClose, onStarted }) {
  const dialogRef = useRef(null);
  const [name, setName] = useState("");
  const [mode, setMode] = useState("session");
  const [durationMinutes, setDurationMinutes] = useState("30");
  const [workLengthMinutes, setWorkLengthMinutes] = useState("25");
  const [restLengthMinutes, setRestLengthMinutes] = useState("5");
  const [pomodoroRepeats, setPomodoroRepeats] = useState("2");
  const [taskVisibility, setTaskVisibility] = useState("public");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    const sessionName = name.trim();
    if (!sessionName) {
      setError("Session name is required.");
      return;
    }

    let length = Number(durationMinutes);
    let pomodoroSettings;
    if (mode === "pomodoro") {
      const workLength = Number(workLengthMinutes);
      const restLength = Number(restLengthMinutes);
      const repeats = Number(pomodoroRepeats);
      if (
        !Number.isSafeInteger(workLength) ||
        workLength < 1 ||
        !Number.isSafeInteger(restLength) ||
        restLength < 1 ||
        !Number.isSafeInteger(repeats) ||
        repeats < 1
      ) {
        setError(
          "Pomodoro work length, rest length, and repeats must be whole numbers greater than zero.",
        );
        return;
      }
      pomodoroSettings = {
        workLengthMinutes: workLength,
        restLengthMinutes: restLength,
        pomodoroRepeats: repeats,
      };
      length =
        workLength * repeats + restLength * (repeats - 1);
    } else if (!Number.isSafeInteger(length) || length < 1) {
      setError("Length must be a whole number of minutes greater than zero.");
      return;
    }

    setIsSubmitting(true);
    try {
      const session = await api.startSession(roomId, {
        name: sessionName,
        mode,
        durationMinutes: length,
        ...pomodoroSettings,
        taskVisibility,
      });
      if (!session?.id) {
        throw new Error("The server did not return the new session.");
      }
      onStarted(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start session.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      class="create-room-dialog"
      aria-labelledby="start-session-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!isSubmitting) onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current && !isSubmitting) onClose();
      }}
    >
      <div class="create-room-header">
        <h2 id="start-session-title">Start a session</h2>
        <button
          type="button"
          class="dialog-close-button"
          aria-label="Close start session dialog"
          disabled={isSubmitting}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <form onSubmit={handleSubmit} class="create-room-form">
        <label>
          Name
          <input
            type="text"
            value={name}
            onInput={(event) => setName(event.currentTarget.value)}
            required
            autoFocus
          />
        </label>
        <div class="session-mode-field">
          <span>Type</span>
          <div class="session-mode-options" role="group" aria-label="Session type">
            {["session", "pomodoro"].map((sessionMode) => (
              <button
                key={sessionMode}
                type="button"
                class="session-mode-button"
                aria-pressed={mode === sessionMode}
                disabled={isSubmitting}
                onClick={() => setMode(sessionMode)}
              >
                {sessionMode === "pomodoro" ? "Pomodoro" : "Session"}
              </button>
            ))}
          </div>
        </div>
        {mode === "pomodoro" ? (
          <div class="pomodoro-fields">
            <label>
              <span>
                Work length
                <br />
                (minutes)
              </span>
              <input
                type="number"
                value={workLengthMinutes}
                onInput={(event) =>
                  setWorkLengthMinutes(event.currentTarget.value)
                }
              />
            </label>
            <label>
              <span>
                Rest length
                <br />
                (minutes)
              </span>
              <input
                type="number"
                value={restLengthMinutes}
                onInput={(event) =>
                  setRestLengthMinutes(event.currentTarget.value)
                }
              />
            </label>
            <label>
              <span>Repeats</span>
              <input
                type="number"
                value={pomodoroRepeats}
                onInput={(event) => setPomodoroRepeats(event.currentTarget.value)}
              />
            </label>
          </div>
        ) : (
          <label>
            Length (minutes)
            <input
              type="number"
              min="1"
              step="1"
              value={durationMinutes}
              onInput={(event) => setDurationMinutes(event.currentTarget.value)}
              required
            />
          </label>
        )}
        <div class="session-mode-field">
          <span>Task type</span>
          <div
            class="session-mode-options"
            role="group"
            aria-label="Task type"
          >
            {["public", "private"].map((visibility) => (
              <button
                key={visibility}
                type="button"
                class="session-mode-button"
                aria-pressed={taskVisibility === visibility}
                disabled={isSubmitting}
                onClick={() => setTaskVisibility(visibility)}
              >
                {visibility === "public" ? "Shared" : "Private"}
              </button>
            ))}
          </div>
        </div>
        <div class="session-dialog-actions">
          <button
            type="button"
            class="session-cancel-button"
            disabled={isSubmitting}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            class="create-room-submit"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Starting..." : "Enter"}
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
