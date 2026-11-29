import React, { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import axios from "axios";
import { useAuth } from "./AuthContext";
import BottomBar from "./BottomBar";
import "./RideChat.css";

const base = `${import.meta.env.VITE_BACKEND_URL}/chat`;
const quickMessages = ["I'm here", "Running 5 minutes late", "Where should we meet?"];
const messageError = e => e.response?.data?.error || "Couldn't connect. Please try again.";

export default function RideChat() {
  const { token } = useAuth();
  const { id } = useParams();
  const [threads, setThreads] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    setThreads(null);
    async function refresh() {
      try {
        const { data } = await axios.get(base, { headers: { Authorization: token }, signal: controller.signal });
        setThreads(data); setError("");
      } catch (e) { if (!controller.signal.aborted) setError(messageError(e)); }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 5000);
    }
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [token, id]);

  return <div className="has-bottom-bar chat-page">
    <header className="chat-header"><Link to="/">Rideshare</Link><span>Travel together</span></header><BottomBar />
    <main className="ride-chat">
      <h1>Messages</h1>
      {id ? <Conversation key={`${id}:${token}`} id={id} token={token} partner={threads?.find(t => String(t.id) === id)?.partner_name} /> : <>
        <p>Coordinate pickup with your driver or passenger.</p>
        {error && <p role="alert">{error}</p>}
        {!threads && !error && <p role="status">Loading conversations…</p>}
        {threads?.length === 0 && <p>No conversations yet. Book a ride or send a pickup proposal to start chatting.</p>}
        {threads?.map(thread => <Link className="chat-thread" key={thread.id} to={`/messages/${thread.id}`}>
          <strong>{thread.partner_name}</strong>
          <span>Ride #{thread.ride_id} · Reservation #{thread.id}</span>
          <span>{thread.preview || "Start a conversation"}</span>
          {thread.unread > 0 && <b aria-label={`${thread.unread} unread messages`}>{thread.unread} new</b>}
        </Link>)}
      </>}
    </main>
  </div>;
}

function Conversation({ id, token, partner }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const retry = useRef(null);
  const end = useRef(null);
  const headers = { Authorization: token };
  useEffect(() => {
    const controller = new AbortController();
    let timer, cursor = 0;
    const config = { headers: { Authorization: token }, signal: controller.signal };
    async function refresh() {
      try {
        let data;
        do {
          ({ data } = await axios.get(`${base}/${id}/messages?after=${cursor}`, config));
          if (data.length) {
            cursor = data.at(-1).id;
            const batch = data;
            setMessages(previous => [...previous, ...batch]);
          }
        } while (data.length === 100);
        if (cursor && document.visibilityState === "visible")
          await axios.post(`${base}/${id}/read`, { last_message_id: cursor }, config);
        setError("");
      } catch (e) { if (!controller.signal.aborted) setError(messageError(e)); }
      if (!controller.signal.aborted) { setLoading(false); timer = setTimeout(refresh, 2500); }
    }
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, token]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages.length]);

  async function send(e) {
    e.preventDefault();
    if (sending || !draft.trim()) return;
    setSending(true); setSendError("");
    const body = draft.trim();
    if (retry.current?.body !== body) retry.current = { body, client_id: crypto.randomUUID() };
    try {
      await axios.post(`${base}/${id}/messages`, retry.current, { headers, timeout: 15000 });
      setDraft(""); retry.current = null;
    } catch (e) { setSendError(messageError(e)); }
    finally { setSending(false); }
  }
  return <>
    <Link to="/messages">← All conversations</Link>
    <h2>{partner || `Reservation #${id}`}</h2>
    {loading && <p role="status">Loading messages…</p>}
    {error && <p role="alert">{error}</p>}
    <div className="chat-history" role="log" aria-label="Conversation" aria-live="polite">
      {!loading && !error && !messages.length && <p>Say hello and arrange your pickup.</p>}
      {messages.map(m => <div className={`chat-message ${m.mine ? "mine" : ""}`} key={m.id}>
        <strong>{m.mine ? "You" : partner || "Ride participant"}</strong>
        <p>{m.body}</p><time dateTime={m.created_at}>{new Date(m.created_at).toLocaleString()}</time>
      </div>)}<div ref={end} />
    </div>
    <div className="chat-quick">{quickMessages.map(text => <button disabled={sending} key={text} onClick={() => setDraft(text)}>{text}</button>)}</div>
    <form onSubmit={send}>
      <label htmlFor="chat-draft">Message</label>
      <textarea id="chat-draft" value={draft} onChange={e => setDraft(e.target.value)} maxLength={2000} disabled={sending} rows={3} />
      <button disabled={sending || !draft.trim()}>{sending ? "Sending…" : "Send"}</button>
      {sendError && <p role="alert">{sendError} Your message is kept so you can retry.</p>}
    </form>
  </>;
}
