const LOGIN_URL = "https://vivianauth.celestiasora.workers.dev/login";

export default function AccessDeniedPage(): React.JSX.Element {
  return (
    <main className="vs-auth">
      <section className="vs-auth-card">
        <div aria-hidden="true" className="vs-auth-icon">🔒</div>
        <h1>เข้าบัญชีนี้ยังไม่ได้แฮะ</h1>
        <p className="vs-auth-copy">
          Vivian ให้เข้าเฉพาะบัญชีที่ยืนยันอีเมลเรียบร้อยแล้วเท่านั้นน้า (บัญชีแบบ Guest เข้าไม่ได้อะ) ลองไปกดยืนยันอีเมล หรือสลับล็อกอินอีกบัญชีดูนะ!
        </p>
        <a href={LOGIN_URL} className="vs-auth-action">
          กลับไปหน้าล็อกอิน
        </a>
      </section>
    </main>
  );
}
