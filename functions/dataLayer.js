const {createHash, randomUUID} = require("node:crypto");
const admin = require("firebase-admin");

if (admin.apps.length === 0) {
  admin.initializeApp();
}

const db = admin.firestore();
const SESSION_END_GRACE_MS = 2 * 60 * 1000;

const schemas = {
  users: {
    fields: ["displayName", "email", "createdAt", "lastLoginAt"],
    timestamp: "createdAt",
  },
  rooms: {
    fields: [
      "name",
      "description",
      "ownerId",
      "createdAt",
      "inviteCode",
      "inviteCreatedAt",
    ],
    timestamp: "createdAt",
  },
  roomMembers: {
    fields: ["roomId", "userId", "role", "joinedAt"],
    timestamp: "joinedAt",
  },
  roomRestrictedUsers: {
    fields: ["roomId", "userId", "restrictedUserId", "createdAt"],
    timestamp: "createdAt",
  },
  sessions: {
    fields: [
      "roomId",
      "userId",
      "name",
      "startTime",
      "endTime",
      "mode",
      "durationMinutes",
      "originalDurationMinutes",
      "workLengthMinutes",
      "restLengthMinutes",
      "pomodoroRepeats",
      "expirationAt",
      "continuationRound",
      "taskVisibility",
    ],
  },
  sessionMembers: {
    fields: [
      "roomId",
      "sessionId",
      "userId",
      "joinedAt",
      "totalTasks",
      "completedTasks",
    ],
    timestamp: "joinedAt",
  },
  sessionVotes: {
    fields: ["roomId", "sessionId", "userId", "round", "createdAt"],
    timestamp: "createdAt",
  },
  tasks: {
    fields: ["userId", "roomId", "sessionId", "title", "completionTarget", "completionCount", "completed", "createdAt", "completedAt", "endedAt"],
    timestamp: "createdAt",
  },
  restrictedUsers: {
    fields: ["userId", "reason", "createdAt"],
    timestamp: "createdAt",
  },
};

function validateData(collection, data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new TypeError("Record data must be an object");
  }

  const allowedFields = new Set(["id", ...schemas[collection].fields]);
  const unknownFields = Object.keys(data).filter((field) => !allowedFields.has(field));
  if (unknownFields.length) {
    throw new TypeError(`Unsupported ${collection} field(s): ${unknownFields.join(", ")}`);
  }
}

function getDocumentReference(collection, id) {
  if (typeof id !== "string" || !id || id.includes("/")) {
    throw new TypeError("Document id must be a non-empty string without slashes");
  }
  return db.collection(collection).doc(id);
}

async function listRecords(collection, filters = {}) {
  validateData(collection, filters);

  let query = db.collection(collection);
  for (const [field, value] of Object.entries(filters)) {
    query = query.where(field, "==", value);
  }

  const snapshot = await query.get();
  return snapshot.docs.map((document) => ({...document.data(), id: document.id}));
}

async function getRecord(collection, id) {
  const snapshot = await getDocumentReference(collection, id).get();
  return snapshot.exists ? {...snapshot.data(), id: snapshot.id} : null;
}

async function createRecord(collection, data) {
  const record = buildRecord(collection, data);
  await getDocumentReference(collection, record.id).create(record);
  return record;
}

async function recordUserLogin({id, displayName, email, lastLoginAt}) {
  const reference = getDocumentReference("users", id);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const updates = {displayName, email, lastLoginAt};

    if (!snapshot.exists) {
      const user = buildRecord("users", {id, ...updates});
      transaction.create(reference, user);
      return user;
    }

    const user = {...snapshot.data(), id: snapshot.id, ...updates};
    transaction.update(reference, updates);
    return user;
  });
}

function getUserDisplayName(displayName, email) {
  if (typeof displayName === "string" && displayName.trim()) {
    return displayName.trim();
  }
  if (typeof email === "string" && email.trim()) {
    return email.split("@")[0].trim() || email.trim();
  }
  return "";
}

async function listMembersWithNames(collection, filters) {
  const members = await listRecords(collection, filters);
  const userReferences = members.map((member) =>
    getDocumentReference("users", member.userId),
  );
  const userSnapshots = userReferences.length
    ? await db.getAll(...userReferences)
    : [];

  return Promise.all(members.map(async (member, index) => {
    const snapshot = userSnapshots[index];
    const profile = snapshot.exists ? snapshot.data() : null;
    let displayName = getUserDisplayName(profile?.displayName, profile?.email);

    if (!displayName) {
      try {
        const authUser = await admin.auth().getUser(member.userId);
        displayName = getUserDisplayName(authUser.displayName, authUser.email);
      } catch (error) {
        if (error.code !== "auth/user-not-found") throw error;
      }
    }

    return {...member, displayName: displayName || "Unknown member"};
  }));
}

async function listRoomMembersWithNames(roomId) {
  return listMembersWithNames("roomMembers", {roomId});
}

async function listSessionMembersWithNames(roomId, sessionId) {
  const [members, tasks] = await Promise.all([
    listMembersWithNames("sessionMembers", {roomId, sessionId}),
    listRecords("tasks", {roomId, sessionId}),
  ]);
  const activeTaskCounts = new Map();
  for (const task of tasks) {
    if (task.endedAt) continue;
    activeTaskCounts.set(
      task.userId,
      (activeTaskCounts.get(task.userId) || 0) + 1,
    );
  }

  return members.map((member) => {
    const completedTasks =
      Number.isSafeInteger(member.completedTasks) && member.completedTasks >= 0
        ? member.completedTasks
        : 0;
    const activeTaskCount = activeTaskCounts.get(member.userId) || 0;
    const storedTotalTasks =
      Number.isSafeInteger(member.totalTasks) && member.totalTasks >= 0
        ? member.totalTasks
        : 0;

    return {
      ...member,
      totalTasks: Math.max(
        storedTotalTasks,
        activeTaskCount + completedTasks,
      ),
      completedTasks,
    };
  });
}

async function ensureRoomMember(roomId, userId, role) {
  const [existingMember] = await listRecords("roomMembers", {roomId, userId});
  if (existingMember) return existingMember;

  const memberIdHash = createHash("sha256")
      .update(`${roomId}\0${userId}`)
      .digest("hex");
  const memberId = `roomMembers_${memberIdHash}`;
  const member = buildRecord("roomMembers", {
    id: memberId,
    roomId,
    userId,
    role,
  });
  const reference = getDocumentReference("roomMembers", memberId);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists) return {...snapshot.data(), id: snapshot.id};
    transaction.create(reference, member);
    return member;
  });
}

async function transferRoomOwnership({roomId, ownerId, newOwnerId}) {
  const [ownerMembers, newOwnerMembers] = await Promise.all([
    listRecords("roomMembers", {roomId, userId: ownerId}),
    listRecords("roomMembers", {roomId, userId: newOwnerId}),
  ]);
  const memberRecords = [...ownerMembers, ...newOwnerMembers];
  const memberReferences = memberRecords.map((member) =>
    getDocumentReference("roomMembers", member.id),
  );
  const roomReference = getDocumentReference("rooms", roomId);

  return db.runTransaction(async (transaction) => {
    const roomSnapshot = await transaction.get(roomReference);
    const memberSnapshots = await Promise.all(
        memberReferences.map((reference) => transaction.get(reference)),
    );
    if (!roomSnapshot.exists) return {status: "not_found"};

    const room = {...roomSnapshot.data(), id: roomSnapshot.id};
    if (room.ownerId !== ownerId) return {status: "not_owner"};
    if (ownerId === newOwnerId) return {status: "same_owner"};

    const validMembers = memberSnapshots.filter((snapshot) =>
      snapshot.exists &&
      snapshot.data().roomId === roomId,
    );
    const currentOwnerMembers = validMembers.filter(
        (snapshot) => snapshot.data().userId === ownerId,
    );
    const nextOwnerMembers = validMembers.filter(
        (snapshot) => snapshot.data().userId === newOwnerId,
    );
    if (currentOwnerMembers.length === 0) {
      return {status: "owner_not_member"};
    }
    if (nextOwnerMembers.length === 0) {
      return {status: "target_not_member"};
    }

    transaction.update(roomReference, {ownerId: newOwnerId});
    for (const member of currentOwnerMembers) {
      transaction.update(member.ref, {role: "member"});
    }
    for (const member of nextOwnerMembers) {
      transaction.update(member.ref, {role: "owner"});
    }

    return {
      status: "success",
      room: {...room, ownerId: newOwnerId},
    };
  });
}

function getSessionMemberReference(roomId, sessionId, userId) {
  const memberIdHash = createHash("sha256")
      .update(`${roomId}\0${sessionId}\0${userId}`)
      .digest("hex");
  return getDocumentReference("sessionMembers", `sessionMembers_${memberIdHash}`);
}

async function ensureSessionMember({roomId, sessionId, userId}) {
  const reference = getSessionMemberReference(roomId, sessionId, userId);
  const member = buildRecord("sessionMembers", {
    id: reference.id,
    roomId,
    sessionId,
    userId,
    totalTasks: 0,
    completedTasks: 0,
  });

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists) return {...snapshot.data(), id: snapshot.id};
    transaction.create(reference, member);
    return member;
  });
}

async function createSessionTask(data) {
  const filters = {
    roomId: data.roomId,
    sessionId: data.sessionId,
    userId: data.userId,
  };
  const existingTasks = await listRecords("tasks", filters);
  const activeTaskCount = existingTasks.filter((task) => !task.endedAt).length;
  const task = buildRecord("tasks", data);
  const taskReference = getDocumentReference("tasks", task.id);
  const memberReference = getSessionMemberReference(
    data.roomId,
    data.sessionId,
    data.userId,
  );

  return db.runTransaction(async (transaction) => {
    const memberSnapshot = await transaction.get(memberReference);
    if (!memberSnapshot.exists) return null;

    const member = memberSnapshot.data();
    const completedTasks =
      Number.isSafeInteger(member.completedTasks) && member.completedTasks >= 0
        ? member.completedTasks
        : 0;
    const storedTotalTasks =
      Number.isSafeInteger(member.totalTasks) && member.totalTasks >= 0
        ? member.totalTasks
        : 0;
    const totalTasks = Math.max(
      storedTotalTasks,
      activeTaskCount + completedTasks,
    );

    transaction.create(taskReference, task);
    transaction.update(memberReference, {
      totalTasks: totalTasks + 1,
      completedTasks,
    });
    return task;
  });
}

async function endSessionTask({roomId, sessionId, taskId}) {
  const taskReference = getDocumentReference("tasks", taskId);
  const task = await getRecord("tasks", taskId);
  if (!task || task.roomId !== roomId || task.sessionId !== sessionId) {
    return {ended: false, reason: "not_found"};
  }

  const existingTasks = await listRecords("tasks", {
    roomId,
    sessionId,
    userId: task.userId,
  });
  const activeTaskCount = existingTasks.filter((item) => !item.endedAt).length;
  const memberReference = getSessionMemberReference(
    roomId,
    sessionId,
    task.userId,
  );

  return db.runTransaction(async (transaction) => {
    const [taskSnapshot, memberSnapshot] = await Promise.all([
      transaction.get(taskReference),
      transaction.get(memberReference),
    ]);
    if (!taskSnapshot.exists) return {ended: false, reason: "not_found"};

    const currentTask = taskSnapshot.data();
    if (
      currentTask.roomId !== roomId ||
      currentTask.sessionId !== sessionId ||
      currentTask.userId !== task.userId
    ) {
      return {ended: false, reason: "not_found"};
    }
    if (currentTask.endedAt) {
      return {ended: false, reason: "already_ended"};
    }

    const completionTarget =
      Number.isSafeInteger(currentTask.completionTarget) &&
      currentTask.completionTarget > 0
        ? currentTask.completionTarget
        : 1;
    const completionCount = Number.isSafeInteger(currentTask.completionCount)
      ? currentTask.completionCount
      : currentTask.completed
        ? completionTarget
        : 0;
    if (completionCount < completionTarget) {
      return {ended: false, reason: "not_complete"};
    }

    const endedAt = Date.now();
    transaction.update(taskReference, {endedAt});
    if (memberSnapshot.exists) {
      const member = memberSnapshot.data();
      const completedTasks =
        Number.isSafeInteger(member.completedTasks) &&
        member.completedTasks >= 0
          ? member.completedTasks
          : 0;
      const storedTotalTasks =
        Number.isSafeInteger(member.totalTasks) && member.totalTasks >= 0
          ? member.totalTasks
          : 0;
      const totalTasks = Math.max(
        storedTotalTasks,
        activeTaskCount + completedTasks,
        completedTasks + 1,
      );
      transaction.update(memberReference, {
        totalTasks,
        completedTasks: completedTasks + 1,
      });
    }
    return {ended: true, task: {...currentTask, endedAt}};
  });
}

function getSessionEndTime(session) {
  return session.endTime > 0
    ? session.endTime
    : session.startTime + session.durationMinutes * 60 * 1000;
}

function getSessionContinuationRound(session) {
  return Number.isSafeInteger(session.continuationRound) &&
      session.continuationRound >= 0
    ? session.continuationRound
    : 0;
}

function hasSessionEnded(session) {
  return session.endTime > 0 || getSessionEndTime(session) <= Date.now();
}

async function expireSessionIfDue(roomId, sessionId) {
  const reference = getDocumentReference("sessions", sessionId);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) return {expired: true};

    const session = {...snapshot.data(), id: snapshot.id};
    if (session.roomId !== roomId) return null;

    const expiresAt = getSessionEndTime(session) + SESSION_END_GRACE_MS;
    if (!hasSessionEnded(session) || Date.now() < expiresAt) {
      return {expired: false};
    }

    transaction.delete(reference);
    return {expired: true};
  });
}

function getSessionVoteId(roomId, sessionId, round, userId) {
  const voteIdHash = createHash("sha256")
      .update(`${roomId}\0${sessionId}\0${round}\0${userId}`)
      .digest("hex");
  return `sessionVotes_${voteIdHash}`;
}

function getLegacySessionVoteId(roomId, sessionId, userId) {
  const voteIdHash = createHash("sha256")
      .update(`${roomId}\0${sessionId}\0${userId}`)
      .digest("hex");
  return `sessionVotes_${voteIdHash}`;
}

async function getSessionVoteSummary(roomId, sessionId, userId) {
  const [session, members] = await Promise.all([
    getRecord("sessions", sessionId),
    listRecords("sessionMembers", {roomId, sessionId}),
  ]);
  if (!session || session.roomId !== roomId) {
    throw new Error(`Session ${sessionId} was not found in room ${roomId}`);
  }

  const round = getSessionContinuationRound(session);
  const [allVotes, userVote, legacyUserVote] = await Promise.all([
    listRecords("sessionVotes", {roomId, sessionId}),
    getRecord(
        "sessionVotes",
        getSessionVoteId(roomId, sessionId, round, userId),
    ),
    round === 0
      ? getRecord(
          "sessionVotes",
          getLegacySessionVoteId(roomId, sessionId, userId),
        )
      : Promise.resolve(null),
  ]);
  const votes = allVotes.filter(
      (vote) => vote.round === round || (round === 0 && vote.round === undefined),
  );
  const sessionEndTime = getSessionEndTime(session);
  const memberCountAtEnd = members.filter(
      (member) => member.joinedAt <= sessionEndTime,
  ).length;

  return {
    voteCount: votes.length,
    requiredVotes: Math.ceil(memberCountAtEnd / 2.5),
    hasVoted: Boolean(userVote || legacyUserVote),
    continuationRound: round,
  };
}

async function voteForSessionContinuation({roomId, sessionId, userId}) {
  const sessionReference = getDocumentReference("sessions", sessionId);
  const voteResult = await db.runTransaction(async (transaction) => {
    const sessionSnapshot = await transaction.get(sessionReference);
    if (!sessionSnapshot.exists || sessionSnapshot.data().roomId !== roomId) {
      throw new Error(`Session ${sessionId} was not found in room ${roomId}`);
    }

    const session = {...sessionSnapshot.data(), id: sessionSnapshot.id};
    const round = getSessionContinuationRound(session);
    if (
      Date.now() >=
      getSessionEndTime(session) + SESSION_END_GRACE_MS
    ) {
      return {round, continued: false, expired: true};
    }
    if (!hasSessionEnded(session)) {
      return {round, continued: true, session};
    }

    const voteId = getSessionVoteId(roomId, sessionId, round, userId);
    const voteReference = getDocumentReference("sessionVotes", voteId);
    const voteSnapshot = await transaction.get(voteReference);
    const legacyVoteSnapshot = round === 0
      ? await transaction.get(getDocumentReference(
          "sessionVotes",
          getLegacySessionVoteId(roomId, sessionId, userId),
      ))
      : null;
    if (!voteSnapshot.exists && !legacyVoteSnapshot?.exists) {
      transaction.create(voteReference, buildRecord("sessionVotes", {
        id: voteId,
        roomId,
        sessionId,
        userId,
        round,
      }));
    }
    return {round, continued: false};
  });
  const {round} = voteResult;

  const summary = await getSessionVoteSummary(roomId, sessionId, userId);
  if (voteResult.expired) {
    return {...summary, continued: false, expired: true};
  }
  if (voteResult.continued) {
    return {
      ...summary,
      continued: true,
      session: voteResult.session,
    };
  }
  if (summary.continuationRound !== round) {
    return {
      ...summary,
      continued: true,
      session: await getRecord("sessions", sessionId),
    };
  }
  if (summary.voteCount < summary.requiredVotes) {
    return {...summary, continued: false};
  }

  const restartResult = await db.runTransaction(async (transaction) => {
    const sessionSnapshot = await transaction.get(sessionReference);
    if (!sessionSnapshot.exists || sessionSnapshot.data().roomId !== roomId) {
      throw new Error(`Session ${sessionId} was not found in room ${roomId}`);
    }

    const session = {...sessionSnapshot.data(), id: sessionSnapshot.id};
    const currentRound = getSessionContinuationRound(session);
    if (currentRound !== round) {
      return {continued: currentRound > round, session};
    }
    if (!hasSessionEnded(session)) {
      return {continued: true, session};
    }

    const originalDurationMinutes =
      Number.isSafeInteger(session.originalDurationMinutes) &&
      session.originalDurationMinutes > 0
        ? session.originalDurationMinutes
        : session.durationMinutes;
    const startTime = Date.now();
    const updates = {
      startTime,
      durationMinutes: originalDurationMinutes,
      originalDurationMinutes,
      expirationAt:
        startTime +
        originalDurationMinutes * 60 * 1000 +
        SESSION_END_GRACE_MS,
      endTime: 0,
      continuationRound: round + 1,
    };
    transaction.update(sessionReference, updates);
    return {continued: true, session: {...session, ...updates}};
  });

  return restartResult.continued
    ? {...summary, continued: true, session: restartResult.session}
    : {...summary, continued: false};
}

function buildRecord(collection, data) {
  validateData(collection, data);
  const schema = schemas[collection];
  const record = Object.fromEntries(
      schema.fields
          .filter((field) => Object.prototype.hasOwnProperty.call(data, field))
          .map((field) => [field, data[field]]),
  );
  record.id = data.id || `${collection}_${randomUUID()}`;
  if (schema.timestamp && record[schema.timestamp] === undefined) {
    record[schema.timestamp] = Date.now();
  }
  return record;
}

async function createRoomRestriction({roomId, userId, reason}) {
  const restrictedUser = buildRecord("restrictedUsers", {userId, reason});
  const relationship = buildRecord("roomRestrictedUsers", {
    roomId,
    userId,
    restrictedUserId: restrictedUser.id,
  });
  const restrictedUserReference = getDocumentReference("restrictedUsers", restrictedUser.id);
  const relationshipReference = getDocumentReference("roomRestrictedUsers", relationship.id);

  await db.runTransaction(async (transaction) => {
    transaction.create(restrictedUserReference, restrictedUser);
    transaction.create(relationshipReference, relationship);
  });

  return {restrictedUser, relationship};
}

async function listRestrictedUsersForRoom(roomId) {
  const relationships = await listRecords("roomRestrictedUsers", {roomId});
  return Promise.all(relationships.map(async (relationship) => {
    const restrictedUser = await getRecord("restrictedUsers", relationship.restrictedUserId);
    if (!restrictedUser) {
      throw new Error(`Restricted user ${relationship.restrictedUserId} was not found`);
    }
    return {...restrictedUser, roomId, relationshipId: relationship.id};
  }));
}

async function getRestrictedUserForRoom(roomId, userId) {
  const [relationship] = await listRecords("roomRestrictedUsers", {roomId, userId});
  if (!relationship) return null;

  const restrictedUser = await getRecord("restrictedUsers", relationship.restrictedUserId);
  if (!restrictedUser) {
    throw new Error(`Restricted user ${relationship.restrictedUserId} was not found`);
  }
  return {...restrictedUser, roomId, relationshipId: relationship.id};
}

async function updateRecord(collection, id, updates) {
  validateData(collection, updates);
  const reference = getDocumentReference(collection, id);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) return null;

    const record = {...snapshot.data(), id: snapshot.id};
    const changes = Object.fromEntries(
        schemas[collection].fields
            .filter((field) => Object.prototype.hasOwnProperty.call(updates, field))
            .map((field) => [field, updates[field]]),
    );
    if (Object.keys(changes).length) {
      transaction.update(reference, changes);
      Object.assign(record, changes);
    }
    return record;
  });
}

async function adjustTaskCompletion(id, delta) {
  if (delta !== 1 && delta !== -1) {
    throw new RangeError("Task completion changes must be +1 or -1");
  }

  const reference = getDocumentReference("tasks", id);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) return null;

    const task = {...snapshot.data(), id: snapshot.id};
    if (task.endedAt) return null;
    const target =
      Number.isSafeInteger(task.completionTarget) && task.completionTarget > 0
        ? task.completionTarget
        : 1;
    const currentCount = Number.isSafeInteger(task.completionCount)
      ? task.completionCount
      : task.completed
        ? target
        : 0;
    const completionCount = Math.max(
      0,
      Math.min(target, currentCount + delta),
    );
    const completed = completionCount === target;
    const completedAt = completed ? task.completedAt || Date.now() : null;
    const updates = {completionCount, completed, completedAt};

    transaction.update(reference, updates);
    return {...task, ...updates};
  });
}

async function deleteRecord(collection, id) {
  const reference = getDocumentReference(collection, id);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) return false;
    transaction.delete(reference);
    return true;
  });
}

function createCollectionApi(collection) {
  return {
    list: (filters) => listRecords(collection, filters),
    get: (id) => getRecord(collection, id),
    create: (data) => createRecord(collection, data),
    update: (id, updates) => updateRecord(collection, id, updates),
    delete: (id) => deleteRecord(collection, id),
  };
}

const users = createCollectionApi("users");
const rooms = createCollectionApi("rooms");
const roomMembers = createCollectionApi("roomMembers");
const roomRestrictedUsers = createCollectionApi("roomRestrictedUsers");
const sessions = createCollectionApi("sessions");
const sessionMembers = createCollectionApi("sessionMembers");
const tasks = createCollectionApi("tasks");
const restrictedUsers = createCollectionApi("restrictedUsers");

module.exports = {
  listUsers: users.list,
  getUser: users.get,
  createUser: users.create,
  updateUser: users.update,
  deleteUser: users.delete,
  recordUserLogin,
  listRooms: rooms.list,
  getRoom: rooms.get,
  createRoom: rooms.create,
  updateRoom: rooms.update,
  deleteRoom: rooms.delete,
  listRoomMembers: roomMembers.list,
  listRoomMembersWithNames,
  listSessionMembersWithNames,
  getRoomMember: roomMembers.get,
  createRoomMember: roomMembers.create,
  ensureRoomMember,
  transferRoomOwnership,
  updateRoomMember: roomMembers.update,
  deleteRoomMember: roomMembers.delete,
  listSessionMembers: sessionMembers.list,
  deleteSessionMember: sessionMembers.delete,
  ensureSessionMember,
  createSessionTask,
  endSessionTask,
  getSessionVoteSummary,
  voteForSessionContinuation,
  listRoomRestrictedUsers: roomRestrictedUsers.list,
  getRoomRestrictedUser: roomRestrictedUsers.get,
  createRoomRestrictedUser: roomRestrictedUsers.create,
  updateRoomRestrictedUser: roomRestrictedUsers.update,
  deleteRoomRestrictedUser: roomRestrictedUsers.delete,
  createRoomRestriction,
  listRestrictedUsersForRoom,
  getRestrictedUserForRoom,
  listSessions: sessions.list,
  getSession: sessions.get,
  createSession: sessions.create,
  updateSession: sessions.update,
  deleteSession: sessions.delete,
  expireSessionIfDue,
  listTasks: tasks.list,
  getTask: tasks.get,
  createTask: tasks.create,
  updateTask: tasks.update,
  deleteTask: tasks.delete,
  adjustTaskCompletion,
  listRestrictedUsers: restrictedUsers.list,
  getRestrictedUser: restrictedUsers.get,
  createRestrictedUser: restrictedUsers.create,
  updateRestrictedUser: restrictedUsers.update,
  deleteRestrictedUser: restrictedUsers.delete,
};
