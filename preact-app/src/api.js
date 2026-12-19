// src/api.js
import { getAuth } from "firebase/auth";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "https://helloworld-4stdjckd2q-uc.a.run.app";

async function fetchWithAuth(endpoint, options = {}) {
  const user = getAuth().currentUser;
  if (!user) throw new Error("User not authenticated");

  const token = await user.getIdToken();

  const headers = {
    ...(options.headers || {}),
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
  const res = await fetch(`${API_BASE}${endpoint}`, { ...options, headers });
  console.log(`Fetched ${res}`);
  if (!res.ok) {
    let message = `API error: ${res.statusText}`;
    try {
      const body = await res.json();
      if (typeof body?.message === "string") message = body.message;
    } catch {
      // Keep the HTTP status message when the response has no JSON body.
    }
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }

  try {
    return await res.json();
  } catch {
    return null;
  }
}

// Export reusable API calls (replace with your endpoints)
export const api = {
  recordUserLogin: () =>
    fetchWithAuth("/api/users/me", {
      method: "POST",
    }),
  getRooms: () => fetchWithAuth("/api/rooms"),
  getRoom: (roomId) => fetchWithAuth(`/api/rooms/${encodeURIComponent(roomId)}`),
  getRoomMembers: (roomId) =>
    fetchWithAuth(`/api/rooms/${encodeURIComponent(roomId)}/users`),
  transferRoomOwnership: (roomId, newOwnerId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/transferOwnership`,
      {
        method: "POST",
        body: JSON.stringify({ newOwnerId }),
      },
    ),
  getRoomSessions: (roomId) =>
    fetchWithAuth(`/api/rooms/${encodeURIComponent(roomId)}/sessions`),
  getSession: (roomId, sessionId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}`,
    ),
  deleteSession: (roomId, sessionId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" },
    ),
  expireSession: (roomId, sessionId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/expire`,
      { method: "POST" },
    ),
  getSessionVotes: (roomId, sessionId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/votes`,
    ),
  voteToContinueSession: (roomId, sessionId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/votes`,
      { method: "POST" },
    ),
  getSessionMembers: (roomId, sessionId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/users`,
    ),
  joinSession: (roomId, sessionId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/users`,
      { method: "POST" },
    ),
  createSessionTask: (roomId, sessionId, title, completionTarget = 1) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/userTasks`,
      {
        method: "POST",
        body: JSON.stringify({ title, completionTarget }),
      },
    ),
  getSessionTasks: (roomId, sessionId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/userTasks`,
    ),
  adjustSessionTaskCompletion: (roomId, sessionId, taskId, delta) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/userTasks/${encodeURIComponent(taskId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ completionDelta: delta }),
      },
    ),
  endSessionTask: (roomId, sessionId, taskId) =>
    fetchWithAuth(
      `/api/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/userTasks/${encodeURIComponent(taskId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ end: true }),
      },
    ),
  createRoomInvite: (roomId) =>
    fetchWithAuth(`/api/rooms/${encodeURIComponent(roomId)}/invite`, {
      method: "POST",
    }),
  deleteRoom: (roomId) =>
    fetchWithAuth(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: "DELETE",
    }),
  updateRoom: (roomId, updates) =>
    fetchWithAuth(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: "PATCH",
      body: JSON.stringify(updates),
    }),
  leaveRoom: (roomId) =>
    fetchWithAuth(`/api/rooms/${encodeURIComponent(roomId)}/leave`, {
      method: "POST",
    }),
  createRoom: (data) =>
    fetchWithAuth("/api/rooms", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  joinRoom: (inviteCode) =>
    fetchWithAuth("/api/rooms/join", {
      method: "POST",
      body: JSON.stringify({ inviteCode }),
    }),
  startSession: (roomId, session) =>
    fetchWithAuth(`/api/rooms/${encodeURIComponent(roomId)}/sessions`, {
      method: "POST",
      body: JSON.stringify(session),
    }),
};