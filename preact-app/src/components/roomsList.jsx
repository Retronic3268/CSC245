import { useEffect, useState } from "preact/hooks";
import { api } from "../api";

export function RoomList({ user, onJoinRoom }) {
  const [rooms, setRooms] = useState([]);

  useEffect(() => {
    if (user) {
        console.log("Fetching rooms for user:", user.uid);
      api.getRooms().then(setRooms).catch(console.error);
    }
  }, [user]);
  console.log("Rooms:", rooms);

  if (!user) return null;

  return (
    <section class="room-list">
      <div class="room-list-header">
        <h2>My Rooms</h2>
      </div>
      <ul class="room-list-items">
        {rooms.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              class="room-button"
              onClick={() =>
                window.location.assign(`/rooms/${encodeURIComponent(r.id)}`)
              }
            >
              {r.name}
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        class="join-room-button"
        onClick={onJoinRoom}
      >
        Join a room
      </button>
    </section>
  );
}