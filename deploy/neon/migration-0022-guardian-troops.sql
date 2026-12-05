-- Migrasi 0022: Pasukan Penjaga Gua + nilai kill per tier (owner 2026-12-05).
-- 1. Penjaga Gua kini punya PASUKAN sendiri (bukan cuma badan):
--    minggu 1 = 2x Perisai T2 + 1x Serbu T2. Level penjaga (Lv,
--    ukuran fisik badan: Lv3 / HP 100 / power 40) TERPISAH dari
--    tier pasukannya (T) — bisa ada penjaga Lv1 dengan pasukan T2.
--    Komposisi + tier dasar disimpan di dungeon_guardian_state
--    (persisten antar-minggu, ikut evolusi).
-- 2. Sisa pasukan penjaga minggu ini disimpan di dungeon_week
--    (NULL = masih utuh, sama dengan komposisi dasar). Settlement
--    menghapus baris minggu itu, jadi minggu baru mulai dengan
--    pasukan utuh lagi.
-- 3. Nilai kill kini = TIER pasukan yang dibunuh (T1 = 1 KT,
--    T2 = 2 KT, ..., T5 = 5 KT) — berlaku untuk pasukan penjaga
--    dan pasukan lawan PvP. Peringkat 2–5 diurutkan total nilai
--    KT kill (bukan jumlah kill) — kolom kill_kt di
--    dungeon_deployment menyimpan total itu (kills tetap jumlah).
-- HARUS dijalankan di Neon SEBELUM push (getGameState + action
-- dungeon membaca kolom-kolom ini; kode fail-closed ke dasar
-- bila kolom belum ada, tapi pasukan penjaga tidak tampil).
ALTER TABLE dungeon_guardian_state ADD COLUMN IF NOT EXISTS troop_attack_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE dungeon_guardian_state ADD COLUMN IF NOT EXISTS troop_attack_tier INTEGER NOT NULL DEFAULT 2;
ALTER TABLE dungeon_guardian_state ADD COLUMN IF NOT EXISTS troop_defense_count INTEGER NOT NULL DEFAULT 2;
ALTER TABLE dungeon_guardian_state ADD COLUMN IF NOT EXISTS troop_defense_tier INTEGER NOT NULL DEFAULT 2;
ALTER TABLE dungeon_week ADD COLUMN IF NOT EXISTS guardian_troop_attack INTEGER;
ALTER TABLE dungeon_week ADD COLUMN IF NOT EXISTS guardian_troop_defense INTEGER;
ALTER TABLE dungeon_deployment ADD COLUMN IF NOT EXISTS kill_kt INTEGER NOT NULL DEFAULT 0;
