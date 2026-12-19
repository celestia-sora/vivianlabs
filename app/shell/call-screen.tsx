"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, PhoneOff, Volume2, VolumeX, Minimize2 } from "lucide-react";

export interface CallScreenProps {
  name: string;
  /** Opened without a user gesture: wait for one tap before audio can start. */
  armed: boolean;
  listening: boolean;
  speaking: boolean;
  thinking: boolean;
  speakerOn: boolean;
  onConnect: () => void;
  onToggleMic: () => void;
  onToggleSpeaker: () => void;
  onEnd: () => void;
}

function format(seconds: number): string {
  const m = Math.floor(seconds / 60).toString().padStart(2, "0");
  const s = (seconds % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

export default function CallScreen({ name, armed, listening, speaking, thinking, speakerOn, onConnect, onToggleMic, onToggleSpeaker, onEnd }: CallScreenProps) {
  const [seconds, setSeconds] = useState(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  const connectRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { (armed ? connectRef.current : closeRef.current)?.focus(); }, [armed]);
  useEffect(() => {
    if (armed) return;
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [armed]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onEnd(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onEnd]);
  const status = armed ? "แตะเพื่อเริ่มคุย" : speaking ? "Vivian กำลังพูด" : thinking ? "กำลังนึกคำอยู่..." : listening ? "กำลังฟังอยู่" : "ปิดไมค์อยู่";
  return (
    <div className={`call-screen ${speaking ? "is-speaking" : ""} ${listening ? "is-listening" : ""}`} role="dialog" aria-modal="true" aria-label={`Call with ${name}`}>
      <button ref={closeRef} type="button" className="call-minimize" onClick={onEnd} aria-label="Close call"><Minimize2 size={20} /></button>
      <div className="call-avatar" aria-hidden="true"><span>{name.slice(0, 1)}</span></div>
      <h2 className="call-name">{name}</h2>
      <p className="call-timer" aria-live="off">{format(seconds)}</p>
      <p className="call-status" aria-live="polite">{status}</p>
      {armed && <button ref={connectRef} type="button" className="call-connect" onClick={onConnect}>เริ่มสาย</button>}
      <div className="call-actions">
        <button type="button" className={`call-btn ${speakerOn ? "is-on" : ""}`} onClick={onToggleSpeaker} disabled={armed} aria-pressed={speakerOn}>
          <span>{speakerOn ? <Volume2 size={28} /> : <VolumeX size={28} />}</span>Speaker
        </button>
        <button type="button" className="call-btn is-end" onClick={(event) => { event.stopPropagation(); onEnd(); }}>
          <span><PhoneOff size={30} /></span>End
        </button>
        <button type="button" className={`call-btn ${listening ? "" : "is-on"}`} onClick={onToggleMic} disabled={armed} aria-pressed={!listening}>
          <span>{listening ? <Mic size={28} /> : <MicOff size={28} />}</span>Mute
        </button>
      </div>
    </div>
  );
}
