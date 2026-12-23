import { Fragment, useEffect, useRef, useState } from "react";
import "./App.css";
import Quill from "quill";
import "quill/dist/quill.snow.css";
import QuillCursors from "quill-cursors";
import * as Y from "yjs";
import YProvider from "y-partyserver/provider";
import { QuillBinding } from "y-quill";
import { Menubar } from "primereact/menubar";
import { Avatar } from "primereact/avatar";
import { AvatarGroup } from "primereact/avatargroup";
import { Tag } from "primereact/tag";
import { Tooltip } from "primereact/tooltip";
import { Message } from "primereact/message";
import { User, randomUser } from "./user";

Quill.register("modules/cursors", QuillCursors);

interface OnlineUser extends User {
  id: number;
}

function App() {
  const [user] = useState(randomUser);
  const [listUsers, setListUsers] = useState<OnlineUser[]>([]);

  const [error, setError] = useState("");

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current!;
    const quill = new Quill(
      container.appendChild(document.createElement("div")),
      {
        theme: "snow",
        modules: {
          cursors: true,
          history: { userOnly: true }, // undo only our own changes
        },
      }
    );

    const doc = new Y.Doc();
    const provider = new YProvider(location.host, "default", doc, {
      prefix: "/api/editor", // in dev, this path is proxied in vite.config.ts
      protocol: location.protocol === "https:" ? "wss" : "ws",
      maxBackoffTime: 30000, // don't hammer the server while it is down
    });
    const { awareness } = provider;

    const updateUsers = () => {
      setListUsers(
        Array.from(awareness.getStates())
          .filter(([id, state]) => id !== doc.clientID && state.user)
          .map(([id, state]) => ({ id, ...(state.user as User) }))
      );
    };
    awareness.on("change", updateUsers);
    awareness.setLocalStateField("user", user);

    provider.on("connection-close", (event: CloseEvent) => {
      // The server refused us (see the close codes in worker/index.ts), so stop
      // reconnecting and editing
      if (event.code >= 4000) {
        provider.disconnect();
        quill.disable();
        setError(`${event.reason}. Please reload the page later.`);
      }
    });

    // Syncs the text and the cursors between Quill and Yjs
    const binding = new QuillBinding(doc.getText("quill"), quill, awareness);

    return () => {
      binding.destroy();
      awareness.off("change", updateUsers);
      provider.destroy();
      doc.destroy();
      container.replaceChildren();
    };
  }, [user]);

  return (
    <>
      <Menubar
        model={[]}
        start={
          <AvatarGroup>
            {listUsers.map((item) => (
              <Fragment key={item.id}>
                <Tooltip
                  target={`#avatar_${item.id}`}
                  content={item.name}
                  position="top"
                ></Tooltip>
                <Avatar
                  id={`avatar_${item.id}`}
                  label={item.name.charAt(0)}
                  shape="circle"
                  style={{ backgroundColor: item.color, color: "white" }}
                  className="transition-all	transition-duration-200 border-2 border-transparent hover:border-primary"
                />
              </Fragment>
            ))}
          </AvatarGroup>
        }
        end={
          <Tag
            value={`Current user: ${user.name}`}
            style={{ backgroundColor: user.color }}
          />
        }
      />

      {error && <Message severity="error" text={error} className="w-full my-2" />}

      <div ref={containerRef} />
    </>
  );
}

export default App;
