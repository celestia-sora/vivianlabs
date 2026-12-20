import type { MessageRow } from "./locale";

export const PLUGINS_LABEL=["ปลั๊กอิน","Plugins","プラグイン","플러그인","插件"] as const satisfies MessageRow;
export const PLUGIN_LABELS={
  settings:["ตั้งค่า","Settings","設定","설정","设置"],
  tools:["เครื่องมือ MCP","MCP Tools","MCP ツール","MCP 도구","MCP 工具"],
  intro:["ดูแอปที่เชื่อมกับ Vivian และจัดการสิทธิ์ได้จากที่เดียว","See what’s connected to Vivian and manage access in one place.","Vivian に接続したアプリとアクセス権を管理できます。","Vivian에 연결한 앱과 접근 권한을 한 곳에서 관리해요.","在一处查看与 Vivian 连接的应用并管理权限。"],
  checking:["กำลังเช็กการเชื่อมต่อ…","Checking connections…","接続を確認中…","연결을 확인하고 있어요…","正在检查连接…"],
  empty:["บัญชีนี้ยังไม่มีปลั๊กอินที่เปิดให้ใช้","No plugins are available for this account.","このアカウントで利用できるプラグインはありません。","이 계정에서 사용할 수 있는 플러그인이 없어요.","此账号没有可用的插件。"],
  error:["เช็กปลั๊กอินไม่สำเร็จ ลองอีกทีนะ","Couldn’t check plugins. Try again.","プラグインを確認できませんでした。もう一度お試しください。","플러그인을 확인하지 못했어요. 다시 시도해 주세요.","无法检查插件，请重试。"],
  partial:["ยังเช็กปลั๊กอินหรือสิทธิ์บางรายการไม่ได้","Some plugins or permissions couldn’t be checked.","一部のプラグインやアクセス権を確認できませんでした。","일부 플러그인이나 권한을 확인하지 못했어요.","部分插件或权限暂时无法检查。"],
  login:["เข้าสู่ระบบ Vivian เพื่อดูปลั๊กอิน","Sign in to Vivian to see your plugins.","プラグインを表示するには Vivian にログインしてください。","플러그인을 보려면 Vivian에 로그인하세요.","登录 Vivian 以查看插件。"],
  signIn:["เข้าสู่ระบบ","Sign in","ログイン","로그인","登录"],
  refresh:["เช็กสถานะอีกครั้ง","Refresh status","状態を更新","상태 새로 확인","刷新状态"],
  connected:["เชื่อมแล้ว","Connected","接続済み","연결됨","已连接"],
  notConnected:["ยังไม่เชื่อม","Not connected","未接続","연결 안 됨","未连接"],
  read:["อ่านอย่างเดียว","Read only","閲覧のみ","읽기 전용","只读"],
  tasks:["ดูรายการงานที่ยังไม่เสร็จจากลิสต์หลัก","View open tasks from your default list.","既定のリストの未完了タスクを確認します。","기본 목록에서 완료하지 않은 할 일을 봐요.","查看默认列表中未完成的任务。"],
  calendar:["ดูอีเวนต์ในปฏิทินหลักตามช่วงวันที่","View events and date ranges in your primary calendar.","メインカレンダーの予定を期間で確認します。","기본 캘린더의 일정을 날짜별로 봐요.","按日期范围查看主日历中的活动。"],
  gmail:["ดูหัวเรื่องอีเมลล่าสุด ไม่เปิดเนื้อหาเมล","View recent inbox subjects without reading message bodies.","本文を開かずに最近の受信メールの件名を確認します。","메일 본문을 열지 않고 최근 받은 편지의 제목을 봐요.","查看最近的收件箱主题，不读取邮件正文。"],
  permissions:["สิทธิ์เพิ่มเติม","Additional permissions","追加のアクセス権","추가 권한","其他权限"],
  tasksSchedule:["ตั้งเตือนใน Tasks","Schedule task reminders","タスクのリマインダーを設定","할 일 알림 예약","设置任务提醒"],
  calendarEdit:["สร้างและแก้ไขอีเวนต์ส่วนตัว","Create and edit private events","非公開の予定を作成・編集","비공개 일정 추가 및 수정","创建和编辑私人活动"],
  gmailDraft:["บันทึกร่างอีเมล","Save Gmail drafts","Gmail の下書きを保存","Gmail 임시저장","保存 Gmail 草稿"],
  gmailSend:["ส่งอีเมลหลังยืนยัน","Send email after approval","確認してメールを送信","확인 후 이메일 보내기","确认后发送邮件"],
} as const satisfies Record<string,MessageRow>;
