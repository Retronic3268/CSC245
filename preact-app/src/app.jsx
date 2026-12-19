import { useEffect, useState } from "preact/hooks";
import { onAuthStateChanged } from "firebase/auth";
import { Login } from "./components/login";
import { CreateRoom } from "./components/createRoom";
import { JoinRoom } from "./components/joinRoom";
import { RoomList } from "./components/roomsList";
import { RoomPage } from "./components/roomPage";
import { SessionPage } from "./components/sessionPage";
import { api } from "./api";
import { auth } from "./firebase";

export function App() {
  const [user, setUser] = useState(null);
  const [profileError, setProfileError] = useState("");
  const [isCreateRoomOpen, setIsCreateRoomOpen] = useState(false);
  const [isJoinRoomOpen, setIsJoinRoomOpen] = useState(false);
  const sessionMatch = window.location.pathname.match(
    /^\/rooms\/([^/]+)\/sessions\/([^/]+)\/?$/,
  );
  const roomMatch = window.location.pathname.match(/^\/rooms\/([^/]+)\/?$/);
  const roomId = sessionMatch
    ? decodeURIComponent(sessionMatch[1])
    : roomMatch
      ? decodeURIComponent(roomMatch[1])
      : null;
  const sessionId = sessionMatch ? decodeURIComponent(sessionMatch[2]) : null;

  useEffect(() => {
    let activeUserId = null;
    const unsubscribe = onAuthStateChanged(auth, (authenticatedUser) => {
      setUser(authenticatedUser);
      setProfileError("");
      activeUserId = authenticatedUser?.uid || null;
      if (!authenticatedUser) return;

      api.recordUserLogin().catch((err) => {
        if (activeUserId === authenticatedUser.uid) {
          setProfileError(
            err instanceof Error
              ? `Unable to update your user profile: ${err.message}`
              : "Unable to update your user profile.",
          );
        }
      });
    });
    return () => {
      activeUserId = null;
      unsubscribe();
    };
  }, []);

  return (
    <main class={user && !roomId ? "home-page" : undefined}>
      {!user ? (
        <Login user={null} />
      ) : sessionId ? (
        <SessionPage
          roomId={roomId}
          sessionId={sessionId}
          userId={user.uid}
        />
      ) : roomId ? (
        <RoomPage roomId={roomId} user={user} />
      ) : (
        <>
          <header class="home-header">
            <h1>Procrastinot</h1>
            <button
              type="button"
              class="add-room-button"
              aria-label="Create room"
              title="Create room"
              onClick={() => setIsCreateRoomOpen(true)}
            >
              +
            </button>
          </header>
          {profileError && <p class="profile-error" role="alert">{profileError}</p>}
          <RoomList
            user={user}
            onJoinRoom={() => setIsJoinRoomOpen(true)}
          />
          <Login user={user} />
          {isCreateRoomOpen && (
            <CreateRoom
              user={user}
              onClose={() => setIsCreateRoomOpen(false)}
              onCreated={(room) =>
                window.location.assign(
                  `/rooms/${encodeURIComponent(room.id)}`,
                )
              }
            />
          )}
          {isJoinRoomOpen && (
            <JoinRoom
              onClose={() => setIsJoinRoomOpen(false)}
              onJoined={(room) =>
                window.location.assign(
                  `/rooms/${encodeURIComponent(room.id)}`,
                )
              }
            />
          )}
        </>
      )}
    </main>
  );
}
