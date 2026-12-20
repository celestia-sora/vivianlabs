import type { MessageMap } from "@/lib/i18n/locale";

export const UPLOAD_MESSAGES = {
  "มี {count} ไฟล์ใหญ่เกิน {limit} น้า": ["มี {count} ไฟล์ใหญ่เกิน {limit} น้า", "{count} file(s) exceed the {limit} limit.", "{limit} を超えるファイルが {count} 件あるよ。", "{limit}를 넘는 파일이 {count}개 있어요.", "有 {count} 个文件超过 {limit}。"],
  "พื้นที่อัปโหลดไฟล์ ลากไฟล์มาวางหรือกดเลือกได้เลย": ["พื้นที่อัปโหลดไฟล์ ลากไฟล์มาวางหรือกดเลือกได้เลย", "Upload files: drag and drop or choose a file", "ファイルをアップロード：ドラッグするか、クリックして選ぶ", "파일 업로드: 끌어다 놓거나 클릭해서 선택", "上传文件：拖放文件或点击选择"],
  "ปล่อยไฟล์ตรงนี้ได้เลย!": ["ปล่อยไฟล์ตรงนี้ได้เลย!", "Drop files right here!", "ここにファイルをドロップ！", "여기에 파일을 놓아 주세요!", "把文件放这儿就行！"],
  "ลากไฟล์มาวาง หรือจิ้มเลือกไฟล์": ["ลากไฟล์มาวาง หรือจิ้มเลือกไฟล์", "Drop files or tap to browse", "ファイルをドロップ、またはタップして選択", "파일을 끌어오거나 눌러서 선택해요", "拖个文件进来，或点一下选择"],
  "ไฟล์แบบไหนก็ได้": ["ไฟล์แบบไหนก็ได้", "Any file type", "どのファイル形式でもOK", "모든 파일 형식", "不限文件格式"],
  " • ไม่เกิน {limit}": [" • ไม่เกิน {limit}", " • Up to {limit}", " • {limit} まで", " • 최대 {limit}", " • 最大 {limit}"],
  "Selected files": ["ไฟล์ที่เลือก", "Selected files", "選択したファイル", "선택한 파일", "已选文件"],
  "Remove {name}": ["เอา {name} ออก", "Remove {name}", "{name} を取り除く", "{name} 제거", "移除 {name}"],
} as const satisfies MessageMap;
