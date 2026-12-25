import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../api";
import { JoinSessionDialog } from "./joinSessionDialog";

const SESSION_END_GRACE_MS = 2 * 60 * 1000;

function formatTime(totalSeconds) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const paddedMinutes = String(minutes).padStart(2, "0");
  const paddedSeconds = String(seconds).padStart(2, "0");

  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${paddedMinutes}:${paddedSeconds}`
    : `${paddedMinutes}:${paddedSeconds}`;
}

function getPomodoroPhase(session, elapsedMs) {
  if (!session || session.mode !== "pomodoro") return null;

  const workLengthMinutes = Number(session.workLengthMinutes);
  const restLengthMinutes = Number(session.restLengthMinutes);
  const repeats = Number(session.pomodoroRepeats);
  const hasSettings =
    Number.isSafeInteger(workLengthMinutes) &&
    workLengthMinutes > 0 &&
    Number.isSafeInteger(restLengthMinutes) &&
    restLengthMinutes > 0 &&
    Number.isSafeInteger(repeats) &&
    repeats > 0;

  if (!hasSettings) {
    return {
      label: "Work",
      remainingSeconds: Math.max(
        0,
        Math.ceil((session.durationMinutes * 60 * 1000 - elapsedMs) / 1000),
      ),
      progress: session.durationMinutes > 0
        ? Math.min(Math.max(elapsedMs / (session.durationMinutes * 60 * 1000), 0), 1)
        : 0,
    };
  }

  const workMs = workLengthMinutes * 60 * 1000;
  const restMs = restLengthMinutes * 60 * 1000;
  let phaseElapsed = Math.max(elapsedMs, 0);

  for (let repetition = 0; repetition < repeats; repetition += 1) {
    if (phaseElapsed < workMs) {
      return {
        label: "Work",
        remainingSeconds: Math.ceil((workMs - phaseElapsed) / 1000),
        progress: workMs > 0 ? phaseElapsed / workMs : 0,
      };
    }
    phaseElapsed -= workMs;

    if (repetition < repeats - 1) {
      if (phaseElapsed < restMs) {
        return {
          label: "Rest",
          remainingSeconds: Math.ceil((restMs - phaseElapsed) / 1000),
          progress: restMs > 0 ? 1 - phaseElapsed / restMs : 0,
        };
      }
      phaseElapsed -= restMs;
    }
  }

  return {label: "Work", remainingSeconds: 0, progress: 1};
}

function TaskCompletionBar({taskTitle, completionCount, completionTarget}) {
  const progress = (completionCount / completionTarget) * 100;

  return (
    <div
      class="session-task-completion-bar"
      role="progressbar"
      aria-label={`${taskTitle} completion progress`}
      aria-valuemin={0}
      aria-valuemax={completionTarget}
      aria-valuenow={completionCount}
      aria-valuetext={`${completionCount} of ${completionTarget} completions`}
    >
      <span style={{ width: `${progress}%` }} />
    </div>
  );
}

export function SessionPage({ roomId, sessionId, userId }) {
  const [details, setDetails] = useState(null);
  const [error, setError] = useState("");
  const [sessionStatusError, setSessionStatusError] = useState("");
  const [hasDismissedEndDialog, setHasDismissedEndDialog] = useState(false);
  const [sessionMembers, setSessionMembers] = useState(null);
  const [membersError, setMembersError] = useState("");
  const [sessionTasks, setSessionTasks] = useState(null);
  const [tasksError, setTasksError] = useState("");
  const [updatingTaskIds, setUpdatingTaskIds] = useState(() => new Set());
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const updatingTaskIdsRef = useRef(new Set());

  async function refreshSessionMembers() {
    try {
      setSessionMembers(await api.getSessionMembers(roomId, sessionId));
      setMembersError("");
    } catch (err) {
      setMembersError(
        err instanceof Error
          ? err.message
          : "Unable to refresh session members.",
      );
    }
  }

  useEffect(() => {
    let isCurrent = true;

    Promise.all([api.getRoom(roomId), api.getSession(roomId, sessionId)])
      .then(([room, session]) => {
        if (isCurrent) setDetails({ room, session });
      })
      .catch((err) => {
        if (isCurrent) {
          setError(
            err instanceof Error ? err.message : "Unable to load session.",
          );
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [roomId, sessionId]);

  useEffect(() => {
    let isCurrent = true;

    async function loadTasks() {
      try {
        const tasks = await api.getSessionTasks(roomId, sessionId);
        if (isCurrent) {
          setSessionTasks(tasks);
          setTasksError("");
        }
      } catch (err) {
        if (isCurrent) {
          setTasksError(
            err instanceof Error ? err.message : "Unable to load session tasks.",
          );
        }
      }
    }

    loadTasks();
    const intervalId = window.setInterval(loadTasks, 15000);
    return () => {
      isCurrent = false;
      window.clearInterval(intervalId);
    };
  }, [roomId, sessionId]);

  useEffect(() => {
    let isCurrent = true;
    let hasJoined = false;

    async function loadMembers() {
      try {
        if (!hasJoined) {
          await api.joinSession(roomId, sessionId);
          hasJoined = true;
        }
        const members = await api.getSessionMembers(roomId, sessionId);
        if (isCurrent) {
          setSessionMembers(members);
          setMembersError("");
        }
      } catch (err) {
        if (isCurrent) {
          setMembersError(
            err instanceof Error
              ? err.message
              : "Unable to load session members.",
          );
        }
      }
    }

    loadMembers();
    const intervalId = window.setInterval(loadMembers, 15000);
    return () => {
      isCurrent = false;
      window.clearInterval(intervalId);
    };
  }, [roomId, sessionId]);

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  async function changeTaskCompletion(taskId, delta) {
    if (updatingTaskIdsRef.current.has(taskId)) return;
    updatingTaskIdsRef.current.add(taskId);
    setTasksError("");
    setUpdatingTaskIds((current) => new Set(current).add(taskId));
    try {
      const updatedTask = await api.adjustSessionTaskCompletion(
        roomId,
        sessionId,
        taskId,
        delta,
      );
      if (!updatedTask?.id) {
        throw new Error("The server did not return the updated task.");
      }
      setSessionTasks((current) =>
        current?.map((task) => (task.id === taskId ? updatedTask : task)),
      );
    } catch (err) {
      setTasksError(
        err instanceof Error ? err.message : "Unable to update task progress.",
      );
    } finally {
      updatingTaskIdsRef.current.delete(taskId);
      setUpdatingTaskIds((current) => {
        const next = new Set(current);
        next.delete(taskId);
        return next;
      });
    }
  }

  async function endTask(taskId) {
    if (updatingTaskIdsRef.current.has(taskId)) return;
    updatingTaskIdsRef.current.add(taskId);
    setTasksError("");
    setUpdatingTaskIds((current) => new Set(current).add(taskId));
    try {
      const endedTask = await api.endSessionTask(roomId, sessionId, taskId);
      if (!endedTask?.id || !endedTask.endedAt) {
        throw new Error("The server did not return the completed task.");
      }
      setSessionTasks((current) =>
        current?.map((task) => (task.id === taskId ? endedTask : task)),
      );
      await refreshSessionMembers();
    } catch (err) {
      setTasksError(
        err instanceof Error ? err.message : "Unable to end task.",
      );
    } finally {
      updatingTaskIdsRef.current.delete(taskId);
      setUpdatingTaskIds((current) => {
        const next = new Set(current);
        next.delete(taskId);
        return next;
      });
    }
  }

  async function handleTasksCreated() {
    setIsAddTaskOpen(false);
    try {
      setSessionTasks(await api.getSessionTasks(roomId, sessionId));
      setTasksError("");
      await refreshSessionMembers();
    } catch (err) {
      setTasksError(
        err instanceof Error ? err.message : "Unable to load session tasks.",
      );
    }
  }

  const session = details?.session;
  const orderedSessionTasks = sessionTasks?.slice().sort(
    (first, second) =>
      Number(Boolean(first.endedAt)) - Number(Boolean(second.endedAt)),
  );
  const completedTaskCount =
    sessionTasks?.filter((task) => Boolean(task.endedAt)).length ?? 0;
  const totalTaskCount = sessionTasks?.length ?? 0;
  const remainingSeconds = session
    ? Math.max(
        0,
        Math.ceil(
          (session.startTime + session.durationMinutes * 60 * 1000 - now) /
            1000,
        ),
      )
    : 0;
  const durationMs = session ? session.durationMinutes * 60 * 1000 : 0;
  const elapsedMs = session
    ? Math.min(Math.max(now - session.startTime, 0), durationMs)
    : 0;
  const pomodoroPhase = getPomodoroPhase(session, elapsedMs);
  const progress = pomodoroPhase
    ? pomodoroPhase.progress
    : durationMs > 0
      ? elapsedMs / durationMs
      : 0;
  const timerSeconds = pomodoroPhase
    ? pomodoroPhase.remainingSeconds
    : remainingSeconds;
  const timerMinutes = Math.floor(timerSeconds / 60);
  const timerSecondsRemainder = timerSeconds % 60;
  const circumference = 2 * Math.PI * 52;
  const isSessionEnded = Boolean(
    session && (session.endTime > 0 || remainingSeconds === 0),
  );
  const sessionEndedAt = session
    ? session.endTime > 0
      ? session.endTime
      : session.startTime + durationMs
    : 0;
  const endGraceRemainingMs = isSessionEnded
    ? Math.max(0, sessionEndedAt + SESSION_END_GRACE_MS - now)
    : SESSION_END_GRACE_MS;

  useEffect(() => {
    if (!session) return;
    let isCurrent = true;

    async function checkSessionStatus() {
      try {
        const latestSession = await api.getSession(roomId, sessionId);
        if (!latestSession?.id) {
          throw new Error("The server did not return the session status.");
        }
        if (isCurrent) {
          setSessionStatusError("");
          setDetails((current) => {
            if (!current) return current;
            const previousSession = current.session;
            const hasChanged =
              previousSession.startTime !== latestSession.startTime ||
              previousSession.durationMinutes !== latestSession.durationMinutes ||
              previousSession.endTime !== latestSession.endTime ||
              previousSession.workLengthMinutes !==
                latestSession.workLengthMinutes ||
              previousSession.restLengthMinutes !==
                latestSession.restLengthMinutes ||
              previousSession.pomodoroRepeats !==
                latestSession.pomodoroRepeats ||
              (previousSession.continuationRound || 0) !==
                (latestSession.continuationRound || 0);
            return hasChanged
              ? { ...current, session: latestSession }
              : current;
          });
        }
      } catch (err) {
        if (isCurrent) {
          setSessionStatusError(
            err instanceof Error
              ? err.message
              : "Unable to refresh session status.",
          );
        }
      }
    }

    const intervalId = window.setInterval(
      checkSessionStatus,
      isSessionEnded ? 2000 : 15000,
    );
    return () => {
      isCurrent = false;
      window.clearInterval(intervalId);
    };
  }, [roomId, sessionId, Boolean(session), isSessionEnded]);

  useEffect(() => {
    if (!isSessionEnded) setHasDismissedEndDialog(false);
  }, [isSessionEnded]);

  useEffect(() => {
    if (!session || !isSessionEnded) return;
    let isCurrent = true;
    let timeoutId;

    async function deleteSessionAndReturn() {
      try {
        await api.expireSession(roomId, sessionId);
      } catch (err) {
        if (err?.status === 409) {
          if (isCurrent) {
            timeoutId = window.setTimeout(deleteSessionAndReturn, 5000);
          }
          return;
        }
        if (err?.status !== 404) {
          if (isCurrent) {
            setSessionStatusError(
              err instanceof Error
                ? err.message
                : "Unable to expire the ended session.",
            );
            timeoutId = window.setTimeout(deleteSessionAndReturn, 5000);
          }
          return;
        }
      }

      if (isCurrent) {
        window.location.assign(`/rooms/${encodeURIComponent(roomId)}`);
      }
    }

    timeoutId = window.setTimeout(
      deleteSessionAndReturn,
      Math.max(0, sessionEndedAt + SESSION_END_GRACE_MS - Date.now()),
    );
    return () => {
      isCurrent = false;
      window.clearTimeout(timeoutId);
    };
  }, [
    roomId,
    sessionId,
    Boolean(session),
    isSessionEnded,
    sessionEndedAt,
  ]);

  return (
    <section class="session-page">
      {error ? (
        <>
          <a href={`/rooms/${encodeURIComponent(roomId)}`}>Back to room</a>
          <p role="alert">{error}</p>
        </>
      ) : details ? (
        <>
          <header class="session-page-header">
            <div class="session-page-titles">
              <a
                class="session-room-name"
                href={`/rooms/${encodeURIComponent(roomId)}`}
              >
                {details.room.name}
              </a>
              <h1>{session.name}</h1>
            </div>
          </header>
          {sessionStatusError && <p role="alert">{sessionStatusError}</p>}
          <aside class="session-tasks" aria-labelledby="session-tasks-title">
            <h2 id="session-tasks-title">Session tasks</h2>
            <p class="session-task-summary">
              {`Tasks completed: ${completedTaskCount}/${totalTaskCount}`}
            </p>
            {tasksError && <p role="alert">{tasksError}</p>}
            {sessionTasks === null ? (
              !tasksError && <p role="status">Loading tasks...</p>
            ) : sessionTasks.length === 0 ? (
              <p>No tasks have been added to this session.</p>
            ) : (
              <ul class="session-task-items">
                {orderedSessionTasks.map((task) => {
                  const completionTarget =
                    Number.isSafeInteger(task.completionTarget) &&
                    task.completionTarget > 0
                      ? task.completionTarget
                      : 1;
                  const completionCount = Number.isSafeInteger(
                    task.completionCount,
                  )
                    ? Math.max(
                        0,
                        Math.min(completionTarget, task.completionCount),
                      )
                    : task.completed
                      ? completionTarget
                      : 0;
                  const isComplete = completionCount === completionTarget;
                  const isTaskEnded = Boolean(task.endedAt);
                  const isUpdating = updatingTaskIds.has(task.id);
                  return (
                    <li
                      key={task.id}
                      class={isTaskEnded ? "session-task-completed" : undefined}
                    >
                      <div class="session-task-main">
                        <span>{task.title}</span>
                        {isTaskEnded ? (
                          <div class="session-task-ended-status">
                            <span>Completed</span>
                            {session.taskVisibility !== "private" && (
                              <TaskCompletionBar
                                taskTitle={task.title}
                                completionCount={completionCount}
                                completionTarget={completionTarget}
                              />
                            )}
                          </div>
                        ) : (
                          <div class="session-task-progress">
                            <button
                              type="button"
                              aria-label={`Decrease ${task.title} completions`}
                              disabled={isUpdating || completionCount === 0}
                              onClick={() =>
                                changeTaskCompletion(task.id, -1)
                              }
                            >
                              −
                            </button>
                            <div class="session-task-count-column">
                              <span
                                class="session-task-count"
                                role="status"
                                aria-label={`${completionCount} of ${completionTarget} completions`}
                              >
                                {completionCount}/{completionTarget}
                              </span>
                              {session.taskVisibility !== "private" && (
                                <TaskCompletionBar
                                  taskTitle={task.title}
                                  completionCount={completionCount}
                                  completionTarget={completionTarget}
                                />
                              )}
                            </div>
                            <button
                              type="button"
                              class={
                                isComplete ? "session-task-end-button" : undefined
                              }
                              aria-label={
                                isComplete
                                  ? `End task ${task.title}`
                                  : `Increase ${task.title} completions`
                              }
                              disabled={isUpdating}
                              onClick={() =>
                                isComplete
                                  ? endTask(task.id)
                                  : changeTaskCompletion(task.id, 1)
                              }
                            >
                              {isComplete ? "End Task" : "+"}
                            </button>
                          </div>
                        )}
                      </div>
                      {session.taskVisibility === "private" && (
                        <TaskCompletionBar
                          taskTitle={task.title}
                          completionCount={completionCount}
                          completionTarget={completionTarget}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <button
              type="button"
              class="add-session-task-button"
              onClick={() => setIsAddTaskOpen(true)}
            >
              + Add new task
            </button>
          </aside>
          <aside class="session-members" aria-labelledby="session-members-title">
            <h2 id="session-members-title">Session members</h2>
            {membersError && <p role="alert">{membersError}</p>}
            {sessionMembers === null ? (
              !membersError && <p role="status">Loading members...</p>
            ) : sessionMembers.length === 0 ? (
              <p>No members have joined yet.</p>
            ) : (
              <ul class="session-member-list">
                {sessionMembers
                  .slice()
                  .sort((first, second) => first.joinedAt - second.joinedAt)
                  .map((member) => {
                    const totalTasks =
                      Number.isSafeInteger(member.totalTasks) &&
                      member.totalTasks >= 0
                        ? member.totalTasks
                        : 0;
                    const completedTasks =
                      Number.isSafeInteger(member.completedTasks) &&
                      member.completedTasks >= 0
                        ? Math.min(member.completedTasks, totalTasks)
                        : 0;
                    const completionProgress = totalTasks > 0
                      ? (completedTasks / totalTasks) * 100
                      : 0;

                    return (
                      <li key={member.id}>
                        <div class="session-member-info">
                          <span>
                            {member.displayName}
                            {member.userId === userId && " (you)"}
                          </span>
                          {session.taskVisibility === "private" && (
                            <div
                              class="session-member-task-progress"
                              role="progressbar"
                              aria-label={`${member.displayName} completed tasks`}
                              aria-valuemin={0}
                              aria-valuemax={Math.max(totalTasks, 1)}
                              aria-valuenow={completedTasks}
                              aria-valuetext={`${completedTasks} of ${totalTasks} tasks completed`}
                            >
                              <span
                                style={{ width: `${completionProgress}%` }}
                              />
                            </div>
                          )}
                        </div>
                        <time
                          dateTime={new Date(member.joinedAt).toISOString()}
                        >
                          {new Date(member.joinedAt).toLocaleTimeString([], {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </time>
                      </li>
                    );
                  })}
              </ul>
            )}
          </aside>
          <div class="session-focus">
            <div class="session-timer-ring">
              <svg
                class={`session-progress${pomodoroPhase?.label === "Rest" ? " session-progress-rest" : ""}`}
                viewBox="0 0 120 120"
                role="progressbar"
                aria-label="Session progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress * 100)}
                aria-valuetext={`${Math.round(progress * 100)}% complete`}
              >
                <circle
                  class="session-progress-track"
                  cx="60"
                  cy="60"
                  r="52"
                />
                <circle
                  class="session-progress-value"
                  cx="60"
                  cy="60"
                  r="52"
                  stroke-dasharray={circumference}
                  stroke-dashoffset={circumference * (1 - progress)}
                />
              </svg>
              <div
                class="session-timer"
                role="timer"
                aria-label={`${timerMinutes} minutes ${timerSecondsRemainder} seconds remaining${pomodoroPhase ? ` in ${pomodoroPhase.label.toLowerCase()} phase` : ""}`}
              >
                {pomodoroPhase && (
                  <span class="session-phase">{pomodoroPhase.label}</span>
                )}
                <span>{formatTime(timerSeconds)}</span>
              </div>
            </div>
          </div>
          {isAddTaskOpen && (
            <JoinSessionDialog
              roomId={roomId}
              sessionId={sessionId}
              sessionName={session.name}
              mode="add"
              onClose={() => setIsAddTaskOpen(false)}
              onCreated={handleTasksCreated}
            />
          )}
          {isSessionEnded && !hasDismissedEndDialog && (
            <SessionEndedDialog
              roomId={roomId}
              sessionName={session.name}
              sessionId={sessionId}
              remainingMs={endGraceRemainingMs}
              onClose={() => setHasDismissedEndDialog(true)}
              onContinued={(updatedSession) => {
                setDetails((current) =>
                  current ? { ...current, session: updatedSession } : current,
                );
                setHasDismissedEndDialog(false);
              }}
            />
          )}
        </>
      ) : (
        <p role="status">Loading session...</p>
      )}
    </section>
  );
}

function SessionEndedDialog({
  roomId,
  sessionId,
  sessionName,
  remainingMs,
  onClose,
  onContinued,
}) {
  const dialogRef = useRef(null);
  const [voteSummary, setVoteSummary] = useState(null);
  const [voteError, setVoteError] = useState("");
  const [isVoting, setIsVoting] = useState(false);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  useEffect(() => {
    let isCurrent = true;

    async function loadVoteSummary() {
      try {
        const summary = await api.getSessionVotes(roomId, sessionId);
        if (
          !Number.isSafeInteger(summary?.voteCount) ||
          summary.voteCount < 0 ||
          !Number.isSafeInteger(summary.requiredVotes) ||
          summary.requiredVotes < 0 ||
          typeof summary.hasVoted !== "boolean"
        ) {
          throw new Error("The server returned an invalid session vote summary.");
        }
        if (isCurrent) {
          setVoteSummary((current) => ({
            voteCount: Math.max(current?.voteCount ?? 0, summary.voteCount),
            requiredVotes: summary.requiredVotes,
            hasVoted: Boolean(current?.hasVoted || summary.hasVoted),
          }));
          setVoteError("");
        }
      } catch (err) {
        if (isCurrent) {
          setVoteError(
            err instanceof Error
              ? err.message
              : "Unable to load session votes.",
          );
        }
      }
    }

    loadVoteSummary();
    const intervalId = window.setInterval(loadVoteSummary, 15000);
    return () => {
      isCurrent = false;
      window.clearInterval(intervalId);
    };
  }, [roomId, sessionId]);

  async function handleVote() {
    if (isVoting || voteSummary?.hasVoted) return;

    setIsVoting(true);
    setVoteError("");
    try {
      const summary = await api.voteToContinueSession(roomId, sessionId);
      if (
        !Number.isSafeInteger(summary?.voteCount) ||
        summary.voteCount < 0 ||
        !Number.isSafeInteger(summary.requiredVotes) ||
        summary.requiredVotes < 0 ||
        typeof summary.hasVoted !== "boolean"
      ) {
        throw new Error("The server returned an invalid session vote summary.");
      }
      if (typeof summary.continued !== "boolean") {
        throw new Error("The server did not return the continuation status.");
      }
      if (summary.continued) {
        if (!summary.session?.id) {
          throw new Error("The server did not return the restarted session.");
        }
        onContinued(summary.session);
        return;
      }
      setVoteSummary((current) => ({
        voteCount: Math.max(current?.voteCount ?? 0, summary.voteCount),
        requiredVotes: summary.requiredVotes,
        hasVoted: Boolean(current?.hasVoted || summary.hasVoted),
      }));
    } catch (err) {
      setVoteError(
        err instanceof Error ? err.message : "Unable to submit your vote.",
      );
    } finally {
      setIsVoting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      class="create-room-dialog session-ended-dialog"
      aria-labelledby="session-ended-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <button
        type="button"
        class="dialog-close-button"
        aria-label="Close session ended dialog"
        onClick={onClose}
      >
        ×
      </button>
      <div class="session-ended-content">
        <strong class="session-ended-title" id="session-ended-title">
          The {sessionName} session has ended
        </strong>
        <p class="session-ended-message">
          You can return to the room or vote to continue the session
        </p>
        <p class="session-ended-votes">
          Votes: {voteSummary
            ? `${voteSummary.voteCount}/${voteSummary.requiredVotes}`
            : "_"}
        </p>
        {voteError && (
          <p class="session-ended-vote-error" role="alert">
            {voteError}
          </p>
        )}
      </div>
      <div
        class="session-ended-countdown"
        role="progressbar"
        aria-label="Time remaining before returning to the room"
        aria-valuemin={0}
        aria-valuemax={SESSION_END_GRACE_MS / 1000}
        aria-valuenow={Math.min(
          SESSION_END_GRACE_MS / 1000,
          Math.max(0, Math.ceil(remainingMs / 1000)),
        )}
      >
        <span
          style={{
            width: `${Math.min(
              100,
              Math.max(0, (remainingMs / SESSION_END_GRACE_MS) * 100),
            )}%`,
          }}
        />
      </div>
      <div class="session-ended-actions">
        <button
          type="button"
          class="session-ended-return-button"
          onClick={() =>
            window.location.assign(`/rooms/${encodeURIComponent(roomId)}`)
          }
        >
          Return to room
        </button>
        <button
          type="button"
          class="session-ended-vote-button"
          disabled={
            !voteSummary ||
            voteSummary.hasVoted ||
            isVoting ||
            remainingMs <= 0
          }
          onClick={handleVote}
        >
          {isVoting ? "Submitting vote..." : "Vote to continue"}
        </button>
      </div>
    </dialog>
  );
}
