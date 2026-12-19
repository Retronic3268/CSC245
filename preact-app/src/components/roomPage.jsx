import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { StartSession } from "./startSession";

const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ROOM_NAME_LENGTH = 32;
const MAX_ROOM_DESCRIPTION_LENGTH = 128;

function formatRelativeStartTime(startTime, currentTime) {
  const differenceMs = currentTime - startTime;
  const minutesElapsed = Math.floor(differenceMs / 60000);

  if (minutesElapsed < 0) {
    const minutesUntilStart = Math.ceil(Math.abs(differenceMs) / 60000);
    return minutesUntilStart <= 1
      ? "in less than a minute"
      : `in ${minutesUntilStart} minutes`;
  }
  if (minutesElapsed === 0) return "less than a minute ago";
  return `${minutesElapsed} minute${minutesElapsed === 1 ? "" : "s"} ago`;
}

export function RoomPage({ roomId, user }) {
  const [room, setRoom] = useState(null);
  const [error, setError] = useState("");
  const [editingField, setEditingField] = useState("");
  const [editValue, setEditValue] = useState("");
  const [editError, setEditError] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [leaveError, setLeaveError] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [isCreatingInvite, setIsCreatingInvite] = useState(false);
  const [members, setMembers] = useState(null);
  const [membersError, setMembersError] = useState("");
  const [isLoadingMembers, setIsLoadingMembers] = useState(false);
  const [isMembersOpen, setIsMembersOpen] = useState(false);
  const [isOwnershipFormOpen, setIsOwnershipFormOpen] = useState(false);
  const [selectedNewOwnerId, setSelectedNewOwnerId] = useState("");
  const [ownershipError, setOwnershipError] = useState("");
  const [isTransferringOwnership, setIsTransferringOwnership] = useState(false);
  const [isStartSessionOpen, setIsStartSessionOpen] = useState(false);
  const [activeSessions, setActiveSessions] = useState(null);
  const [sessionsError, setSessionsError] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    let isCurrent = true;

    api.getRoom(roomId)
      .then((result) => {
        if (isCurrent) setRoom(result);
      })
      .catch((err) => {
        if (!isCurrent) return;
        if (err?.status === 403) {
          window.location.replace("/");
          return;
        }
        setError(err instanceof Error ? err.message : "Unable to load room.");
      });

    return () => {
      isCurrent = false;
    };
  }, [roomId]);

  useEffect(() => {
    let isCurrent = true;

    async function loadSessions() {
      try {
        const sessions = await api.getRoomSessions(roomId);
        if (isCurrent) {
          setActiveSessions(
            sessions
              .filter((session) => session.endTime === 0)
              .sort((first, second) => second.startTime - first.startTime),
          );
          setSessionsError("");
        }
      } catch (err) {
        if (isCurrent) {
          setSessionsError(
            err instanceof Error ? err.message : "Unable to load sessions.",
          );
        }
      }
    }

    loadSessions();
    const intervalId = window.setInterval(loadSessions, 15000);
    return () => {
      isCurrent = false;
      window.clearInterval(intervalId);
    };
  }, [roomId]);

  useEffect(() => {
    if (!room?.inviteCreatedAt) return;

    const expiresAt = room.inviteCreatedAt + INVITE_TTL_MS;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      setNow(Date.now());
      return;
    }

    const timeoutId = window.setTimeout(() => setNow(Date.now()), remaining);
    return () => window.clearTimeout(timeoutId);
  }, [room?.inviteCreatedAt]);

  const hasActiveInvite =
    Boolean(room?.inviteCode) &&
    Number.isFinite(room?.inviteCreatedAt) &&
    now < room.inviteCreatedAt + INVITE_TTL_MS;
  const isOwner = room?.ownerId === user.uid;
  const orderedMembers = members?.slice().sort(
    (first, second) =>
      Number(second.userId === user.uid) - Number(first.userId === user.uid),
  );
  const transferCandidates = orderedMembers?.filter(
    (member, index, list) =>
      member.userId !== user.uid &&
      list.findIndex((candidate) => candidate.userId === member.userId) === index,
  ) || [];

  async function loadMembers() {
    setMembersError("");
    setIsLoadingMembers(true);
    try {
      setMembers(await api.getRoomMembers(roomId));
    } catch (err) {
      setMembersError(err instanceof Error ? err.message : "Unable to load members.");
    } finally {
      setIsLoadingMembers(false);
    }
  }

  async function handleToggleMembers() {
    if (isMembersOpen) {
      setIsMembersOpen(false);
      return;
    }

    setIsMembersOpen(true);
    if (members === null && !isLoadingMembers) await loadMembers();
  }

  async function handleTransferOwnership(event) {
    event.preventDefault();
    const newOwner = transferCandidates.find(
      (member) => member.userId === selectedNewOwnerId,
    );
    if (!newOwner) {
      setOwnershipError("Select a room member.");
      return;
    }
    if (!window.confirm(
      `Transfer room ownership to ${newOwner.displayName}? You will no longer be the owner.`,
    )) {
      return;
    }

    setOwnershipError("");
    setIsTransferringOwnership(true);
    try {
      const updatedRoom = await api.transferRoomOwnership(
        roomId,
        newOwner.userId,
      );
      if (!updatedRoom?.id || updatedRoom.ownerId !== newOwner.userId) {
        throw new Error("The server did not confirm the ownership transfer.");
      }
      setRoom((currentRoom) => ({ ...currentRoom, ...updatedRoom }));
      setMembers((currentMembers) =>
        currentMembers?.map((member) => ({
          ...member,
          role: member.userId === newOwner.userId
            ? "owner"
            : member.userId === user.uid
              ? "member"
              : member.role,
        })),
      );
      setIsOwnershipFormOpen(false);
      setSelectedNewOwnerId("");
    } catch (err) {
      setOwnershipError(
        err instanceof Error
          ? err.message
          : "Unable to transfer room ownership.",
      );
    } finally {
      setIsTransferringOwnership(false);
    }
  }

  async function handleGenerateInvite() {
    setInviteError("");
    setIsCreatingInvite(true);
    try {
      const invite = await api.createRoomInvite(roomId);
      if (!invite?.inviteCode || !Number.isFinite(invite.createdAt)) {
        throw new Error("The server did not return a valid invite code.");
      }
      setRoom((currentRoom) => ({
        ...currentRoom,
        inviteCode: invite.inviteCode,
        inviteCreatedAt: invite.createdAt,
      }));
      setNow(Date.now());
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : "Unable to create invite.");
    } finally {
      setIsCreatingInvite(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Delete "${room.name}"? This cannot be undone.`)) {
      return;
    }

    setDeleteError("");
    setIsDeleting(true);
    try {
      await api.deleteRoom(roomId);
      window.location.replace("/");
    } catch (err) {
      if (err?.status === 404) {
        window.location.replace("/");
        return;
      }
      setDeleteError(err instanceof Error ? err.message : "Unable to delete room.");
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleLeave() {
    if (!window.confirm(`Leave "${room.name}"? You will need an invite to rejoin.`)) {
      return;
    }

    setLeaveError("");
    setIsLeaving(true);
    try {
      await api.leaveRoom(roomId);
      window.location.replace("/");
    } catch (err) {
      setLeaveError(err instanceof Error ? err.message : "Unable to leave room.");
    } finally {
      setIsLeaving(false);
    }
  }

  function startEditing(field) {
    setEditingField(field);
    setEditValue(room[field] || "");
    setEditError("");
  }

  function cancelEditing() {
    setEditingField("");
    setEditValue("");
    setEditError("");
  }

  async function handleSaveEdit(event) {
    event.preventDefault();
    setEditError("");

    const value = editValue.trim();
    if (editingField === "name" && !value) {
      setEditError("Room name is required.");
      return;
    }
    const maxLength = editingField === "name"
      ? MAX_ROOM_NAME_LENGTH
      : MAX_ROOM_DESCRIPTION_LENGTH;
    if (value.length > maxLength) {
      setEditError(
        `Room ${editingField} must be ${maxLength} characters or fewer.`,
      );
      return;
    }

    setIsSavingEdit(true);
    try {
      const updatedRoom = await api.updateRoom(roomId, {
        [editingField]: value,
      });
      if (!updatedRoom?.id) {
        throw new Error("The server did not return the updated room.");
      }
      setRoom((currentRoom) => ({ ...currentRoom, ...updatedRoom }));
      cancelEditing();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Unable to update room.");
    } finally {
      setIsSavingEdit(false);
    }
  }

  function renderEditButton(field, label) {
    return isOwner && editingField !== field ? (
      <button
        type="button"
        class="room-edit-button"
        aria-label={`Edit room ${label}`}
        title={`Edit room ${label}`}
        onClick={() => startEditing(field)}
      >
        <svg
          class="room-edit-icon"
          viewBox="0 0 24 24"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M4 20h4l11-11-4-4L4 16v4Z" />
          <path d="m13.5 6.5 4 4" />
        </svg>
      </button>
    ) : null;
  }

  function renderEditForm(field, label, maxLength) {
    if (editingField !== field) return null;

    return (
      <form class="room-edit-form" onSubmit={handleSaveEdit}>
        {field === "name" ? (
          <input
            type="text"
            aria-label={`Room ${label}`}
            value={editValue}
            maxLength={maxLength}
            onInput={(event) => setEditValue(event.currentTarget.value)}
            autoFocus
            required
          />
        ) : (
          <textarea
            aria-label={`Room ${label}`}
            value={editValue}
            maxLength={maxLength}
            onInput={(event) => setEditValue(event.currentTarget.value)}
            autoFocus
          />
        )}
        {editError && <p role="alert">{editError}</p>}
        <div class="room-edit-actions">
          <button type="submit" disabled={isSavingEdit}>
            {isSavingEdit ? "Saving..." : "Save"}
          </button>
          <button
            type="button"
            disabled={isSavingEdit}
            onClick={cancelEditing}
          >
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return (
    <section class="room-page">
      <header class="room-page-header">
        <a href="/">Back to rooms</a>
        {room && (
          <div class="room-heading">
            {editingField === "name" ? (
              renderEditForm("name", "name", MAX_ROOM_NAME_LENGTH)
            ) : (
              <div class="room-title-row">
                <h1>{room.name}</h1>
                {renderEditButton("name", "name")}
              </div>
            )}
            {editingField === "description" ? (
              renderEditForm(
                "description",
                "description",
                MAX_ROOM_DESCRIPTION_LENGTH,
              )
            ) : (room.description || isOwner) ? (
              <div class="room-description-row">
                <p class="room-description">
                  {room.description || "Add a description"}
                </p>
                {renderEditButton("description", "description")}
              </div>
            ) : null}
          </div>
        )}
        {room && (
          <div class="room-members-container">
            <button
              type="button"
              class="room-members-button"
              aria-expanded={isMembersOpen}
              aria-controls="room-members-list"
              onClick={handleToggleMembers}
            >
              Members
            </button>
            {isMembersOpen && (
              <div class="room-members-panel" id="room-members-list">
                <h2>Room members</h2>
                {isLoadingMembers ? (
                  <p role="status">Loading members...</p>
                ) : membersError ? (
                  <>
                    <p role="alert">{membersError}</p>
                    <button
                      type="button"
                      class="room-members-retry"
                      onClick={loadMembers}
                    >
                      Try again
                    </button>
                  </>
                ) : (
                  <ul class="room-members-list">
                    {orderedMembers?.map((member) => (
                      <li key={member.id}>
                        <span class="room-member-name">
                          {member.role === "owner" && (
                            <span
                              class="room-member-owner"
                              role="img"
                              aria-label="Room owner"
                              title="Room owner"
                            >
                              👑
                            </span>
                          )}
                          {member.displayName}
                          {member.userId === user.uid && " (you)"}
                        </span>
                      </li>
                    ))}
                    {members?.length === 0 && <li>No members found.</li>}
                  </ul>
                )}
                {isOwner && transferCandidates.length > 0 && (
                  <div class="room-ownership-controls">
                    <button
                      type="button"
                      class="room-ownership-toggle"
                      disabled={isTransferringOwnership}
                      onClick={() => {
                        setIsOwnershipFormOpen((isOpen) => !isOpen);
                        setOwnershipError("");
                      }}
                    >
                      {isOwnershipFormOpen
                        ? "Cancel transfer"
                        : "Transfer room ownership"}
                    </button>
                    {isOwnershipFormOpen && (
                      <form
                        class="room-ownership-form"
                        onSubmit={handleTransferOwnership}
                      >
                        <label for="room-new-owner">Select a member</label>
                        <select
                          id="room-new-owner"
                          value={selectedNewOwnerId}
                          onChange={(event) =>
                            setSelectedNewOwnerId(event.currentTarget.value)
                          }
                          disabled={isTransferringOwnership}
                          required
                        >
                          <option value="" disabled>
                            Choose a member
                          </option>
                          {transferCandidates.map((member) => (
                            <option key={member.userId} value={member.userId}>
                              {member.displayName}
                            </option>
                          ))}
                        </select>
                        {ownershipError && (
                          <p role="alert">{ownershipError}</p>
                        )}
                        <button
                          type="submit"
                          class="room-ownership-submit"
                          disabled={
                            !selectedNewOwnerId || isTransferringOwnership
                          }
                        >
                          {isTransferringOwnership
                            ? "Transferring..."
                            : "Confirm transfer"}
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : room ? (
        <>
          <section class="room-sessions" aria-labelledby="room-sessions-title">
            <h2 id="room-sessions-title">Active sessions</h2>
            {sessionsError ? (
              <p role="alert">{sessionsError}</p>
            ) : activeSessions === null ? (
              <p role="status">Loading sessions...</p>
            ) : activeSessions.length === 0 ? (
              <p>No active sessions right now.</p>
            ) : (
              <ul class="room-session-list">
                {activeSessions.map((session) => (
                  <li key={session.id}>
                    <button
                      type="button"
                      class="room-session-link"
                      onClick={() =>
                        window.location.assign(
                          `/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(session.id)}`,
                        )
                      }
                    >
                      <span class="room-session-name">
                        {session.name || `${session.mode || "Focus"} session`}
                      </span>
                      <span>
                        <span class="room-session-mode">
                          {session.mode || "Focus"}
                        </span>
                        {" · "}{session.durationMinutes} min · Started{" "}
                        {formatRelativeStartTime(session.startTime, now)}
                        {" · "}{session.memberCount} member
                        {session.memberCount === 1 ? "" : "s"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              class="join-room-button"
              onClick={() => setIsStartSessionOpen(true)}
            >
              Start session
            </button>
          </section>
          <div class="room-page-actions">
            {room.ownerId === user.uid ? (
              <>
                {hasActiveInvite ? (
                  <div class="room-invite-details">
                    <p>Share this code to invite someone to the room:</p>
                    <code>{room.inviteCode}</code>
                    <p>
                      Expires {new Date(
                        room.inviteCreatedAt + INVITE_TTL_MS,
                      ).toLocaleString()}
                    </p>
                  </div>
                ) : room.inviteCode ? (
                  <p role="status">The invite code has expired.</p>
                ) : null}
                {inviteError && <p role="alert">{inviteError}</p>}
                {deleteError && <p role="alert">{deleteError}</p>}
                <div class="room-action-buttons">
                  <button
                    type="button"
                    class="invite-room-button"
                    disabled={isCreatingInvite || isDeleting}
                    onClick={handleGenerateInvite}
                  >
                    {isCreatingInvite
                      ? "Generating invite..."
                      : hasActiveInvite
                        ? "Generate new invite"
                        : "Generate invite"}
                  </button>
                  <button
                    type="button"
                    class="delete-room-button"
                    disabled={isDeleting || isCreatingInvite}
                    onClick={handleDelete}
                  >
                    {isDeleting ? "Deleting..." : "Delete room"}
                  </button>
                </div>
              </>
            ) : (
              <>
                {leaveError && <p role="alert">{leaveError}</p>}
                <div class="room-action-buttons">
                  <button
                    type="button"
                    class="leave-room-button"
                    disabled={isLeaving}
                    onClick={handleLeave}
                  >
                    {isLeaving ? "Leaving..." : "Leave room"}
                  </button>
                </div>
              </>
            )}
          </div>
          {isStartSessionOpen && (
            <StartSession
              roomId={roomId}
              onClose={() => setIsStartSessionOpen(false)}
              onStarted={(session) => {
                setActiveSessions((current) => [
                  session,
                  ...(current || []).filter((item) => item.id !== session.id),
                ]);
                setIsStartSessionOpen(false);
              }}
            />
          )}
        </>
      ) : (
        <p role="status">Loading room...</p>
      )}
    </section>
  );
}
