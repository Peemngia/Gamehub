# GAMEHUB Production — Netlify + Supabase + Real Top-up + Full Security

## 1. ตั้งค่าฐานข้อมูลกลาง (Supabase)
1. สร้างโปรเจกต์ฟรีที่ [Supabase](https://supabase.com/)
2. เปิด **SQL Editor** แล้วนำไฟล์ `supabase-schema.sql` ไปรัน (สร้างตาราง, เปิด RLS และ Atomic Purchase RPC)
3. คัดลอก `SUPABASE_URL` และ `SUPABASE_SERVICE_ROLE_KEY`

## 2. อัปโหลดขึ้น GitHub และ Deploy บน Netlify
1. Push โฟลเดอร์นี้ขึ้น GitHub (`git init && git add . && git commit -m "init" && git push`)
2. เชื่อมต่อ Repo บน [Netlify](https://app.netlify.com/)
3. ตั้งค่า **Environment variables** ตามไฟล์ `.env.example`:
   - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `ALLOWED_ORIGIN`
   - `SLIPOK_API_URL`, `SLIPOK_API_KEY` (สำหรับตรวจสลิปธนาคารจริง)
   - `TRUEMONEY_API_URL`, `TRUEMONEY_API_KEY`, `TRUEMONEY_PHONE` (สำหรับซองอั่งเปาจริง)
   - `GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GROQ_API_KEY` (สำหรับ AI หลังร้าน)

## 3. ระบบป้องกันการแฮ็กที่ติดตั้งมาให้แล้ว
- **HTTP Security Headers** (`netlify.toml`): `X-Frame-Options: DENY`, `HSTS`, `CSP`, `nosniff`
- **Anti-Replay Attack**: ตาราง `used_slips` และ `used_vouchers` กันส่งสลิป/ซองซ้ำ
- **Anti-Race Condition**: `purchase_product_atomic` ล็อกแถวข้อมูลระดับฐานข้อมูล กันกดซื้อชนกัน
- **Rate Limiter & Anti-Brute-Force**: จำกัดความถี่ API และล็อกบัญชีเมื่อใส่รหัสผิดซ้ำ
- **Row Level Security (RLS)**: ป้องกันการดึงรหัสสินค้าหรือรหัสผ่านจากฐานข้อมูลโดยตรง
