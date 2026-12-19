import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../api";

export function JoinSessionDialog({
  roomId,
  sessionId,
  sessionName,
  onClose,
  onJoined,
  mode = "join",
  onCreated,
}) {
  const dialogRef = useRef(null);
  const [tasks, setTasks] = useState([
    { title: "", completionTarget: "1" },
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  function updateTask(index, changes) {
    setTasks((current) =>
      current.map((task, taskIndex) =>
        taskIndex === index ? { ...task, ...changes } : task,
      ),
    );
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    const preparedTasks = [];
    for (let index = 0; index < tasks.length; index += 1) {
      const task = tasks[index];
      if (task.taskId) {
        preparedTasks.push(task);
        continue;
      }

      const title = task.title.trim();
      if (!title) {
        setError(`Task ${index + 1} name is required.`);
        return;
      }

      const completionTarget = Number(task.completionTarget);
      if (!Number.isSafeInteger(completionTarget) || completionTarget < 1) {
        setError(
          `Task ${index + 1} completions needed must be a whole number greater than zero.`,
        );
        return;
      }

      preparedTasks.push({ ...task, title, completionTarget });
    }

    setIsSubmitting(true);
    try {
      let updatedTasks = preparedTasks;
      for (let index = 0; index < updatedTasks.length; index += 1) {
        const taskDraft = updatedTasks[index];
        if (taskDraft.taskId) continue;

        const task = await api.createSessionTask(
          roomId,
          sessionId,
          taskDraft.title,
          taskDraft.completionTarget,
        );
        if (!task?.id) {
          throw new Error("The server did not return the new task.");
        }
        updatedTasks = updatedTasks.map((item, itemIndex) =>
          itemIndex === index ? { ...item, taskId: task.id } : item,
        );
        setTasks(updatedTasks);
      }
      if (mode === "join") {
        onJoined();
      } else {
        await onCreated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create task.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      class="create-room-dialog join-session-dialog"
      aria-labelledby="join-session-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!isSubmitting) onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current && !isSubmitting) onClose();
      }}
    >
      <div class="create-room-header">
        <h2 id="join-session-title">
          {mode === "join" ? "Add a task to join" : "Add tasks to session"}
        </h2>
        <button
          type="button"
          class="dialog-close-button"
          aria-label="Close join session dialog"
          disabled={isSubmitting}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <form onSubmit={handleSubmit} class="create-room-form">
        <p>
          {mode === "join"
            ? `Add a task for “${sessionName}” before entering the session.`
            : "Add one or more tasks to this session."}
        </p>
        <div class="session-task-list">
          {tasks.map((task, index) => (
            <div class="session-task-row" key={index}>
              <div class="session-task-fields">
                <label>
                  Name
                  <input
                    type="text"
                    value={task.title}
                    disabled={isSubmitting || Boolean(task.taskId)}
                    onInput={(event) =>
                      updateTask(index, { title: event.currentTarget.value })
                    }
                    required
                    autoFocus={index === 0}
                  />
                </label>
                <label>
                  Completions needed
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={task.completionTarget}
                    disabled={isSubmitting || Boolean(task.taskId)}
                    onInput={(event) =>
                      updateTask(index, {
                        completionTarget: event.currentTarget.value,
                      })
                    }
                    required
                  />
                </label>
              </div>
              {task.taskId && (
                <span class="session-task-created" role="status">
                  Created
                </span>
              )}
              {index > 0 && !task.taskId && (
                <button
                  type="button"
                  class="remove-session-task-button"
                  aria-label={`Remove task ${index + 1}`}
                  disabled={isSubmitting}
                  onClick={() =>
                    setTasks((current) =>
                      current.filter((_, taskIndex) => taskIndex !== index),
                    )
                  }
                >
                  −
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            class="add-session-task-button"
            disabled={isSubmitting}
            onClick={() =>
              setTasks((current) => [
                ...current,
                { title: "", completionTarget: "1" },
              ])
            }
          >
            + Add another task
          </button>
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
            {isSubmitting
              ? "Creating tasks..."
              : mode === "join"
                ? `Create ${tasks.length === 1 ? "task" : "tasks"} & join`
                : `Add ${tasks.length === 1 ? "task" : "tasks"}`}
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
