/**
 * Import function triggers from their respective submodules:
 *
 * const {onCall} = require("firebase-functions/v2/https");
 * const {onDocumentWritten} = require("firebase-functions/v2/firestore");
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */
const {setGlobalOptions} = require("firebase-functions");
const {onRequest} = require("firebase-functions/https");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const dataLayer = require("./dataLayer.js");
const admin = require("firebase-admin");
const {randomBytes} = require("node:crypto");

const ROOM_INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_END_GRACE_MS = 2 * 60 * 1000;
const MAX_ROOM_NAME_LENGTH = 32;
const MAX_ROOM_DESCRIPTION_LENGTH = 128;

// For cost control, you can set the maximum number of containers that can be
// running at the same time. This helps mitigate the impact of unexpected
// traffic spikes by instead downgrading performance. This limit is a
// per-function limit. You can override the limit for each function using the
// `maxInstances` option in the function's options, e.g.
// `onRequest({ maxInstances: 5 }, (req, res) => { ... })`.
// NOTE: setGlobalOptions does not apply to functions using the v1 API. V1
// functions should each use functions.runWith({ maxInstances: 10 }) instead.
// In the v1 API, each function can only serve one request per container, so
// this will be the maximum concurrent request count.
setGlobalOptions({ maxInstances: 10 });

exports.cleanupExpiredSessions = onSchedule("every 1 minutes", async () => {
  const now = Date.now();
  const expiredSessions = await admin.firestore()
      .collection("sessions")
      .where("expirationAt", "<=", now)
      .get();

  await Promise.all(expiredSessions.docs.map((document) =>
    dataLayer.expireSessionIfDue(document.data().roomId, document.id),
  ));
});

// Create and deploy your first functions
// https://firebase.google.com/docs/functions/get-started 

async function getAuthUser(req) {
  const token = getToken(req);
  if (!token) return null;

  try {
    return await admin.auth().verifyIdToken(token);
  } catch (error) {
    logger.warn("Firebase ID token verification failed", {code: error.code});
    return null;
  }
}

exports.helloWorld = onRequest({invoker: "public"}, async (request, response) => {
  if (getCors(request, response)) {
    return;
  }

  const user = await getAuthUser(request);
  if (!user) {
    return response.status(401).send({message: "Authentication required"});
  }

  logRequestData(request);
  console.log("Authenticated user:", user.uid);
  const method = request.method.toUpperCase();
  const path = getPath(request);
  console.log("Method: " + method + ", Path: " + path);

  const {roomId} = extractPathIds(path);
  const isLeaveRoomRequest = matchesPath(path, "/api/rooms/{roomId}/leave");
  if (roomId && path !== "/api/rooms/join" && !isLeaveRoomRequest) {
    const room = await dataLayer.getRoom(roomId);
    if (!room) {
      return response.status(404).send({message: "roomId not found"});
    }

    if (room.ownerId === user.uid) {
      await dataLayer.ensureRoomMember(room.id, user.uid, "owner");
    }

    const [membership] = await dataLayer.listRoomMembers({
      roomId,
      userId: user.uid,
    });
    if (!membership) {
      return response.status(403).send({message: "Room membership required"});
    }
  }

  if (path === "/api/users/me") {
    if (method === "POST") {
      const email = typeof user.email === "string" ? user.email : "";
      const displayName = typeof user.name === "string" && user.name.trim()
        ? user.name.trim()
        : email.split("@")[0] || user.uid;
      return response.status(200).send(await dataLayer.recordUserLogin({
        id: user.uid,
        displayName,
        email,
        lastLoginAt: user.auth_time * 1000,
      }));
    }
  } else if (matchesPath(path, "/api/rooms")) {
    if (method === "GET") {
      console.log("Matched GET /rooms");
      const [rooms, memberships] = await Promise.all([
        dataLayer.listRooms(),
        dataLayer.listRoomMembers({userId: user.uid}),
      ]);
      const memberRoomIds = new Set(memberships.map((membership) => membership.roomId));
      const ownedRoomsWithoutMembership = rooms.filter((room) =>
        room.ownerId === user.uid && !memberRoomIds.has(room.id),
      );
      await Promise.all(ownedRoomsWithoutMembership.map((room) =>
        dataLayer.ensureRoomMember(room.id, user.uid, "owner"),
      ));
      for (const room of ownedRoomsWithoutMembership) {
        memberRoomIds.add(room.id);
      }

      const memberRooms = rooms.filter((room) => memberRoomIds.has(room.id));
      return response.status(200).send(memberRooms.map(stripRoomInvite));
    }
    if (method === "POST") {
      console.log("Matched POST /rooms");
      const name = typeof request.body?.name === "string"
        ? request.body.name.trim()
        : "";
      const missingFields = getMissingRequiredFields({name}, ["name"]);
      if (missingFields.length > 0) {
        return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      }
      if (name.length > MAX_ROOM_NAME_LENGTH) {
        return response.status(400).send({
          message: `Room name must be ${MAX_ROOM_NAME_LENGTH} characters or fewer`,
        });
      }

      const descriptionInput = request.body?.description;
      if (descriptionInput !== undefined && descriptionInput !== null &&
          typeof descriptionInput !== "string") {
        return response.status(400).send({message: "Room description must be text"});
      }
      const description = typeof descriptionInput === "string"
        ? descriptionInput.trim()
        : "";
      if (description.length > MAX_ROOM_DESCRIPTION_LENGTH) {
        return response.status(400).send({
          message: `Room description must be ${MAX_ROOM_DESCRIPTION_LENGTH} characters or fewer`,
        });
      }
      const room = await dataLayer.createRoom({
        name,
        description,
        ownerId: user.uid,
      });
      await dataLayer.ensureRoomMember(room.id, user.uid, "owner");
      return response.status(201).send(room);
    }
  } else if (matchesPath(path, "/api/rooms/join")) {
    if (method === "POST") {
      const inviteCode = typeof request.body?.inviteCode === "string"
        ? request.body.inviteCode.trim()
        : "";
      if (!inviteCode) {
        return response.status(400).send({message: "Invite code is required"});
      }

      const [room] = await dataLayer.listRooms({inviteCode});
      if (!room) return response.status(404).send({message: "Invite code not found"});

      const expiresAt = room.inviteCreatedAt + ROOM_INVITE_TTL_MS;
      if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) {
        return response.status(410).send({message: "Invite code has expired"});
      }

      await dataLayer.ensureRoomMember(
        room.id,
        user.uid,
        room.ownerId === user.uid ? "owner" : "member",
      );

      return response.status(200).send(stripRoomInvite(room));
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/invite")) {
    const {roomId} = extractPathIds(path);
    const room = await dataLayer.getRoom(roomId);
    if (method === "POST") {
      if (!room) return response.status(404).send({message: "roomId not found"});
      if (room.ownerId !== user.uid) {
        return response.status(403).send({message: "Only the room owner can create an invite"});
      }

      const inviteCode = randomBytes(9).toString("base64url");
      const createdAt = Date.now();
      await dataLayer.updateRoom(roomId, {
        inviteCode,
        inviteCreatedAt: createdAt,
      });
      return response.status(201).send({
        inviteCode,
        createdAt,
        expiresAt: createdAt + ROOM_INVITE_TTL_MS,
      });
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/leave")) {
    const {roomId} = extractPathIds(path);
    const room = await dataLayer.getRoom(roomId);
    if (!room) return response.status(404).send({message: "roomId not found"});
    if (room.ownerId === user.uid) {
      return response.status(403).send({message: "The room owner cannot leave the room"});
    }

    const [membership] = await dataLayer.listRoomMembers({
      roomId,
      userId: user.uid,
    });
    if (membership) {
      await dataLayer.deleteRoomMember(membership.id);
    }
    return response.status(204).send();
  } else if (matchesPath(path, "/api/rooms/{roomId}")) {
    const {roomId} = extractPathIds(path);
    const room = await dataLayer.getRoom(roomId);
    if (method === "GET") {
      console.log("Matched GET /rooms/{roomId}");
      if (!room) return response.status(404).send({message: "roomId not found"});
      if (room.ownerId === user.uid) {
        await dataLayer.ensureRoomMember(room.id, user.uid, "owner");
      }
      return response.status(200).send(
        room.ownerId === user.uid ? room : stripRoomInvite(room),
      );
    }
    if (method === "PATCH") {
      console.log("Matched PATCH /rooms/{roomId}");
      if (!room) return response.status(404).send({message: "roomId not found"});
      if (room.ownerId !== user.uid) {
        return response.status(403).send({message: "Only the room owner can update this room"});
      }
      if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
        return response.status(400).send({message: "Room updates must be an object"});
      }
      const unsupportedFields = Object.keys(request.body).filter(
          (field) => !["name", "description"].includes(field),
      );
      if (unsupportedFields.length) {
        return response.status(400).send({
          message: `Unsupported room field(s): ${unsupportedFields.join(", ")}`,
        });
      }
      const updates = {};
      if (Object.prototype.hasOwnProperty.call(request.body, "name")) {
        const name = typeof request.body.name === "string"
          ? request.body.name.trim()
          : "";
        if (!name) {
          return response.status(400).send({message: "Room name is required"});
        }
        if (name.length > MAX_ROOM_NAME_LENGTH) {
          return response.status(400).send({
            message: `Room name must be ${MAX_ROOM_NAME_LENGTH} characters or fewer`,
          });
        }
        updates.name = name;
      }
      if (Object.prototype.hasOwnProperty.call(request.body, "description")) {
        if (typeof request.body.description !== "string") {
          return response.status(400).send({message: "Room description must be text"});
        }
        const description = request.body.description.trim();
        if (description.length > MAX_ROOM_DESCRIPTION_LENGTH) {
          return response.status(400).send({
            message: `Room description must be ${MAX_ROOM_DESCRIPTION_LENGTH} characters or fewer`,
          });
        }
        updates.description = description;
      }
      if (!Object.keys(updates).length) {
        return response.status(400).send({
          message: "Provide at least one of: name, description",
        });
      }
      return response.status(200).send(await dataLayer.updateRoom(roomId, updates));
    }
    if (method === "DELETE") {
      console.log("Matched DELETE /rooms/{roomId}");
      if (!room) return response.status(404).send({message: "roomId not found"});
      if (room.ownerId !== user.uid) {
        return response.status(403).send({message: "Only the room owner can delete this room"});
      }
      await dataLayer.deleteRoom(roomId);
      return response.status(204).send();
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/sessions")) {
    const {roomId} = extractPathIds(path);
    if (method === "GET") {
      console.log("Matched GET /rooms/{roomId}/sessions");
      const [sessions, members] = await Promise.all([
        dataLayer.listSessions({roomId}),
        dataLayer.listSessionMembers({roomId}),
      ]);
      const memberCounts = new Map();
      for (const member of members) {
        memberCounts.set(
          member.sessionId,
          (memberCounts.get(member.sessionId) || 0) + 1,
        );
      }
      return response.status(200).send(
        sessions.map((session) => ({
          ...session,
          memberCount: memberCounts.get(session.id) || 0,
        })),
      );
    }
    if (method === "POST") {
      console.log("Matched POST /rooms/{roomId}/sessions");
      const name = typeof request.body?.name === "string"
        ? request.body.name.trim()
        : "";
      if (!name) {
        return response.status(400).send({message: "Session name is required"});
      }
      const {mode, durationMinutes} = request.body || {};
      const taskVisibility = request.body?.taskVisibility ?? "public";
      if (!["pomodoro", "session"].includes(mode)) {
        return response.status(400).send({message: "Session type must be pomodoro or session"});
      }
      if (!["public", "private"].includes(taskVisibility)) {
        return response.status(400).send({
          message: "Task visibility must be public or private",
        });
      }
      let pomodoroSettings = {};
      if (mode === "pomodoro") {
        const {workLengthMinutes, restLengthMinutes, pomodoroRepeats} =
          request.body || {};
        if (
          !Number.isSafeInteger(workLengthMinutes) ||
          workLengthMinutes < 1 ||
          !Number.isSafeInteger(restLengthMinutes) ||
          restLengthMinutes < 1 ||
          !Number.isSafeInteger(pomodoroRepeats) ||
          pomodoroRepeats < 1
        ) {
          return response.status(400).send({
            message: "Pomodoro work length, rest length, and repeats must be whole numbers greater than zero",
          });
        }
        pomodoroSettings = {
          workLengthMinutes,
          restLengthMinutes,
          pomodoroRepeats,
        };
      } else if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 1) {
        return response.status(400).send({
          message: "Session length must be a whole number of minutes greater than zero",
        });
      }
      const calculatedDurationMinutes =
        mode === "pomodoro"
          ? pomodoroSettings.workLengthMinutes * pomodoroSettings.pomodoroRepeats +
            pomodoroSettings.restLengthMinutes *
              (pomodoroSettings.pomodoroRepeats - 1)
          : durationMinutes;
      const startTime = Date.now();
      return response.status(201).send(await dataLayer.createSession({
        roomId,
        userId: user.uid,
        name,
        startTime,
        endTime: 0,
        expirationAt:
          startTime + calculatedDurationMinutes * 60 * 1000 + SESSION_END_GRACE_MS,
        continuationRound: 0,
        mode,
        durationMinutes: calculatedDurationMinutes,
        originalDurationMinutes: calculatedDurationMinutes,
        ...pomodoroSettings,
        taskVisibility,
      }));
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/sessions/{sessionId}/expire")) {
    if (method !== "POST") {
      return response.status(405).send({message: "Method not allowed"});
    }
    const {roomId, sessionId} = extractPathIds(path);
    const session = await dataLayer.getSession(sessionId);
    if (!session || session.roomId !== roomId) {
      return response.status(404).send({message: "sessionId not found"});
    }

    const result = await dataLayer.expireSessionIfDue(roomId, sessionId);
    if (!result) {
      return response.status(404).send({message: "sessionId not found"});
    }
    if (!result.expired) {
      return response.status(409).send({
        message: "The session is not ready to expire",
      });
    }
    return response.status(204).send();
  } else if (matchesPath(path, "/api/rooms/{roomId}/sessions/{sessionId}")) {
    const {roomId, sessionId} = extractPathIds(path);
    const session = await dataLayer.getSession(sessionId);
    if (method === "GET") {
      console.log("Matched GET /rooms/{roomId}/sessions/{sessionId}");
      if (!session || session.roomId !== roomId) return response.status(404).send({message: "sessionId not found"});
      return response.status(200).send(session);
    }
    if (method === "PUT") {
      console.log("Matched PUT /rooms/{roomId}/sessions/{sessionId}");
      if (!session || session.roomId !== roomId) return response.status(404).send({message: "sessionId not found"});
      const updates = pickFields(request.body, [
        "userId", "startTime", "endTime", "mode", "durationMinutes",
      ]);
      if (
        Object.prototype.hasOwnProperty.call(updates, "startTime") ||
        Object.prototype.hasOwnProperty.call(updates, "endTime") ||
        Object.prototype.hasOwnProperty.call(updates, "durationMinutes")
      ) {
        const updatedSession = {...session, ...updates};
        const endTime = updatedSession.endTime > 0
          ? updatedSession.endTime
          : updatedSession.startTime + updatedSession.durationMinutes * 60 * 1000;
        updates.expirationAt = endTime + SESSION_END_GRACE_MS;
      }
      return response.status(200).send(
        await dataLayer.updateSession(sessionId, updates),
      );
    }
    if (method === "DELETE") {
      console.log("Matched DELETE /rooms/{roomId}/sessions/{sessionId}");
      if (!session || session.roomId !== roomId) return response.status(404).send({message: "sessionId not found"});
      await dataLayer.deleteSession(sessionId);
      return response.status(204).send();
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/sessions/{sessionId}/votes")) {
    const {roomId, sessionId} = extractPathIds(path);
    const session = await dataLayer.getSession(sessionId);
    if (!session || session.roomId !== roomId) {
      return response.status(404).send({message: "sessionId not found"});
    }

    const [membership] = await dataLayer.listSessionMembers({
      roomId,
      sessionId,
      userId: user.uid,
    });
    if (!membership) {
      return response.status(403).send({
        message: "Session membership required to vote",
      });
    }

    if (method === "GET") {
      return response.status(200).send(
        await dataLayer.getSessionVoteSummary(roomId, sessionId, user.uid),
      );
    }
    if (method === "POST") {
      const sessionEndTime = session.endTime > 0
        ? session.endTime
        : session.startTime + session.durationMinutes * 60 * 1000;
      if (Date.now() >= sessionEndTime + SESSION_END_GRACE_MS) {
        return response.status(410).send({
          message: "The session voting period has ended",
        });
      }
      const hasEnded = session.endTime > 0 ||
        session.startTime + session.durationMinutes * 60 * 1000 <= Date.now();
      if (!hasEnded) {
        return response.status(409).send({
          message: "The session has not ended yet",
        });
      }
      return response.status(200).send(
        await dataLayer.voteForSessionContinuation({
          roomId,
          sessionId,
          userId: user.uid,
        }),
      );
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/sessions/{sessionId}/users")) {
    const {roomId, sessionId} = extractPathIds(path);
    const session = await dataLayer.getSession(sessionId);
    if (!session || session.roomId !== roomId) {
      return response.status(404).send({message: "sessionId not found"});
    }
    if (method === "GET") {
      console.log("Matched GET /rooms/{roomId}/sessions/{sessionId}/users");
      const [membership] = await dataLayer.listSessionMembers({
        roomId,
        sessionId,
        userId: user.uid,
      });
      if (!membership) {
        return response.status(403).send({
          message: "Session membership required to view members",
        });
      }
      return response.status(200).send(
        await dataLayer.listSessionMembersWithNames(roomId, sessionId),
      );
    }
    if (method === "POST") {
      console.log("Matched POST /rooms/{roomId}/sessions/{sessionId}/users");
      return response.status(200).send(await dataLayer.ensureSessionMember({
        roomId,
        sessionId,
        userId: user.uid,
      }));
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/sessions/{sessionId}/users/{userId}")) {
    const {roomId, sessionId, userId} = extractPathIds(path);
    const session = await dataLayer.getSession(sessionId);
    if (!session || session.roomId !== roomId) {
      return response.status(404).send({message: "sessionId not found"});
    }
    const member = (
      await dataLayer.listSessionMembers({roomId, sessionId, userId})
    )[0];
    if (method === "GET") {
      const [requesterMembership] = await dataLayer.listSessionMembers({
        roomId,
        sessionId,
        userId: user.uid,
      });
      if (!requesterMembership) {
        return response.status(403).send({
          message: "Session membership required to view members",
        });
      }
      if (!member) return response.status(404).send({message: "userId not found"});
      return response.status(200).send(member);
    }
    if (method === "DELETE") {
      if (!member) return response.status(404).send({message: "userId not found"});
      const room = await dataLayer.getRoom(roomId);
      if (!room) return response.status(404).send({message: "roomId not found"});
      const canRemoveMember =
        (userId === user.uid && room.ownerId !== user.uid) ||
        (room.ownerId === user.uid && userId !== user.uid);
      if (!canRemoveMember) {
        return response.status(403).send({
          message: "Members can only remove themselves; only the owner can remove others",
        });
      }
      await dataLayer.deleteSessionMember(member.id);
      return response.status(204).send();
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/sessions/{sessionId}/userTasks")) {
    const {roomId, sessionId} = extractPathIds(path);
    const session = await dataLayer.getSession(sessionId);
    if (!session || session.roomId !== roomId) {
      return response.status(404).send({message: "sessionId not found"});
    }
    if (method === "GET") {
      const filters = {roomId, sessionId};
      if (session.taskVisibility === "private") {
        filters.userId = user.uid;
      }
      return response.status(200).send(
        await dataLayer.listTasks(filters),
      );
    }
    if (method === "POST") {
      const title = typeof request.body?.title === "string"
        ? request.body.title.trim()
        : "";
      if (!title) {
        return response.status(400).send({message: "Task title is required"});
      }
      const completionTarget = request.body?.completionTarget ?? 1;
      if (!Number.isSafeInteger(completionTarget) || completionTarget < 1) {
        return response.status(400).send({
          message: "Completions needed must be a whole number greater than zero",
        });
      }
      await dataLayer.ensureSessionMember({
        roomId,
        sessionId,
        userId: user.uid,
      });
      const task = await dataLayer.createSessionTask({
        userId: user.uid,
        roomId,
        sessionId,
        title,
        completionTarget,
        completionCount: 0,
        completed: false,
        completedAt: null,
        endedAt: null,
      });
      if (!task) {
        return response.status(409).send({
          message: "Unable to update the session member task count",
        });
      }
      return response.status(201).send(task);
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/sessions/{sessionId}/userTasks/{taskId}")) {
    const {roomId, sessionId, taskId} = extractPathIds(path);
    const session = await dataLayer.getSession(sessionId);
    if (!session || session.roomId !== roomId) {
      return response.status(404).send({message: "sessionId not found"});
    }
    const task = await dataLayer.getTask(taskId);
    if (method === "GET") {
      if (
        !task ||
        task.roomId !== roomId ||
        task.sessionId !== sessionId ||
        !canAccessSessionTask(session, task, user.uid)
      ) {
        return response.status(404).send({message: "taskId not found"});
      }
      return response.status(200).send(task);
    }
    if (method === "PATCH") {
      if (
        !task ||
        task.roomId !== roomId ||
        task.sessionId !== sessionId ||
        !canAccessSessionTask(session, task, user.uid)
      ) {
        return response.status(404).send({message: "taskId not found"});
      }
      if (task.endedAt) {
        return response.status(409).send({
          message: "Completed tasks cannot be changed",
        });
      }
      if (Object.prototype.hasOwnProperty.call(request.body || {}, "end")) {
        if (request.body.end !== true || Object.keys(request.body).length !== 1) {
          return response.status(400).send({
            message: "Task ending must be requested on its own",
          });
        }
        const ended = await dataLayer.endSessionTask({
          roomId,
          sessionId,
          taskId,
        });
        if (!ended.ended && ended.reason === "not_complete") {
          return response.status(409).send({
            message: "A task must be complete before it can be ended",
          });
        }
        if (!ended.ended && ended.reason === "already_ended") {
          return response.status(409).send({
            message: "This task has already been completed",
          });
        }
        if (!ended.ended) {
          return response.status(404).send({message: "taskId not found"});
        }
        return response.status(200).send(ended.task);
      }
      if (Object.prototype.hasOwnProperty.call(request.body || {}, "completionDelta")) {
        const {completionDelta} = request.body;
        if (
          (completionDelta !== 1 && completionDelta !== -1) ||
          Object.keys(request.body).length !== 1
        ) {
          return response.status(400).send({
            message: "Completion changes must be either +1 or -1",
          });
        }
        const updatedTask = await dataLayer.adjustTaskCompletion(
          taskId,
          completionDelta,
        );
        if (!updatedTask) {
          return response.status(404).send({message: "taskId not found"});
        }
        return response.status(200).send(updatedTask);
      }

      const updates = pickFields(request.body, [
        "title", "completionTarget", "completed", "completedAt",
      ]);
      if (
        Object.prototype.hasOwnProperty.call(updates, "completionTarget") &&
        (!Number.isSafeInteger(updates.completionTarget) ||
          updates.completionTarget < 1)
      ) {
        return response.status(400).send({
          message: "Completions needed must be a whole number greater than zero",
        });
      }
      return response.status(200).send(
        await dataLayer.updateTask(taskId, updates),
      );
    }
    if (method === "DELETE") {
      return response.status(405).send({
        message: "Session tasks cannot be deleted; end completed tasks instead",
      });
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/transferOwnership")) {
    if (method !== "POST") {
      return response.status(405).send({message: "Method not allowed"});
    }
    const {roomId} = extractPathIds(path);
    const room = await dataLayer.getRoom(roomId);
    if (!room) return response.status(404).send({message: "roomId not found"});
    if (room.ownerId !== user.uid) {
      return response.status(403).send({
        message: "Only the room owner can transfer ownership",
      });
    }

    const newOwnerId = typeof request.body?.newOwnerId === "string"
      ? request.body.newOwnerId.trim()
      : "";
    if (!newOwnerId || newOwnerId === user.uid) {
      return response.status(400).send({
        message: "Select a different room member as the new owner",
      });
    }

    const result = await dataLayer.transferRoomOwnership({
      roomId,
      ownerId: user.uid,
      newOwnerId,
    });
    if (result.status === "not_found") {
      return response.status(404).send({message: "roomId not found"});
    }
    if (result.status === "not_owner") {
      return response.status(403).send({
        message: "Only the room owner can transfer ownership",
      });
    }
    if (result.status === "same_owner") {
      return response.status(400).send({
        message: "Select a different room member as the new owner",
      });
    }
    if (result.status === "target_not_member") {
      return response.status(404).send({message: "Room member not found"});
    }
    if (result.status === "owner_not_member") {
      return response.status(409).send({
        message: "The current owner is not listed as a room member",
      });
    }
    return response.status(200).send(result.room);
  } else if (matchesPath(path, "/api/rooms/{roomId}/users")) {
    const {roomId} = extractPathIds(path);
    if (method === "GET") return response.status(200).send(await dataLayer.listRoomMembersWithNames(roomId));
    if (method === "POST") {
      const room = await dataLayer.getRoom(roomId);
      if (room?.ownerId !== user.uid) {
        return response.status(403).send({message: "Only the room owner can add members"});
      }
      const missingFields = getMissingRequiredFields(request.body, ["userId"]);
      if (missingFields.length) return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      return response.status(201).send(await dataLayer.createRoomMember({
        roomId,
        userId: request.body.userId,
        role: request.body.role || "member",
      }));
    }
  } else if (matchesPath(path, "/api/rooms/{roomId}/users/{userId}")) {
    const ids = extractPathIds(path);
    const {roomId, userId} = ids;
    const member = (await dataLayer.listRoomMembers(ids))[0];
    if (method === "GET") {
      if (!member) return response.status(404).send({message: "userId not found"});
      return response.status(200).send(member);
    }
    if (method === "DELETE") {
      if (!member) return response.status(404).send({message: "userId not found"});
      const room = await dataLayer.getRoom(roomId);
      if (!room) return response.status(404).send({message: "roomId not found"});
      const canRemoveMember =
        (userId === user.uid && room.ownerId !== user.uid) ||
        (room.ownerId === user.uid && userId !== user.uid);
      if (!canRemoveMember) {
        return response.status(403).send({
          message: "Members can only remove themselves; only the owner can remove others",
        });
      }
      await dataLayer.deleteRoomMember(member.id);
      return response.status(204).send();
    }
  }

  response.send({ message: "Check your logs for headers" });
});

function getMissingRequiredFields(data, requiredFields) {
  if (!data || typeof data !== "object") {
    return requiredFields;
  }

  return requiredFields.filter((field) => {
    const value = data[field];
    return value === undefined || value === null || value === "" ||
      (typeof value === "string" && value.trim() === "");
  });
}

function canAccessSessionTask(session, task, userId) {
  return session.taskVisibility !== "private" || task.userId === userId;
}

function pickFields(data, fields) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {};
  }

  return Object.fromEntries(
      fields
          .filter((field) => Object.prototype.hasOwnProperty.call(data, field))
          .map((field) => [field, data[field]]),
  );
}

function stripRoomInvite(room) {
  const {inviteCode, inviteCreatedAt, ...roomDetails} = room;
  return roomDetails;
}

function extractPathIds(path) {
  const segments = (path || "").split("/").filter(Boolean);
  const ids = {};

  for (let index = 0; index < segments.length; index++) {
    const segment = decodeURIComponent(segments[index]);
    const nextSegment = segments[index + 1]
      ? decodeURIComponent(segments[index + 1])
      : undefined;

    if (segment === "rooms" && nextSegment && !["users","sessions"].includes(nextSegment)) {
      ids.roomId = nextSegment;
    } else if (segment === "sessions" && nextSegment && !["users","userTasks"].includes(nextSegment)) {
      ids.sessionId = nextSegment;
    } else if (segment === "users" && nextSegment && !nextSegment.startsWith("{")) {
      if (index === 0 || !["rooms", "sessions", "tasks"].includes(nextSegment)) {
        ids.userId = nextSegment;
      }
    } else if (segment === "userTasks" && nextSegment && !["users", "sessions"].includes(nextSegment)) {
      ids.taskId = nextSegment;
    }
  }

  return ids;
}

function logRequestData(request) {
  let rawBody = request.rawBody
    ? request.rawBody.toString("utf8")
    : undefined;
  let body = request.body;
  const headers = {...request.headers};
  if (headers.authorization) headers.authorization = "[REDACTED]";
  if (headers.cookie) headers.cookie = "[REDACTED]";
  if (request.path === "/api/rooms/join") {
    body = body && typeof body === "object"
      ? {...body, inviteCode: "[REDACTED]"}
      : body;
    if (rawBody !== undefined) rawBody = "[REDACTED]";
  }

  console.log("Request data:", JSON.stringify({
    method: request.method,
    path: request.path,
    originalUrl: request.originalUrl,
    headers,
    query: request.query,
    params: request.params,
    pathIds: extractPathIds(request.path),
    cookies: request.cookies ? "[REDACTED]" : undefined,
    body,
    files: request.files,
    rawBody: rawBody,
  }, null, 2));
}

function getToken(request) {
  const authorization = request.headers.authorization;
  return authorization?.match(/^Bearer\s+(.+)$/i)?.[1] || null;
}

function getCors(request, response) {
response.set("Access-Control-Allow-Origin", "*");
response.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
response.set("Access-Control-Allow-Headers", "Authorization, Content-Type");

console.log(request.method)

if (request.method === "OPTIONS") {
  response.status(204).send("");
  return true;
}
return false;
}

function matchesPath(path, template) {
  const pathSegments = path.split("/");
  const templateSegments = template.split("/");
  if (pathSegments.length !== templateSegments.length) {
    return false;
  }

  return templateSegments.every((segment, index) => {
    const isParameter = /^\{[^{}]+\}$/.test(segment);
    return (isParameter && pathSegments[index] !== "") || segment === pathSegments[index];
  });
}

function getPath(request) {
  const path = request.path;
  if (path) {
    return path;
  }
  else {
    throw new Error("Request path missing");
  }
}