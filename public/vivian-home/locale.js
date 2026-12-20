// Standalone landing page shares the browser UI preference with the app.
(() => {
  const key = "vivian-app-locale";
  const localeTags = { th: "th", en: "en", ja: "ja", ko: "ko", zh: "zh-Hans" };
  const translations = {
    "th": [
      "พบกับ Vivian · Celestia Studio",
      "พบกับ Vivian เพื่อนคุย AI สายซึนจาก Celestia Studio คุยได้ทั้งข้อความและเสียง",
      "ภาษาแอป",
      "พบกับ",
      "เพื่อนคุย AI ขี้อายแต่ปากแข็ง คุยได้ทั้งข้อความและเสียง",
      "เริ่มคุยกับ Vivian",
      "ตัวอย่างโมเดลผมสีฟ้าที่นำเข้าใน Vivian ยืนอยู่ในห้องธีมคริสต์มาส",
      "ภาพจากแอปจริง",
      "ตัวอย่างโมเดลที่นำเข้าเอง",
      "รองรับโมเดล Live2D และ 3D ของคุณเอง ไม่มีโมเดลแถม",
      "บันทึกการอัปเดต"
    ],
    "en": [
      "Meet Vivian · Celestia Studio",
      "Meet Vivian, your shy-but-sassy AI chat buddy from Celestia Studio. Hang out by text or voice.",
      "App language",
      "Meet",
      "Your shy-but-sassy AI chat buddy. Hang out by text or voice.",
      "Chat with Vivian",
      "An imported blue-haired character model standing in Vivian's Christmas-themed room",
      "From the live app",
      "Example of an imported model",
      "Bring your own Live2D or 3D models. Models aren't included.",
      "What's new"
    ],
    "ja": [
      "Vivian に会おう · Celestia Studio",
      "Celestia Studio のちょっぴりツンデレな AI 相棒、Vivian。テキストと声で話せるよ。",
      "アプリの言語",
      "はじめまして",
      "ちょっぴりツンデレな AI 相棒。テキストでも声でもおしゃべりしよ。",
      "Vivian と話す",
      "Vivian のクリスマス風の部屋に立つ、青い髪のインポートしたモデル",
      "実際のアプリ画面",
      "インポートしたモデルの例",
      "自分の Live2D や 3D モデルを使えます。モデルは付属しません。",
      "アップデート情報"
    ],
    "ko": [
      "Vivian을 만나봐요 · Celestia Studio",
      "Celestia Studio의 수줍지만 톡톡 튀는 AI 메이트 Vivian. 텍스트와 음성으로 대화해요.",
      "앱 언어",
      "반가워요",
      "수줍지만 톡톡 튀는 AI 메이트. 채팅으로도, 목소리로도 얘기해요.",
      "Vivian과 대화하기",
      "크리스마스 분위기의 Vivian 방에 서 있는 파란 머리의 가져온 캐릭터 모델",
      "실제 앱 화면",
      "가져온 모델 예시",
      "나만의 Live2D 또는 3D 모델을 가져와요. 모델은 기본 제공되지 않아요.",
      "업데이트 소식"
    ],
    "zh": [
      "认识 Vivian · Celestia Studio",
      "来认识 Celestia Studio 的 Vivian，一个害羞又嘴硬的 AI 搭子。文字语音都能聊。",
      "应用语言",
      "认识一下",
      "害羞又嘴硬的 AI 聊天搭子，打字、语音都能聊。",
      "和 Vivian 聊聊",
      "导入 Vivian 的蓝发角色模型，站在圣诞主题房间里",
      "应用实拍",
      "自带模型导入示例",
      "支持导入自己的 Live2D 或 3D 模型，不附送模型哦。",
      "更新日志"
    ]
  };
  const picker = document.querySelector("#landing-language");
  const selectors = {
    prompt: ".title-intro",
    description: ".hero .lead",
    cta: "#cta > span",
    caption: ".preview figcaption > span:first-child",
    example: ".preview figcaption > span:last-child",
    models: ".footer > p",
    updates: "#release-300",
  };
  function apply(locale) {
    if (!Object.hasOwn(translations, locale)) locale = "th";
    const [title, summary, language, prompt, description, cta, alt, caption, example, models, updates] = translations[locale];
    document.documentElement.lang = localeTags[locale];
    document.title = title;
    document.querySelector('meta[name="description"]').content = summary;
    document.querySelector(".preview img").alt = alt;
    const copy = { prompt, description, cta, caption, example, models, updates };
    for (const [key, selector] of Object.entries(selectors)) document.querySelector(selector).textContent = copy[key];
    picker.value = locale;
    picker.setAttribute("aria-label", language);
  }
  let saved;
  try { saved = localStorage.getItem(key); } catch { /* private storage isn't required */ }
  apply(saved);
  picker.hidden = false;
  picker.addEventListener("change", () => {
    const next = picker.value;
    try { localStorage.setItem(key, next); } catch { /* still applies for this page */ }
    apply(next);
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
})();
