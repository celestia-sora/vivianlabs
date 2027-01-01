import { preferredUiLocale } from "./device-locale.mjs";

// The Thai default is complete HTML (including FAQ and comparison) with JavaScript off.
(() => {
  const key = "vivian-app-locale";
  const tags = { th: "th", en: "en", ja: "ja", ko: "ko", zh: "zh-Hans" };
  const picker = document.querySelector("#landing-language");
  const languageMenu = document.querySelector("#landing-language-drawer");
  const languageHeading = document.querySelector("#landing-language-heading");
  const languageClose = languageMenu.querySelector("[data-language-close]");
  const closeLabel = { th: "ปิดเมนู", en: "Close menu", ja: "メニューを閉じる", ko: "메뉴 닫기", zh: "关闭菜单" };
  const languageOptions = [...languageMenu.querySelectorAll("[data-locale]")];
  const strings = [...document.querySelectorAll("[data-t]")];
  const images = [...document.querySelectorAll("[data-alt]")];
  const meta = document.querySelector('meta[name="description"]');
  const th = { title: document.title, summary: meta.content, language: picker.getAttribute("aria-label") };
  for (const node of strings) th[node.dataset.t] = node.textContent;
  for (const img of images) th[img.dataset.alt] = img.alt;
  const dictionaries = {th, ...{
  "en": {
    "title": "Vivian · Come say hi",
    "summary": "Meet Iroha, Vivian’s original character. Chat with your AI companion in your own words or set the scene with a model you bring.",
    "language": "App language",
    "jump": "Compare",
    "eyebrow": "A Vivian original character",
    "heading": "Meet Iroha",
    "lead": "Star pin, scarf up to her cheeks. That’s Iroha. The AI companion waiting to chat with you is Vivian.",
    "cta": "Chat with Vivian",
    "artAlt": "Iroha in a star-pinned beret, her periwinkle hair spilling over a striped scarf",
    "stageTitle": "Chat your way",
    "stageIntro": "Here for a quick chat? Jump right in. Want a whole scene? Bring your model and make it yours.",
    "modelLabel": "Set the scene",
    "model": "Import your own Live2D or 3D model, pick a backdrop, then drag or zoom to frame it.",
    "langLabel": "Switch languages mid-thought",
    "lang": "Keep the menus in English and replies in Japanese, or use Mixed to mix languages in the same sentence.",
    "chatLabel": "Send a pic or call",
    "chat": "Attach or paste a photo when it’s easier to show Vivian what you mean, or switch to a voice call.",
    "screenAlt": "Actual Vivian app with an imported blue-haired model in a Christmas room",
    "screenCap": "From the live app · Example of an imported model",
    "compareTitle": "Four apps, four things to compare",
    "compareIntro": "Bring your own model, jump into roleplay, or stick with one companion? Here’s how the options stack up for each.",
    "faq": "Wait, quick question",
    "q1": "Is Iroha an included model?",
    "a1": "No. Iroha is our original character in the artwork. Companion displays a model you import; models aren’t included. You can chat without one.",
    "q2": "How do languages work?",
    "a2": "In Settings, select the menu and reply languages independently. Choose Thai, English, Japanese, Korean, or Simplified Chinese. For multilingual replies, choose Mixed as the reply language.",
    "q3": "Can I start for free?",
    "a3": "Sign in to chat. The Free plan includes 5 messages per day and resets at midnight in Bangkok. Your account’s cloud storage and plan details are in Settings.",
    "updates": "Release notes",
    "foot": "Made by Celestia Studio",
    "compareNote": "Colors mark categories, not scores. Unverified doesn’t mean unavailable. Features may vary by plan.",
    "clLanguage": "Language",
    "clAvatar": "Character",
    "clMemory": "Memory",
    "clChat": "Ways to chat",
    "clSources": "View sources",
    "clOur": "Stage a model you own",
    "clCai": "Roleplay with a wide cast",
    "clRep": "Get to know one AI companion",
    "clKin": "Build on shared memories",
    "cvLang": "Set menu and reply languages separately, or mix languages with Mixed.",
    "cvAvatar": "Import your Live2D or 3D model and frame it in a scene you choose.",
    "cvMemory": "Conversation memories are kept separately per account.",
    "cvChat": "Send texts, attach or paste photos, and make voice calls.",
    "ccLang": "Separate menu and reply controls not verified.",
    "ccAvatar": "Discover or create characters for chat and roleplay.",
    "ccMemory": "Pin important messages within each chat.",
    "ccChat": "Text chat and two-way voice calls.",
    "crLang": "Just start typing in your language. English is the main language.",
    "crAvatar": "Customize the appearance of a 3D companion avatar.",
    "crMemory": "View some saved memories, add your own, or remove entries.",
    "crChat": "Text chat, voice calls, and video calls.",
    "ckLang": "41 menu languages, without changing how the character speaks.",
    "ckAvatar": "Upload an avatar image or generate one from a prompt.",
    "ckMemory": "Set key memories and use long-term memories from chat.",
    "ckChat": "Text chat, voice calls, and video calls."
  },
  "ja": {
    "title": "Vivian · ちょっと話そ",
    "summary": "Vivianのオリジナルキャラ、Irohaを紹介。好きな言葉でおしゃべりしたり、自分のモデルでシーンを作ったり。",
    "language": "アプリの言語",
    "jump": "比べてみる",
    "eyebrow": "Vivianのオリジナルキャラ",
    "heading": "Irohaに会おう",
    "lead": "星のピン、ほっぺまでマフラー。こちらはIroha。チャットで待ってるAIの相棒はVivianだよ。",
    "cta": "Vivianと話す",
    "artAlt": "星のピンをつけたベレー帽をかぶり、縞のマフラーに頬をうずめる薄紫色の髪のIroha",
    "stageTitle": "自分のノリで話そ",
    "stageIntro": "ちょっと話したいだけなら、すぐチャットへ。シーンも作りたいなら、自分のモデルを持ち込もう。",
    "modelLabel": "好きなシーンを作る",
    "model": "自分のLive2Dや3Dモデルを読み込み、背景を選んだら、ドラッグやズームで位置を調整。",
    "langLabel": "途中で言語を変えてもOK",
    "lang": "メニューは日本語、返事は英語でもOK。Mixedなら、一文の中で言語を混ぜて話せるよ。",
    "chatLabel": "写真でも、声でも",
    "chat": "言葉にしにくいものは、写真を添付したり貼り付けたりして見せてみよう。音声通話でも話せるよ。",
    "screenAlt": "クリスマスの部屋に読み込んだ青髪のモデルを表示しているVivianの実際の画面",
    "screenCap": "実際のアプリ画面 · 読み込んだモデルの例",
    "compareTitle": "4つのアプリを4つの視点で比較",
    "compareIntro": "自分のモデルを使う？ ロールプレイする？ それとも同じ相棒と話す？ やりたいことで比べてみよう。",
    "faq": "その前に、ちょっと質問",
    "q1": "Irohaのモデルは付いてくる？",
    "a1": "Irohaはイラストに登場するオリジナルキャラクター。コンパニオンで使うモデルは自分で読み込む仕組みで、モデルは付属しないよ。チャットはモデルなしでOK。",
    "q2": "言語はどう設定するの？",
    "a2": "設定でメニューと返事の言語を別々に選べるよ。タイ語・英語・日本語・韓国語・簡体字中国語に対応。いろいろな言語で話したいときは、返事の言語にMixedを選んでね。",
    "q3": "無料で始められる？",
    "a3": "ログインすれば、Freeプランで1日5メッセージまで送れるよ。上限はタイ時間の午前0時にリセット。アカウントのプランやクラウド容量は設定で確認できるよ。",
    "updates": "更新履歴",
    "foot": "制作：Celestia Studio",
    "compareNote": "色は項目の目印で、点数ではありません。「未確認」は非対応を意味しません。機能はプランによって異なります。",
    "clLanguage": "言語",
    "clAvatar": "キャラクター",
    "clMemory": "記憶",
    "clChat": "話し方",
    "clSources": "出典を見る",
    "clOur": "自分のモデルでシーンを作る",
    "clCai": "多彩なキャラクターとロールプレイ",
    "clRep": "一人のAIの相棒と仲良く",
    "clKin": "共有した記憶から物語を育てる",
    "cvLang": "メニューと返事を別々に設定。Mixedなら言語を混ぜて話せる。",
    "cvAvatar": "自分のLive2Dや3Dモデルを読み込み、好みのシーンに配置。",
    "cvMemory": "会話の記憶をアカウントごとに保存。",
    "cvChat": "テキスト、写真の添付や貼り付け、音声通話。",
    "ccLang": "メニューと返事を別々に設定できるかは未確認。",
    "ccAvatar": "会話やロールプレイ用のキャラクターを探したり作ったりできる。",
    "ccMemory": "大事なメッセージをチャットごとにピン留め。",
    "ccChat": "テキストチャットと双方向の音声通話。",
    "crLang": "英語が中心。別の言語でも、そのまま入力して会話を始められる。",
    "crAvatar": "3Dアバターの外見をカスタマイズ。",
    "crMemory": "表示された記憶を確認し、手動で追加・削除できる。",
    "crChat": "テキストチャット、音声通話、ビデオ通話。",
    "ckLang": "メニューは41言語。切り替えてもキャラクターの会話言語は変わらない。",
    "ckAvatar": "アバター画像をアップロードするか、指示文から生成。",
    "ckMemory": "重要な記憶を設定し、会話の長期記憶も使える。",
    "ckChat": "テキストチャット、音声通話、ビデオ通話。"
  },
  "ko": {
    "title": "Vivian · 우리 잠깐 얘기할래요?",
    "summary": "Vivian의 오리지널 캐릭터 Iroha를 만나 보세요. 편한 언어로 수다 떨고, 내 모델로 장면도 꾸며요.",
    "language": "앱 언어",
    "jump": "비교해 보기",
    "eyebrow": "Vivian 오리지널 캐릭터",
    "heading": "안녕, Iroha!",
    "lead": "별 핀에 볼까지 감싼 목도리, 이쪽은 Iroha예요. 채팅에서 여러분을 기다리는 AI 친구는 Vivian이고요.",
    "cta": "Vivian과 대화하기",
    "artAlt": "별 핀을 단 베레모를 쓰고 줄무늬 목도리에 볼을 묻은 연보라색 머리의 Iroha",
    "stageTitle": "내 스타일대로 수다 떨기",
    "stageIntro": "잠깐 수다 떨 거면 바로 채팅으로! 화면 속 장면까지 꾸미고 싶다면 내 모델을 불러와요.",
    "modelLabel": "취향대로 장면 꾸미기",
    "model": "내 Live2D 또는 3D 모델을 불러와 배경을 고른 뒤, 드래그하거나 확대해서 구도를 맞춰요.",
    "langLabel": "말하다 언어를 바꿔도 OK",
    "lang": "메뉴는 한국어로, 답변은 일본어로 설정해도 돼요. Mixed을 고르면 한 문장 안에서 여러 언어를 섞어 말할 수 있어요.",
    "chatLabel": "사진을 보내거나 통화해요",
    "chat": "말로 설명하기 어려울 땐 사진을 첨부하거나 붙여 넣어 보여 주세요. 음성 통화로 이어가도 좋아요.",
    "screenAlt": "크리스마스 방에 불러온 파란 머리 모델을 띄운 Vivian의 실제 앱 화면",
    "screenCap": "실제 앱 화면 · 불러온 모델 사용 예시",
    "compareTitle": "앱 4개를 보는 4가지 기준",
    "compareIntro": "내 모델을 띄울까, 역할극을 할까, 한 친구와 계속 얘기할까? 하고 싶은 걸 기준으로 비교해 봐요.",
    "faq": "잠깐, 이게 궁금해요",
    "q1": "Iroha 모델도 제공되나요?",
    "a1": "아니요. Iroha는 이 일러스트에 등장하는 오리지널 캐릭터예요. 컴패니언 화면은 직접 불러온 모델을 사용하며 모델은 기본 제공되지 않아요. 채팅은 모델 없이도 가능해요.",
    "q2": "언어는 어떻게 설정해요?",
    "a2": "설정에서 메뉴 언어와 답변 언어를 따로 선택해요. 태국어, 영어, 일본어, 한국어, 중국어 간체를 지원해요. 여러 언어를 섞으려면 답변 언어를 Mixed로 골라 주세요.",
    "q3": "무료로 시작할 수 있나요?",
    "a3": "로그인하면 Free 플랜으로 하루에 메시지 5개를 보낼 수 있어요. 한도는 태국 시간 자정에 초기화돼요. 계정의 클라우드 용량과 플랜은 설정에서 확인할 수 있어요.",
    "updates": "업데이트 기록",
    "foot": "Celestia Studio 제작",
    "compareNote": "색은 항목을 구분할 뿐, 점수가 아니에요. 미확인은 미지원을 뜻하지 않아요. 기능은 요금제마다 다를 수 있어요.",
    "clLanguage": "언어",
    "clAvatar": "캐릭터",
    "clMemory": "기억",
    "clChat": "대화 방식",
    "clSources": "출처 보기",
    "clOur": "내 모델로 장면 꾸미기",
    "clCai": "다양한 캐릭터와 역할극",
    "clRep": "한 명의 AI 친구와 가까워지기",
    "clKin": "공유한 기억으로 이야기 이어가기",
    "cvLang": "메뉴와 답변 언어를 따로 선택하거나 Mixed로 언어를 섞어요.",
    "cvAvatar": "내 Live2D나 3D 모델을 불러와 원하는 장면에 배치해요.",
    "cvMemory": "대화 기억이 계정별로 따로 저장돼요.",
    "cvChat": "문자, 사진 첨부·붙여넣기, 음성 통화.",
    "ccLang": "메뉴와 답변 언어를 따로 설정할 수 있는지는 미확인.",
    "ccAvatar": "대화와 역할극에 쓸 캐릭터를 찾거나 만들어요.",
    "ccMemory": "중요한 메시지를 채팅마다 고정해요.",
    "ccChat": "채팅과 양방향 음성 통화.",
    "crLang": "영어가 기본이지만 원하는 언어로 바로 말 걸어도 돼요.",
    "crAvatar": "AI 친구의 3D 아바타 외형을 꾸며요.",
    "crMemory": "표시된 기억을 확인하고 직접 추가하거나 삭제해요.",
    "crChat": "채팅, 음성 통화, 영상 통화.",
    "ckLang": "메뉴는 41개 언어. 메뉴를 바꿔도 캐릭터의 대화 언어는 그대로예요.",
    "ckAvatar": "아바타 이미지를 올리거나 설명을 입력해 생성해요.",
    "ckMemory": "핵심 기억을 설정하고 대화의 장기 기억도 사용해요.",
    "ckChat": "채팅, 음성 통화, 영상 통화."
  },
  "zh": {
    "title": "Vivian · 来聊两句",
    "summary": "认识 Vivian 的原创角色 Iroha。想用什么语言就怎么聊，也可以带上自己的模型布置场景。",
    "language": "应用语言",
    "jump": "对比看看",
    "eyebrow": "Vivian 原创角色",
    "heading": "认识 Iroha",
    "lead": "星星别针，围巾裹到脸颊。这位是 Iroha。在聊天里等你的 AI 搭子叫 Vivian。",
    "cta": "和 Vivian 聊聊",
    "artAlt": "浅紫发的 Iroha 戴着别有星星的贝雷帽，把脸颊藏在条纹围巾里",
    "stageTitle": "想怎么聊，就怎么聊",
    "stageIntro": "只想聊两句？发条消息就行。想让场景更有你的味道？把自己的模型带进来。",
    "modelLabel": "把场景布置成你喜欢的样子",
    "model": "导入自己的 Live2D 或 3D 模型，选好背景，再拖动或缩放来调整构图。",
    "langLabel": "聊到一半换语言也行",
    "lang": "菜单用中文，回复用日语也没问题。选 Mixed，还可以在一句话里混用多种语言。",
    "chatLabel": "发张图，或直接开口",
    "chat": "碰到说不清的东西，就把照片贴进聊天框或作为附件发送，也可以切到语音通话。",
    "screenAlt": "Vivian 应用实拍：导入的蓝发模型站在圣诞主题房间里",
    "screenCap": "应用实拍 · 自行导入的模型示例",
    "compareTitle": "四款应用，四个对比角度",
    "compareIntro": "想带自己的模型、玩角色扮演，还是只想跟一个搭子慢慢聊？按你想做的事来比一比。",
    "faq": "等等，还有个问题",
    "q1": "会附送 Iroha 的模型吗？",
    "a1": "不会哦。Iroha 是宣传插画里的原创角色。伙伴界面展示的是你自己导入的模型，不附带模型。没有模型也可以聊天。",
    "q2": "语言怎么选？",
    "a2": "在设置里分别选择菜单和回复语言：泰语、英语、日语、韩语或简体中文。想混用几种语言，把回复语言切换到 Mixed 就好。",
    "q3": "可以免费开始吗？",
    "a3": "登录后，Free 方案每天可以发 5 条消息，泰国时间午夜重置额度。账号的云存储空间和方案详情可以在设置里查看。",
    "updates": "更新日志",
    "foot": "Celestia Studio 制作",
    "compareNote": "颜色用于区分维度，不代表评分。未核实不等于不支持。不同方案的功能可能不同。",
    "clLanguage": "语言",
    "clAvatar": "角色",
    "clMemory": "记忆",
    "clChat": "聊天方式",
    "clSources": "查看来源",
    "clOur": "用自己的模型布置场景",
    "clCai": "和不同角色玩角色扮演",
    "clRep": "和同一个 AI 伙伴慢慢熟悉",
    "clKin": "靠共同记忆延续故事",
    "cvLang": "分别设置菜单和回复语言，或用 Mixed 混用语言。",
    "cvAvatar": "导入自己的 Live2D 或 3D 模型，并在自选场景中调整构图。",
    "cvMemory": "对话记忆按账号单独保存。",
    "cvChat": "文字、附加或粘贴照片、语音通话。",
    "ccLang": "是否能分别设置菜单和回复语言尚未核实。",
    "ccAvatar": "发现或创建适合聊天和角色扮演的角色。",
    "ccMemory": "在每个聊天中置顶重要消息。",
    "ccChat": "文字聊天和双向语音通话。",
    "crLang": "以英语为主，也可以直接用其他语言开聊。",
    "crAvatar": "自定义 AI 伙伴的 3D 化身外观。",
    "crMemory": "可查看显示出来的记忆，手动添加或删除条目。",
    "crChat": "文字聊天、语音通话和视频通话。",
    "ckLang": "菜单有 41 种语言，不影响角色的对话语言。",
    "ckAvatar": "上传头像图片，或根据文字提示生成。",
    "ckMemory": "设置关键记忆并使用对话的长期记忆。",
    "ckChat": "文字聊天、语音通话和视频通话。"
  }
}};
  // A browser default is display-only, never stored as a user's choice.
  const resolve = (saved) => Object.hasOwn(tags, saved) ? saved : preferredUiLocale(
    [...(navigator.languages ?? []), navigator.language], Object.keys(tags), "th"
  );
  function apply(locale) {
    const copy = dictionaries[locale];
    document.documentElement.lang = tags[locale];
    document.title = copy.title;
    meta.content = copy.summary;
    for (const option of languageOptions) {
      const active = option.dataset.locale === locale;
      option.setAttribute("aria-pressed", String(active));
      if (active) {
        picker.textContent = option.textContent;
        picker.lang = tags[locale];
      }
    }
    picker.setAttribute("aria-label", copy.language + " · " + picker.textContent);
    languageHeading.textContent = copy.language;
    languageClose.setAttribute("aria-label", closeLabel[locale]);
    for (const node of strings) node.textContent = copy[node.dataset.t];
    for (const img of images) img.alt = copy[img.dataset.alt];
  }
  let saved;
  try { saved = localStorage.getItem(key); } catch { /* Page works without storage. */ }
  apply(resolve(saved));
  picker.hidden = false;
  picker.addEventListener("click", () => {
    languageMenu.showModal();
    picker.setAttribute("aria-expanded", "true");
    languageOptions.find(option => option.getAttribute("aria-pressed") === "true")?.focus();
  });
  languageClose.addEventListener("click", () => languageMenu.close());
  languageMenu.addEventListener("close", () => {
    picker.setAttribute("aria-expanded", "false");
    picker.focus();
  });
  languageMenu.addEventListener("click", (event) => {
    if (event.target === languageMenu) languageMenu.close();
  });
  for (const option of languageOptions) {
    option.addEventListener("click", () => {
      const value = option.dataset.locale;
      apply(value);
      languageMenu.close();
      try { localStorage.setItem(key, value); } catch { /* Still applies in this tab. */ }
    });
  }
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) apply(resolve(event.newValue));
  });
})();
