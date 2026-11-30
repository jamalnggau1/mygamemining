-- Migrasi 0017: HP Penjaga Gua dungeon (owner 2026-11-30).
-- Penjaga Gua kini bisa dilukai: HP 150, tiap Serang Penjaga memberi
-- damage = kekuatan Serbu penyerang — menang atau kalah, penjaga
-- tetap berdarah. Power penjaga saat ini = ceil(50 × HP/150) —
-- makin sekarat makin lemah (HP 150 → 50, HP 100 → 34, HP 50 → 17,
-- HP 1 → 1). HP 0 → penjaga mati → penyerang menempati. Kalah
-- ronde lawan penjaga (level 200) = SEMUA Serbu penyerang gugur.
-- Satu kolom di dungeon_week (satu baris per minggu); settlement
-- malas menghapus baris minggu itu — minggu baru mulai HP penuh.
-- HARUS dijalankan di Neon SEBELUM push (getGameState + action
-- dungeon membaca kolom ini; bila belum ada, kode fail-closed dan
-- HP dianggap 150 penuh).
ALTER TABLE dungeon_week
  ADD COLUMN IF NOT EXISTS guardian_hp INTEGER NOT NULL DEFAULT 150;
