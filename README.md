# GAMEHUB — เว็บขายรหัสเกม + ระบบ AI หลังร้านหลายโมเดล (GitHub + Netlify)

## 1. วิธีอัปโหลดขึ้น GitHub
```bash
git init
git add .
git commit -m "Initial GAMEHUB store with Multi-AI admin"
git branch -M main
git remote add origin https://github.com/USERNAME/REPO_NAME.git
git push -u origin main
```

## 2. วิธีเปิดออนไลน์บน Netlify
1. เข้า [app.netlify.com](https://app.netlify.com/) → **Add new site** → **Import an existing project** → เลือก **GitHub**
2. เลือก Repository ที่เพิ่งอัปโหลด แล้วกด **Deploy site** (ระบบจะอ่านค่าจาก `netlify.toml` ให้อัตโนมัติ)
3. (ไม่บังคับ) หากต้องการใช้ AI ค่าย Cloud ผ่านเซิร์ฟเวอร์โดยไม่ต้องกรอก Key หน้าเว็บ ให้ไปที่ **Site configuration → Environment variables** แล้วเพิ่ม Key ที่ต้องการ:
   - `GEMINI_API_KEY` (Google Gemini)
   - `OPENAI_API_KEY` (ChatGPT)
   - `ANTHROPIC_API_KEY` (Claude)
   - `GROQ_API_KEY` (Groq Llama 3.3)
4. หรือใช้งาน **Smart Local AI** ได้ทันทีโดยไม่ต้องใส่ API Key!
