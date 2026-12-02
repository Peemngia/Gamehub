-- รันไฟล์นี้ใน Supabase SQL Editor เพื่อสร้างฐานข้อมูลและเปิดระบบความปลอดภัย RLS

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  balance NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  banned BOOLEAN NOT NULL DEFAULT FALSE,
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  image TEXT,
  featured BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS products (
  id BIGSERIAL PRIMARY KEY,
  category_id BIGINT REFERENCES categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  price NUMERIC(12,2) NOT NULL CHECK (price > 0),
  image TEXT,
  description TEXT,
  featured BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS product_stocks (
  id BIGSERIAL PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  secret_data TEXT NOT NULL,
  is_sold BOOLEAN NOT NULL DEFAULT FALSE,
  sold_to UUID REFERENCES users(id),
  sold_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS coupons (
  id BIGSERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('discount_percent', 'discount_fixed', 'redeem_topup')),
  value NUMERIC(12,2) NOT NULL CHECK (value > 0),
  max_uses INT NOT NULL DEFAULT 100,
  used INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  order_code TEXT UNIQUE NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id),
  product_id BIGINT NOT NULL REFERENCES products(id),
  qty INT NOT NULL CHECK (qty >= 1),
  total NUMERIC(12,2) NOT NULL CHECK (total >= 0),
  delivered_items JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS topups (
  id BIGSERIAL PRIMARY KEY,
  topup_code TEXT UNIQUE NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id),
  channel TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  ref TEXT,
  status TEXT NOT NULL DEFAULT 'สำเร็จ',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ตารางกันสลิปซ้ำ และ ซองอั่งเปาซ้ำ (Anti-Replay Attack)
CREATE TABLE IF NOT EXISTS used_slips (
  trans_ref TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  amount NUMERIC(12,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS used_vouchers (
  voucher_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  amount NUMERIC(12,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS security_logs (
  id BIGSERIAL PRIMARY KEY,
  level TEXT NOT NULL,
  event TEXT NOT NULL,
  ip TEXT,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- เปิด Row Level Security (RLS) ป้องกันการดึงข้อมูลลับผ่าน Public Key โดยตรง
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_stocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE topups ENABLE ROW LEVEL SECURITY;
ALTER TABLE used_slips ENABLE ROW LEVEL SECURITY;
ALTER TABLE used_vouchers ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_logs ENABLE ROW LEVEL SECURITY;

-- Atomic RPC ป้องกัน Race Condition (กดซื้อพร้อมกันหลายแท็บเพื่อปั๊มสินค้า)
CREATE OR REPLACE FUNCTION purchase_product_atomic(
  p_user_id UUID,
  p_product_id BIGINT,
  p_qty INT,
  p_total NUMERIC
) RETURNS JSONB AS $$
DECLARE
  v_balance NUMERIC;
  v_banned BOOLEAN;
  v_stock_ids BIGINT[];
  v_items TEXT[];
  v_order_code TEXT;
BEGIN
  SELECT balance, banned INTO v_balance, v_banned FROM users WHERE id = p_user_id FOR UPDATE;
  IF v_banned THEN RAISE EXCEPTION 'BANNED_USER'; END IF;
  IF v_balance IS NULL OR v_balance < p_total THEN RAISE EXCEPTION 'INSUFFICIENT_BALANCE'; END IF;

  SELECT ARRAY_AGG(id), ARRAY_AGG(secret_data)
  INTO v_stock_ids, v_items
  FROM (
    SELECT id, secret_data FROM product_stocks
    WHERE product_id = p_product_id AND is_sold = FALSE
    ORDER BY id ASC LIMIT p_qty
    FOR UPDATE SKIP LOCKED
  ) sub;

  IF v_stock_ids IS NULL OR array_length(v_stock_ids, 1) < p_qty THEN
    RAISE EXCEPTION 'OUT_OF_STOCK';
  END IF;

  UPDATE users SET balance = balance - p_total WHERE id = p_user_id;
  UPDATE product_stocks SET is_sold = TRUE, sold_to = p_user_id, sold_at = NOW() WHERE id = ANY(v_stock_ids);

  v_order_code := 'ORD-' || floor(extract(epoch from now()) * 1000)::TEXT;
  INSERT INTO orders (order_code, user_id, product_id, qty, total, delivered_items)
  VALUES (v_order_code, p_user_id, p_product_id, p_qty, p_total, to_jsonb(v_items));

  RETURN jsonb_build_object('orderCode', v_order_code, 'items', to_jsonb(v_items), 'newBalance', v_balance - p_total);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ตารางเก็บข้อมูลร้านค้ากลาง (เปิดจากเบราว์เซอร์ไหน/เครื่องไหนก็ข้อมูลเดียวกัน 100%)
CREATE TABLE IF NOT EXISTS store_state (
  key TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE store_state ENABLE ROW LEVEL SECURITY;
