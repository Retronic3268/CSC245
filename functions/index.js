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
const logger = require("firebase-functions/logger");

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

// Create and deploy your first functions
// https://firebase.google.com/docs/functions/get-started 

const admin = require("firebase-admin");
admin.initializeApp();

const dummyRooms = [
  {
    id: "r_123",
    name: "Algebra Hour",
    mode: "pomodoro",
    inviteCode: "AB12CD",
  },
  {
    id: "r_456",
    name: "Physics Deep Work",
    mode: "deep",
    inviteCode: "EF34GH",
  },
  {
    id: "r_789",
    name: "History Sprint",
    mode: "pomodoro",
    inviteCode: "IJ56KL",
  },
];

const dummyUsers = [
  {id: "u_123", name: "Alice Example", email: "alice@example.com", createdAt: "2026-01-15T09:00:00Z"},
  {id: "u_456", name: "Bob Example", email: "bob@example.com", createdAt: "2026-02-20T10:30:00Z"},
];

const dummySessions = [
  {id: "s_123", state: "idle", startedAt: null, durationSec: null},
  {id: "s_456", state: "running", startedAt: "2026-10-28T15:00:00Z", durationSec: 1500},
];

const dummyRoomUsers = [
  {userId: "u_123", roomId: "r_123", joinedAt: "2026-10-28T14:00:00Z"},
  {userId: "u_456", roomId: "r_123", joinedAt: "2026-10-28T14:05:00Z"},
];

const dummySessionUsers = [
  {userId: "u_123", sessionId: "s_123", joinedAt: "2026-10-28T15:00:00Z"},
  {userId: "u_456", sessionId: "s_123", joinedAt: "2026-10-28T15:01:00Z"},
];

const dummyRestrictedUsers = [
  {userId: "u_789", roomId: "r_123", reason: "Disruptive behavior", restrictedAt: "2026-10-28T13:00:00Z"},
];

const dummyTasks = [
  {id: "t_123", userId: "u_123", title: "Review chapter 4", completed: false, createdAt: "2026-10-28T12:00:00Z", updatedAt: "2026-10-28T12:00:00Z"},
  {id: "t_456", userId: "u_123", title: "Complete practice set", completed: true, createdAt: "2026-10-27T12:00:00Z", updatedAt: "2026-10-28T09:00:00Z"},
];

const dummySessionTasks = [
  {id: "t_123", userId: "u_123", sessionId: "s_123", title: "Review chapter 4", completed: false, createdAt: "2026-10-28T12:00:00Z", updatedAt: "2026-10-28T12:00:00Z"},
];

async function getAuthUser(req) {
  const token = getToken(req);
  // TODO: use admin.auth().verifyIdToken(token)
}

exports.helloWorld = onRequest((request, response) => {
  if (getCors(request, response)) {
    return;
  }

  logRequestData(request);
  console.log("Authorization:", getToken(request));
  const method = request.method.toUpperCase();
  const path = getPath(request);
  console.log("Method: " + method + ", Path: " + path);

  if (matchesPath(path, "/rooms") && path === "/rooms") {
    if (method === "GET") {
      console.log("Matched GET /rooms");
      return response.status(200).send(dummyRooms);
    }
    if (method === "POST") {
      console.log("Matched POST /rooms");
      const missingFields = getMissingRequiredFields(request.body, ["name", "mode"]);
      if (missingFields.length > 0) {
        return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      }
      return response.status(201).send({
        id: "r_new",
        name: request.body.name,
        mode: request.body.mode,
        inviteCode: "NEW123",
      });
    }
  } else if (matchesPath(path, "/rooms/{roomId}")) {
    const {roomId} = extractPathIds(path);
    const room = dummyRooms.find((item) => item.id === roomId);
    if (method === "GET") {
      console.log("Matched GET /rooms/{roomId}");
      if (!room) return response.status(404).send({message: "roomId not found"});
      return response.status(200).send(room);
    }
    if (method === "PATCH") {
      console.log("Matched PATCH /rooms/{roomId}");
      if (!room) return response.status(404).send({message: "roomId not found"});
      const missingFields = getMissingRequiredFields(request.body, ["name", "mode"]);
      if (missingFields.length === 2) return response.status(400).send({message: "Provide at least one of: name, mode"});
      return response.status(200).send({
        ...room,
        name: request.body?.name || room.name,
        mode: request.body?.mode || room.mode,
      });
    }
    if (method === "DELETE") {
      console.log("Matched DELETE /rooms/{roomId}");
      if (!room) return response.status(404).send({message: "roomId not found"});
      return response.status(204).send();
    }
  } else if (matchesPath(path, "/rooms/{roomId}/sessions")) {
    if (method === "GET") {
      console.log("Matched GET /rooms/{roomId}/sessions");
      return response.status(200).send(dummySessions);
    }
    if (method === "POST") {
      console.log("Matched POST /rooms/{roomId}/sessions");
      return response.status(201).send(dummySessions[0]);
    }
  } else if (matchesPath(path, "/rooms/{roomId}/sessions/{sessionId}")) {
    const {sessionId} = extractPathIds(path);
    if (method === "GET") {
      console.log("Matched GET /rooms/{roomId}/sessions/{sessionId}");
      return response.status(200).send({...dummySessions[0], id: sessionId});
    }
    if (method === "PUT") {
      console.log("Matched PUT /rooms/{roomId}/sessions/{sessionId}");
      return response.status(200).send({...dummySessions[0], id: sessionId, ...request.body});
    }
    if (method === "DELETE") {
      console.log("Matched DELETE /rooms/{roomId}/sessions/{sessionId}");
      return response.status(204).send();
    }
  } else if (matchesPath(path, "/rooms/{roomId}/sessions/{sessionId}/users")) {
    if (method === "GET") {
      console.log("Matched GET /rooms/{roomId}/sessions/{sessionId}/users");
      return response.status(200).send(dummySessionUsers);
    }
    if (method === "POST") {
      console.log("Matched POST /rooms/{roomId}/sessions/{sessionId}/users");
      const missingFields = getMissingRequiredFields(request.body, ["userId"]);
      if (missingFields.length) return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      return response.status(201).send(dummySessionUsers[0]);
    }
  } else if (matchesPath(path, "/rooms/{roomId}/sessions/{sessionId}/users/{userId}")) {
    const {userId} = extractPathIds(path);
    if (method === "GET") return response.status(200).send({...dummySessionUsers[0], userId});
    if (method === "DELETE") return response.status(204).send();
  } else if (matchesPath(path, "/rooms/{roomId}/sessions/{sessionId}/userTasks")) {
    if (method === "GET") return response.status(200).send(dummySessionTasks);
    if (method === "POST") {
      const missingFields = getMissingRequiredFields(request.body, ["title"]);
      if (missingFields.length) return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      return response.status(201).send({...dummySessionTasks[0], title: request.body.title});
    }
  } else if (matchesPath(path, "/rooms/{roomId}/sessions/{sessionId}/userTasks/{taskId}")) {
    const {taskId} = extractPathIds(path);
    if (method === "GET") return response.status(200).send({...dummySessionTasks[0], id: taskId});
    if (method === "PATCH") return response.status(200).send({...dummySessionTasks[0], id: taskId, ...request.body});
    if (method === "DELETE") return response.status(204).send();
  } else if (matchesPath(path, "/rooms/{roomId}/users")) {
    const {roomId} = extractPathIds(path);
    if (method === "GET") return response.status(200).send(dummyRoomUsers.map((item) => ({...item, roomId})));
    if (method === "POST") {
      const missingFields = getMissingRequiredFields(request.body, ["userId"]);
      if (missingFields.length) return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      return response.status(201).send({...dummyRoomUsers[0], roomId});
    }
  } else if (matchesPath(path, "/rooms/{roomId}/restrictedUsers")) {
    const {roomId} = extractPathIds(path);
    if (method === "GET") return response.status(200).send(dummyRestrictedUsers.map((item) => ({...item, roomId})));
    if (method === "POST") {
      const missingFields = getMissingRequiredFields(request.body, ["userId", "reason"]);
      if (missingFields.length) return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      return response.status(201).send({...dummyRestrictedUsers[0], roomId, ...request.body});
    }
  } else if (matchesPath(path, "/rooms/{roomId}/users/{userId}")) {
    const ids = extractPathIds(path);
    if (method === "GET") return response.status(200).send({...dummyRoomUsers[0], ...ids});
    if (method === "DELETE") return response.status(204).send();
  } else if (matchesPath(path, "/rooms/{roomId}/restrictedUsers/{userId}")) {
    const ids = extractPathIds(path);
    if (method === "GET") return response.status(200).send({...dummyRestrictedUsers[0], ...ids});
    if (method === "DELETE") return response.status(204).send();
  } else if (path === "/users") {
    if (method === "GET") {
      console.log("Matched GET /users");
      return response.status(200).send(dummyUsers);
    }
    if (method === "POST") {
      console.log("Matched POST /users");
      const missingFields = getMissingRequiredFields(request.body, ["name"]);
      if (missingFields.length) return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      return response.status(201).send({...dummyUsers[0], id: "u_new", name: request.body.name, email: request.body.email});
    }
  } else if (matchesPath(path, "/users/{userId}")) {
    const {userId} = extractPathIds(path);
    const user = dummyUsers.find((item) => item.id === userId);
    if (method === "GET") {
      if (!user) return response.status(404).send({message: "userId not found"});
      return response.status(200).send(user);
    }
    if (method === "PUT") {
      const missingFields = getMissingRequiredFields(request.body, ["name"]);
      if (missingFields.length) return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      return response.status(200).send({...dummyUsers[0], id: userId, ...request.body});
    }
    if (method === "DELETE") {
      if (!user) return response.status(404).send({message: "userId not found"});
      return response.status(204).send();
    }
  } else if (matchesPath(path, "/users/{userId}/rooms")) {
    const {userId} = extractPathIds(path);
    if (method === "GET") return response.status(200).send(dummyRooms.map((room) => ({...room})));
  } else if (matchesPath(path, "/users/{userId}/tasks")) {
    const {userId} = extractPathIds(path);
    if (method === "GET") return response.status(200).send(dummyTasks);
    if (method === "POST") {
      const missingFields = getMissingRequiredFields(request.body, ["title"]);
      if (missingFields.length) return response.status(400).send({message: `Missing required fields: ${missingFields.join(", ")}`});
      return response.status(201).send({...dummyTasks[0], id: "t_new", userId, title: request.body.title});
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

function extractPathIds(path) {
  const segments = (path || "").split("/").filter(Boolean);
  const ids = {};

  for (let index = 0; index < segments.length; index++) {
    const segment = decodeURIComponent(segments[index]);
    const nextSegment = segments[index + 1]
      ? decodeURIComponent(segments[index + 1])
      : undefined;

    if (segment === "rooms" && nextSegment && !["users","restrictedUsers","sessions"].includes(nextSegment)) {
      ids.roomId = nextSegment;
    } else if (segment === "sessions" && nextSegment && !["users","userTasks"].includes(nextSegment)) {
      ids.sessionId = nextSegment;
    } else if (segment === "users" && nextSegment && !nextSegment.startsWith("{")) {
      if (index === 0 || !["rooms", "sessions", "tasks"].includes(nextSegment)) {
        ids.userId = nextSegment;
      }
    } else if (segment === "restrictedUsers" && nextSegment &&
               !["rooms", "sessions", "users"].includes(nextSegment)) {
      ids.userId = nextSegment;
    } else if (segment === "userTasks" && nextSegment && !["users", "sessions"].includes(nextSegment)) {
      ids.taskId = nextSegment;
    }
  }

  return ids;
}

function logRequestData(request) {
  const rawBody = request.rawBody
    ? request.rawBody.toString("utf8")
    : undefined;

  console.log("Request data:", JSON.stringify({
    method: request.method,
    path: request.path,
    originalUrl: request.originalUrl,
    headers: request.headers,
    query: request.query,
    params: request.params,
    pathIds: extractPathIds(request.path),
    cookies: request.cookies,
    body: request.body,
    files: request.files,
    rawBody: rawBody,
  }, null, 2));
}

function getToken(request) {
  const authorization = request.headers.authorization;
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];

  if (token) {
    return token;
  }
  else {
    throw new Error("Authorization header missing or malformed");
  }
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