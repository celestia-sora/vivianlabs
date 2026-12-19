import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import Shell from "@/app/shell/shell";
import SceneDemo from "./scene-demo";
import "./home.css";

export const metadata: Metadata = {
  title: "พบกับ Vivian · Celestia Studio",
  description: "Vivian เพื่อนคุยสายซึนเดเระจาก Celestia Studio รองรับ Live2D และตัวละคร 3D",
};

const gallery = [
  { title: "หน้าตาของ Vivian", note: "ภาพหน้าจอจากหน้าแนะนำ Vivian v3.0.0 รุ่นเดิม", src: "/vivian-home/vivian-live-preview.jpg", width: 1024, height: 637 },
  { title: "ห้องช่วงกลางวัน", note: "ห้องโทนอบอุ่น เหมาะกับการคุยสบาย ๆ", src: "/backgrounds/christmas-day-4x3.jpg", width: 1440, height: 1080 },
  { title: "ห้องช่วงกลางคืน", note: "ห้องสีม่วงเข้มกับแสงไฟยามดึก", src: "/backgrounds/christmas-night-4x3.jpg", width: 1440, height: 1080 },
] as const;

const updates = [
  { tag: "DUAL AVATAR", title: "Live2D + 3D Avatar", text: "สลับระหว่าง Live2D และโมเดล 3D เช่น VRM หรือ FBX แล้วเลือกตัวละครของตัวเองในหน้า Companion" },
  { tag: "PHYSICS", title: "ผมและเสื้อผ้าที่ขยับได้", text: "มีฟิสิกส์สำหรับผมและเสื้อผ้าบนโมเดลที่รองรับ รวมถึงลมและแรงเฉื่อยเวลาโต้ตอบกับตัวละคร" },
  { tag: "MOTION & UI", title: "24 ท่าทางและพรีวิวสด", text: "เลือกท่าทางและพรีวิวสีหน้าบนตัวละครได้ทันทีที่หน้า Companion" },
  { tag: "VOICE & PERSONA", title: "คุยด้วยเสียงได้", text: "พิมพ์ข้อความ ใช้การถอดเสียง หรือคุยใน Live Mode โดยยังคงบุคลิกขี้เขินแบบ Vivian" },
  { tag: "MEMORY", title: "คุยต่อจากเรื่องเดิม", text: "ใช้บัญชีเดิมเพื่อเปิดบทสนทนาที่ซิงก์ไว้และกลับมาคุยต่อได้" },
] as const;

const projects = [
  { name: "vivianlabs", status: "WEB COMPANION", title: "หน้าเว็บหลัก", text: "แชต คุยเสียง และแต่งตัวละคร Live2D หรือ 3D ในที่เดียว" },
  { name: "vivianAuth", status: "AUTH", title: "ระบบบัญชี", text: "ดูแลการเข้าสู่ระบบและแยกส่วนบัญชีออกจากประวัติการสนทนา" },
  { name: "vivianFeedback", status: "FEEDBACK", title: "เสียงจากผู้ทดลอง", text: "โปรเจกต์เก็บความคิดเห็นจากรอบทดสอบและงานบูทเพื่อนำไปพัฒนาต่อ" },
  { name: "vivianapp", status: "ANDROID", title: "แอป Android", text: "ไคลเอนต์มือถือของ Vivian หน้านี้ไม่ได้แจกไฟล์ติดตั้ง Android" },
  { name: "vivianios", status: "IOS", title: "แอป iPhone", text: "ไคลเอนต์ iOS ในชุดโปรเจกต์ Vivian ยังเปิดตัวแอปจากหน้านี้ไม่ได้" },
] as const;

const faq = [
  ["ต้องมีโมเดลตัวละครก่อนหรือเปล่า?", "ไม่ต้องมีถ้าอยากลองแชตหรือคุยด้วยเสียง ถ้าอยากเห็นตัวละคร ให้ไปที่ Companion เพื่อนำเข้าไฟล์ของตัวเอง"],
  ["Vivian รองรับตัวละครแบบไหน?", "รองรับ Live2D และตัวละคร 3D เช่น VRM หรือ FBX ไม่มีโมเดลตัวละครแถมมาในหน้านี้"],
  ["เดโมในหน้านี้คือแชตจริงไหม?", "ไม่ใช่ เดโมใช้คำตอบตัวอย่างในหน้านี้และไม่ส่งข้อความไปที่บริการแชต เปิดหน้า Chat เพื่อเริ่มคุยจริง"],
  ["Vivian เป็นผู้ช่วยทั่วไปหรือเปล่า?", "Vivian ตั้งใจเป็นเพื่อนคุยสายซึนเดเระ มีบุคลิกและอารมณ์ของตัวเอง ไม่ได้ออกแบบมาเป็นผู้ช่วยอเนกประสงค์"],
] as const;

export default function VivianHomePage() {
  return (
    <Shell title="Vivian">
      <div className="vhome" id="vivian-home" lang="th">
        <header className="vh-hero" id="vh-top">
          <div className="vh-wrap vh-hero-grid">
            <div className="vh-hero-copy">
              <p className="vh-eyebrow">CELESTIA STUDIO PRESENTS</p>
              <h1><span>พบกับ</span> VIVIAN</h1>
              <p className="vh-lead">เพื่อนคุยสายซึนเดเระจาก Celestia Studio คุยได้ทั้งข้อความและเสียง แล้วพาตัวละคร Live2D หรือ 3D ของเธอมาอยู่ด้วยกัน</p>
              <div className="vh-actions">
                <Link className="vh-button" href="/chat">เริ่มคุยกับ Vivian <span aria-hidden="true">↗</span></Link>
                <a className="vh-text-link" href="#vivian-demo">ลองแหย่ Vivian ก่อน</a>
              </div>
            </div>
            <aside className="vh-stage" aria-label="ตัวอย่าง Vivian">
              <div className="vh-stage-head">
                <strong>vivianlabs / v3.0</strong>
                <span className="vh-badge">LIVE2D + 3D</span>
              </div>
              <div className="vh-stage-canvas">
                <span className="vh-orb vh-orb--poster" aria-hidden="true" />
                <h2>ตัวละครในแบบของเธอ</h2>
                <p>เปลี่ยนฉากและนำเข้า Live2D, VRM หรือ FBX ได้ในหน้า Companion</p>
              </div>
              <div className="vh-stage-chat" aria-label="บทสนทนาตัวอย่าง">
                <p>เอาตัวละครของเราเข้ามาได้ไหม?</p>
                <p><small>VIVIAN · ตัวอย่าง</small>ได้สิ! ก็อยากเห็นอยู่หรอกนะ… นิดเดียวเอง</p>
              </div>
            </aside>
          </div>
        </header>

        <section className="vh-gallery-band" id="vivian-scenes" aria-labelledby="vivian-scenes-heading">
          <div className="vh-wrap vh-section">
            <div className="vh-section-head">
              <h2 id="vivian-scenes-heading">บรรยากาศตอนเปิดเล่นจริง</h2>
              <p>แวะดูหน้าตาของ Vivian กับสองฉากจากหน้าแนะนำเดิม แล้วลองเปลี่ยนฉากเองด้านล่าง</p>
            </div>
            <div className="vh-gallery">
              {gallery.map((scene, index) => (
                <figure className={index === 0 ? "vh-photo vh-photo--lead" : "vh-photo"} key={scene.src}>
                  <Image src={scene.src} width={scene.width} height={scene.height} alt={scene.title} sizes="(max-width: 720px) calc(100vw - 32px), (max-width: 1120px) 40vw, 520px" />
                  <figcaption><strong>{scene.title}</strong><p>{scene.note}</p></figcaption>
                </figure>
              ))}
            </div>
            <SceneDemo />
          </div>
        </section>

        <section className="vh-release-band" id="vivian-updates" aria-labelledby="vivian-update-heading">
          <div className="vh-wrap vh-section">
            <p className="vh-eyebrow">RELEASE · V3.0.0</p>
            <div className="vh-section-head">
              <h2 id="vivian-update-heading">มีอะไรใหม่ใน v3.0</h2>
              <p>จากหน้าแชตสู่พื้นที่ของ Vivian ที่ปรับตัวละคร ฉากและเสียงให้เป็นแบบของเธอได้</p>
            </div>
            <ul className="vh-updates">
              {updates.map((update) => <li key={update.tag}><p className="vh-eyebrow">{update.tag}</p><h3>{update.title}</h3><p>{update.text}</p></li>)}
            </ul>
            <div className="vh-actions vh-section-end">
              <Link className="vh-button" href="/companion">ไปหน้า Companion <span aria-hidden="true">↗</span></Link>
              <a className="vh-text-link" href="https://github.com/celestia-sora/vivianlabs/blob/main/CHANGELOG.md">ดู Changelog บน GitHub</a>
            </div>
          </div>
        </section>

        <section className="vh-project-band" id="vivian-projects" aria-labelledby="vivian-project-heading">
          <div className="vh-wrap vh-section">
            <div className="vh-section-head">
              <h2 id="vivian-project-heading">โปรเจกต์รอบตัว Vivian</h2>
              <p>จากเว็บหลักสู่แอปมือถือและส่วนที่ดูแลบัญชีของเธอ</p>
            </div>
            <div className="vh-projects">
              {projects.map((project) => (
                <details key={project.name} name="vivian-home-projects">
                  <summary><strong>{project.name}</strong><span>{project.title}</span><span className="vh-badge">{project.status}</span></summary>
                  <p>{project.text}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="vh-faq-band" aria-labelledby="vivian-faq-heading">
          <div className="vh-wrap vh-section vh-faq-grid">
            <h2 id="vivian-faq-heading">คำถามที่ชอบแอบสงสัย</h2>
            <div className="vh-faq">
              {faq.map(([question, answer]) => (
                <details key={question} name="vivian-home-faq"><summary>{question}</summary><p>{answer}</p></details>
              ))}
            </div>
          </div>
        </section>

        <section className="vh-cta" aria-labelledby="vivian-cta-heading">
          <div className="vh-wrap vh-section">
            <h2 id="vivian-cta-heading">Vivian รออยู่ ไปคุยกันไหม?</h2>
            <div className="vh-actions vh-section-end">
              <Link className="vh-button" href="/chat">เปิดแชต <span aria-hidden="true">↗</span></Link>
              <Link className="vh-text-link" href="/setting">ตั้งค่า Vivian</Link>
              <a className="vh-text-link" href="https://github.com/celestia-sora/vivianlabs">ดูโค้ดบน GitHub</a>
            </div>
          </div>
        </section>
        <footer className="vh-footer">
          <div className="vh-wrap">
            <div className="vh-footer-blocks" aria-hidden="true">{Array.from("VIVIAN", (letter, index) => <span key={index}>{letter}</span>)}</div>
            <p>Celestia Studio · พบกับ Vivian</p>
          </div>
        </footer>
      </div>
    </Shell>
  );
}
