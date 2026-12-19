"use client";

import { useState } from "react";
import Image from "next/image";

const responses = [
  { label: "วันนี้ดูน่ารักนะ", tag: "เขินนิดหน่อย", text: "ห๊ะ… น่ารักตรงไหนเล่า! แค่ตั้งใจทำตัวให้ดูดีเฉย ๆ อย่าชมดื้อ ๆ สิ!", delta: 5 },
  { label: "จำเราได้ไหม", tag: "ทำเป็นไม่สนใจ", text: "จำได้สิ… แต่ไม่ได้ตั้งใจจำเป็นพิเศษหรอกนะ!", delta: 3 },
  { label: "คิดถึงนะ", tag: "ใจอ่อน", text: "อะ อะไรเล่า… ทางนี้ก็ไม่ได้เหงาเท่าไหร่หรอก แค่รออยู่ตรงนี้เอง!", delta: 6 },
] as const;

const scenes = {
  day: { label: "กลางวัน", src: "/backgrounds/christmas-day-4x3.jpg", reply: "เปิดม่านรับแสงเช้าแล้ว มาทักกันหน่อยสิ!" },
  night: { label: "กลางคืน", src: "/backgrounds/christmas-night-4x3.jpg", reply: "เปลี่ยนเป็นโหมดดึกแล้วนะ จะนั่งคุยต่ออีกแป๊บไหม?" },
} as const;

type Scene = keyof typeof scenes;

export default function SceneDemo() {
  const [scene, setScene] = useState<Scene>("day");
  const [reply, setReply] = useState<{ tag: string; text: string }>({ tag: "แกล้งทำเป็นนิ่ง", text: "อ้าว… มาแล้วเหรอ ลองแตะ Orb ดูสิ แต่เบา ๆ นะ!" });
  const [selected, setSelected] = useState<number | null>(null);
  const [warmth, setWarmth] = useState(68);
  const [pulse, setPulse] = useState(0);

  function chooseScene(next: Scene) {
    setScene(next);
    setSelected(null);
    setReply({ tag: scenes[next].label, text: scenes[next].reply });
    setPulse((value) => value + 1);
  }

  return (
    <div className="vh-demo" id="vivian-demo">
      <div className="vh-demo-stage">
        <div className="vh-demo-viewport">
          <Image src={scenes[scene].src} width={1440} height={1080} alt={`ฉากสาธิต Vivian ช่วง${scenes[scene].label}`} sizes="(max-width: 720px) calc(100vw - 64px), 530px" />
          <button className="vh-demo-orb" type="button" aria-label="แตะ Vivian Orb" onClick={() => {
            setSelected(null);
            setReply({ tag: "ตกใจนิดหน่อย", text: "อะ จิ้ม Orb เล่นอยู่ได้! ถ้าอยากคุยจริงก็ไปหน้าแชตสิแก!" });
            setWarmth((value) => Math.min(100, value + 1));
            setPulse((value) => value + 1);
          }}><span className={`vh-orb${pulse ? " vh-orb--pop" : ""}`} key={pulse} aria-hidden="true" /></button>
        </div>
        <div className="vh-chip-row" role="group" aria-label="เลือกฉากเดโม">
          {(["day", "night"] as const).map((key) => <button type="button" onClick={() => chooseScene(key)} aria-pressed={scene === key} key={key}>{scenes[key].label}</button>)}
        </div>
      </div>
      <div className="vh-demo-copy">
        <p className="vh-eyebrow">INTERACTIVE PREVIEW</p>
        <h3>ลองแหย่ Vivian Orb ดูสักทีสิ</h3>
        <p>เปลี่ยนฉากหรือเลือกประโยคให้ Vivian ตอบในเดโม คำตอบเป็นตัวอย่างและไม่ถูกส่งเข้าแชตจริง</p>
        <div className="vh-chip-row" role="group" aria-label="เลือกประโยคตัวอย่าง">
          {responses.map((item, index) => <button key={item.label} type="button" aria-pressed={selected === index} onClick={() => {
            setSelected(index);
            setReply(item);
            setWarmth((value) => Math.min(100, value + item.delta));
            setPulse((value) => value + 1);
          }}>{item.label}</button>)}
        </div>
        <div className="vh-demo-reply" aria-live="polite"><small>{reply.tag}</small><p>{reply.text}</p></div>
        <div className="vh-meter">
          <label htmlFor="vivian-demo-warmth">ความสนิทในเดโม</label>
          <span aria-hidden="true">{warmth}</span>
          <progress id="vivian-demo-warmth" value={warmth} max={100} />
        </div>
      </div>
    </div>
  );
}
